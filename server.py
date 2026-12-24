"""Servidor HTTP ligero para el sistema de Liquidaciones (bajo consumo de RAM)."""

from __future__ import annotations

import ctypes
import json
import mimetypes
import os
import re
import shutil
import sys
import threading
import time
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, unquote, urlparse

from app.calculations import calcular_resumen, parse_liquidacion
from app.excel_generator import generar_excel
from app.pdf_generator import generar_pdf

# Soporte tanto para ejecucion normal como para ejecutable empaquetado (PyInstaller)
if getattr(sys, "frozen", False):
    APP_DIR = Path(sys.executable).resolve().parent
    RESOURCE_DIR = Path(getattr(sys, "_MEIPASS", APP_DIR))
else:
    APP_DIR = Path(__file__).resolve().parent
    RESOURCE_DIR = APP_DIR

def _resolve_writable_root() -> Path:
    """En modo .exe usa %LOCALAPPDATA%\\Liquidaciones para persistencia estable entre rutas y OneDrive."""
    if getattr(sys, "frozen", False):
        target_root = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Liquidaciones"
        target_data = target_root / "data"
        target_data.mkdir(parents=True, exist_ok=True)
        # Migracion unica si existia un borrador junto al .exe
        legacy_draft = APP_DIR / "data" / "borrador_actual.json"
        target_draft = target_data / "borrador_actual.json"
        if not target_draft.is_file() and legacy_draft.is_file():
            try:
                shutil.copy2(legacy_draft, target_draft)
            except OSError:
                pass
        return target_root

    test_dir = APP_DIR / "data"
    try:
        test_dir.mkdir(parents=True, exist_ok=True)
        probe = test_dir / ".write_probe"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return APP_DIR
    except OSError:
        fallback = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Liquidaciones"
        fallback.mkdir(parents=True, exist_ok=True)
        return fallback


STATIC_DIR = RESOURCE_DIR / "static"
WRITABLE_ROOT = _resolve_writable_root()
OUTPUT_DIR = WRITABLE_ROOT / "output"
DATA_DIR = WRITABLE_ROOT / "data"
DRAFT_FILE = DATA_DIR / "borrador_actual.json"
DRAFT_BACKUP = DATA_DIR / "borrador_actual.bak.json"

HOST = os.environ.get("LIQ_HOST", "127.0.0.1")
PORT = int(os.environ.get("LIQ_PORT", "8000"))

MAX_BODY_BYTES = 2 * 1024 * 1024  # 2 MB
_DRAFT_LOCK = threading.Lock()
_LIFECYCLE_LOCK = threading.Lock()
AUTO_EXIT_ENABLED = False
_HTTPD_REF: ThreadingHTTPServer | None = None
_LAST_ACTIVITY = time.monotonic()
_HAD_CLIENT = False
_SHUTDOWN_TIMER: threading.Timer | None = None


def _touch_activity() -> None:
    global _LAST_ACTIVITY, _HAD_CLIENT, _SHUTDOWN_TIMER
    with _LIFECYCLE_LOCK:
        _LAST_ACTIVITY = time.monotonic()
        _HAD_CLIENT = True
        if _SHUTDOWN_TIMER is not None:
            _SHUTDOWN_TIMER.cancel()
            _SHUTDOWN_TIMER = None


def _shutdown_if_idle(scheduled_at: float) -> None:
    with _LIFECYCLE_LOCK:
        if not AUTO_EXIT_ENABLED or _HTTPD_REF is None:
            return
        if _LAST_ACTIVITY > scheduled_at:
            return
        httpd = _HTTPD_REF
    try:
        httpd.shutdown()
    except Exception:
        pass


def _schedule_auto_shutdown(delay: float = 3.5) -> None:
    global _SHUTDOWN_TIMER
    with _LIFECYCLE_LOCK:
        if not AUTO_EXIT_ENABLED:
            return
        if _SHUTDOWN_TIMER is not None:
            _SHUTDOWN_TIMER.cancel()
        scheduled_at = time.monotonic()
        timer = threading.Timer(delay, _shutdown_if_idle, args=(scheduled_at,))
        timer.daemon = True
        _SHUTDOWN_TIMER = timer
        timer.start()


def is_idle_beyond(seconds: float) -> bool:
    with _LIFECYCLE_LOCK:
        if not AUTO_EXIT_ENABLED or not _HAD_CLIENT:
            return False
        return (time.monotonic() - _LAST_ACTIVITY) >= seconds


def _default_draft() -> dict:
    return {
        "empresa": "",
        "periodo": "",
        "porcentaje_comision": 7,
        "recibos": [],
        "boletas_deposito": [],
        "ultima_actualizacion": None,
    }


def _read_draft() -> dict:
    """Lee el borrador desde disco; si estuviera danado intenta recuperar el respaldo."""
    with _DRAFT_LOCK:
        for candidate in (DRAFT_FILE, DRAFT_BACKUP):
            if not candidate.is_file():
                continue
            try:
                data = json.loads(candidate.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    merged = _default_draft()
                    merged["empresa"] = str(data.get("empresa") or merged["empresa"])
                    merged["periodo"] = str(data.get("periodo") or "")
                    pct = data.get("porcentaje_comision", 7)
                    merged["porcentaje_comision"] = pct if pct is not None else 7
                    recibos = data.get("recibos")
                    merged["recibos"] = recibos if isinstance(recibos, list) else []
                    boletas = data.get("boletas_deposito")
                    merged["boletas_deposito"] = boletas if isinstance(boletas, list) else []
                    merged["ultima_actualizacion"] = data.get("ultima_actualizacion")
                    return merged
            except (OSError, json.JSONDecodeError, UnicodeDecodeError):
                continue
    return _default_draft()


def _write_draft_atomic(payload: dict) -> dict:
    """Guarda el borrador en disco de forma atomica con respaldo automatico."""
    if not isinstance(payload, dict):
        raise ValueError("El borrador debe ser un objeto JSON.")

    recibos = payload.get("recibos", [])
    if not isinstance(recibos, list):
        raise ValueError("La lista de recibos debe ser un arreglo.")

    boletas = payload.get("boletas_deposito", [])
    if not isinstance(boletas, list):
        raise ValueError("La lista de boletas de deposito debe ser un arreglo.")

    now_str = datetime.now().strftime("%d/%m/%Y %H:%M:%S")
    clean = {
        "empresa": str(payload.get("empresa") or "").strip(),
        "periodo": str(payload.get("periodo") or "").strip(),
        "porcentaje_comision": payload.get("porcentaje_comision", 7),
        "recibos": recibos,
        "boletas_deposito": boletas,
        "ultima_actualizacion": now_str,
    }

    with _DRAFT_LOCK:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        tmp_path = DATA_DIR / "borrador_actual.json.tmp"
        serialized = json.dumps(clean, ensure_ascii=False, indent=2)

        with open(tmp_path, "w", encoding="utf-8") as f:
            f.write(serialized)
            f.flush()
            os.fsync(f.fileno())

        if DRAFT_FILE.is_file():
            try:
                shutil.copy2(DRAFT_FILE, DRAFT_BACKUP)
            except OSError:
                pass

        replaced = False
        for _ in range(5):
            try:
                os.replace(tmp_path, DRAFT_FILE)
                replaced = True
                break
            except PermissionError:
                time.sleep(0.05)

        if not replaced:
            with open(DRAFT_FILE, "w", encoding="utf-8") as f:
                f.write(serialized)
                f.flush()
                os.fsync(f.fileno())
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass

    return {
        "ok": True,
        "ultima_actualizacion": now_str,
        "ruta": str(DRAFT_FILE),
    }


def _get_memory_mb() -> float:
    """Obtiene el uso actual de memoria RSS del proceso en MB (Windows/POSIX)."""
    if sys.platform == "win32":
        try:
            class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
                _fields_ = [
                    ("cb", ctypes.c_ulong),
                    ("PageFaultCount", ctypes.c_ulong),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                ]

            get_current_process = ctypes.windll.kernel32.GetCurrentProcess
            get_current_process.restype = ctypes.c_void_p

            get_mem_info = ctypes.windll.psapi.GetProcessMemoryInfo
            get_mem_info.argtypes = [
                ctypes.c_void_p,
                ctypes.POINTER(PROCESS_MEMORY_COUNTERS),
                ctypes.c_ulong,
            ]
            get_mem_info.restype = ctypes.c_int

            counters = PROCESS_MEMORY_COUNTERS()
            counters.cb = ctypes.sizeof(counters)
            handle = get_current_process()
            if get_mem_info(handle, ctypes.byref(counters), counters.cb):
                return round(counters.WorkingSetSize / (1024 * 1024), 2)
        except Exception:
            return 0.0
        return 0.0
    try:
        import resource

        rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return round(rss / 1024.0, 2)
    except Exception:
        return 0.0


def _sanitize_filename(text: str) -> str:
    """Limpia caracteres invalidos en Windows conservando espacios y acentos."""
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', " ", (text or "").strip())
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")
    return cleaned


def _build_base_filename(empresa: str, periodo: str) -> str:
    emp = _sanitize_filename(empresa)
    per = _sanitize_filename(periodo)
    if emp and per:
        base = f"{emp} - {per}"
    else:
        base = emp or per or "Liquidacion"
    if len(base) > 120:
        base = base[:120].strip(" .") or "Liquidacion"
    return base


def _ascii_filename_fallback(name: str) -> str:
    safe = name.encode("ascii", "ignore").decode("ascii")
    safe = re.sub(r'["\\]+', "_", safe).strip()
    return safe or "liquidacion"


class LiquidacionesHandler(BaseHTTPRequestHandler):
    server_version = "LiquidacionesHTTP/1.1"

    def log_message(self, format: str, *args) -> None:
        if sys.stdout is not None:
            sys.stdout.write(f"[{datetime.now().strftime('%H:%M:%S')}] {format % args}\n")
            sys.stdout.flush()

    def _send_json(self, status: int, data: dict) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict | None:
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(
                HTTPStatus.BAD_REQUEST, {"error": "Encabezado Content-Length invalido."}
            )
            return None

        if content_length <= 0 or content_length > MAX_BODY_BYTES:
            self._send_json(
                HTTPStatus.BAD_REQUEST,
                {"error": "Tamano de solicitud invalido."},
            )
            return None

        raw_body = self.rfile.read(content_length)
        try:
            return json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(
                HTTPStatus.BAD_REQUEST, {"error": "JSON mal formado."}
            )
            return None

    def _send_file(self, path: Path, as_attachment: bool = False) -> None:
        if not path.is_file():
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Archivo no encontrado."})
            return

        content_type, _ = mimetypes.guess_type(str(path))
        if not content_type:
            content_type = "application/octet-stream"
        if content_type.startswith("text/") or content_type == "application/javascript":
            content_type += "; charset=utf-8"

        data = path.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        if as_attachment:
            ascii_name = _ascii_filename_fallback(path.name)
            utf8_name = quote(path.name, safe="")
            self.send_header(
                "Content-Disposition",
                f'attachment; filename="{ascii_name}"; filename*=UTF-8\'\'{utf8_name}',
            )
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _handle_save_draft(self) -> None:
        payload = self._read_json_body()
        if payload is None:
            return
        try:
            result = _write_draft_atomic(payload)
        except ValueError as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return
        except OSError as exc:
            self._send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"error": f"No se pudo guardar el borrador en disco: {exc}"},
            )
            return
        self._send_json(HTTPStatus.OK, result)

    def do_GET(self) -> None:
        _touch_activity()
        parsed = urlparse(self.path)
        req_path = parsed.path

        if req_path == "/api/salud":
            self._send_json(
                HTTPStatus.OK,
                {
                    "estado": "ok",
                    "memoria_mb": _get_memory_mb(),
                    "ruta_borrador": str(DRAFT_FILE),
                },
            )
            return

        if req_path == "/api/borrador":
            self._send_json(HTTPStatus.OK, _read_draft())
            return

        if req_path.startswith("/api/descargar/"):
            filename = unquote(req_path[len("/api/descargar/") :])
            if "/" in filename or "\\" in filename or ".." in filename:
                self._send_json(
                    HTTPStatus.BAD_REQUEST, {"error": "Nombre de archivo invalido."}
                )
                return
            file_path = (OUTPUT_DIR / filename).resolve()
            if OUTPUT_DIR.resolve() not in file_path.parents:
                self._send_json(
                    HTTPStatus.FORBIDDEN, {"error": "Acceso denegado."}
                )
                return
            self._send_file(file_path, as_attachment=True)
            return

        rel = "index.html" if req_path in ("/", "") else req_path.lstrip("/")
        static_path = (STATIC_DIR / rel).resolve()
        if STATIC_DIR.resolve() not in static_path.parents and static_path != STATIC_DIR.resolve():
            self._send_json(HTTPStatus.FORBIDDEN, {"error": "Acceso denegado."})
            return
        self._send_file(static_path, as_attachment=False)

    def do_PUT(self) -> None:
        _touch_activity()
        parsed = urlparse(self.path)
        if parsed.path == "/api/borrador":
            self._handle_save_draft()
            return
        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Ruta no encontrada."})

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/cerrar":
            self._send_json(HTTPStatus.OK, {"ok": True})
            _schedule_auto_shutdown(3.5)
            return
        _touch_activity()
        if parsed.path == "/api/ping":
            self._send_json(HTTPStatus.OK, {"ok": True})
            return
        if parsed.path == "/api/borrador":
            self._handle_save_draft()
            return
        if parsed.path != "/api/generar":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Ruta no encontrada."})
            return

        payload = self._read_json_body()
        if payload is None:
            return

        try:
            liquidacion = parse_liquidacion(payload)
            resumen = calcular_resumen(liquidacion)
        except ValueError as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        base_name = _build_base_filename(liquidacion.empresa, liquidacion.periodo)
        xlsx_name = f"{base_name}.xlsx"
        pdf_name = f"{base_name}.pdf"

        try:
            OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
            saved = False
            for attempt in range(1, 21):
                suffix = "" if attempt == 1 else f" ({attempt})"
                xlsx_name = f"{base_name}{suffix}.xlsx"
                pdf_name = f"{base_name}{suffix}.pdf"
                try:
                    generar_excel(liquidacion, resumen, OUTPUT_DIR / xlsx_name)
                    generar_pdf(liquidacion, resumen, OUTPUT_DIR / pdf_name)
                    saved = True
                    break
                except PermissionError:
                    continue
            if not saved:
                raise PermissionError(
                    "Los archivos destino estan abiertos en otro programa. Cierralos e intenta de nuevo."
                )
        except Exception as exc:
            self._send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"error": f"Error al generar archivos: {exc}"},
            )
            return

        self._send_json(
            HTTPStatus.OK,
            {
                "resumen": resumen.to_dict(),
                "archivos": {
                    "excel": {
                        "nombre": xlsx_name,
                        "url": f"/api/descargar/{quote(xlsx_name)}",
                        "ruta": str(OUTPUT_DIR / xlsx_name),
                    },
                    "pdf": {
                        "nombre": pdf_name,
                        "url": f"/api/descargar/{quote(pdf_name)}",
                        "ruta": str(OUTPUT_DIR / pdf_name),
                    },
                },
                "memoria_mb": _get_memory_mb(),
            },
        )


def start_server(
    host: str = HOST, port: int = PORT, auto_exit: bool = False
) -> tuple[ThreadingHTTPServer, int]:
    """Crea e inicializa el servidor HTTP local devolviendo la instancia y el puerto real."""
    global AUTO_EXIT_ENABLED, _HTTPD_REF
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    AUTO_EXIT_ENABLED = auto_exit
    try:
        httpd = ThreadingHTTPServer((host, port), LiquidacionesHandler)
    except OSError:
        if port == 0:
            raise
        httpd = ThreadingHTTPServer((host, 0), LiquidacionesHandler)
    with _LIFECYCLE_LOCK:
        _HTTPD_REF = httpd
    actual_port = int(httpd.server_address[1])
    return httpd, actual_port


def run() -> None:
    httpd, actual_port = start_server(HOST, PORT, auto_exit=False)
    if sys.stdout is not None:
        print(f"Servidor de Liquidaciones iniciado en http://{HOST}:{actual_port}")
        print(f"Datos persistentes en: {DRAFT_FILE}")
        print(f"Memoria inicial del servidor: {_get_memory_mb()} MB")
        print("Presiona Ctrl+C para detener.")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        if sys.stdout is not None:
            print("\nServidor detenido.")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    run()
