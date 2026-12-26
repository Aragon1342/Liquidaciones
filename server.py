"""Servidor HTTP ligero para el sistema de Liquidaciones (bajo consumo de RAM)."""

from __future__ import annotations

import base64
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
from app.excel_generator import agregar_hoja_a_maestro, generar_excel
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
MASTER_BACKUP_DIR = DATA_DIR / "respaldos_maestro"
DRAFT_FILE = DATA_DIR / "borrador_actual.json"
DRAFT_BACKUP = DATA_DIR / "borrador_actual.bak.json"

HOST = os.environ.get("LIQ_HOST", "127.0.0.1")
PORT = int(os.environ.get("LIQ_PORT", "8000"))

MAX_BODY_BYTES = 30 * 1024 * 1024  # 30 MB (permite archivos maestros Excel grandes)
_DRAFT_LOCK = threading.Lock()
_DIALOG_LOCK = threading.Lock()
_LAST_DIALOG_DIR: Path | None = None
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


def _default_tab(tab_id: str = "liq-1") -> dict:
    return {
        "id": tab_id,
        "empresa": "",
        "periodo": "",
        "porcentaje_comision": 7,
        "recibos": [],
    }


def _default_draft() -> dict:
    return {
        "version": 2,
        "active_tab_id": "liq-1",
        "liquidaciones": [_default_tab("liq-1")],
        "ultima_actualizacion": None,
    }


def _normalize_tab_dict(raw: dict, fallback_id: str) -> dict:
    tab_id = str(raw.get("id") or fallback_id).strip() or fallback_id
    pct = raw.get("porcentaje_comision", 7)
    recibos = raw.get("recibos")
    return {
        "id": tab_id,
        "empresa": str(raw.get("empresa") or ""),
        "periodo": str(raw.get("periodo") or ""),
        "porcentaje_comision": pct if pct is not None else 7,
        "recibos": recibos if isinstance(recibos, list) else [],
    }


def _normalize_draft_data(data: dict) -> dict:
    """Convierte borradores v1 (una sola liquidacion) y v2 (multipestana) al formato v2."""
    if isinstance(data.get("liquidaciones"), list) and len(data["liquidaciones"]) > 0:
        tabs = []
        seen_ids = set()
        for idx, item in enumerate(data["liquidaciones"], start=1):
            if not isinstance(item, dict):
                continue
            tab = _normalize_tab_dict(item, f"liq-{idx}")
            if tab["id"] in seen_ids:
                tab["id"] = f"liq-{idx}-{len(seen_ids)}"
            seen_ids.add(tab["id"])
            tabs.append(tab)
        if not tabs:
            tabs = [_default_tab("liq-1")]
        active_id = str(data.get("active_tab_id") or tabs[0]["id"])
        if active_id not in {t["id"] for t in tabs}:
            active_id = tabs[0]["id"]
        return {
            "version": 2,
            "active_tab_id": active_id,
            "liquidaciones": tabs,
            "ultima_actualizacion": data.get("ultima_actualizacion"),
        }

    # Migracion automatica desde formato v1 (una sola liquidacion)
    migrated_tab = _normalize_tab_dict(data, "liq-1")
    return {
        "version": 2,
        "active_tab_id": migrated_tab["id"],
        "liquidaciones": [migrated_tab],
        "ultima_actualizacion": data.get("ultima_actualizacion"),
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
                    return _normalize_draft_data(data)
            except (OSError, json.JSONDecodeError, UnicodeDecodeError):
                continue
    return _default_draft()


def _write_draft_atomic(payload: dict) -> dict:
    """Guarda el borrador multipestana en disco de forma atomica con respaldo automatico."""
    if not isinstance(payload, dict):
        raise ValueError("El borrador debe ser un objeto JSON.")

    normalized = _normalize_draft_data(payload)
    now_str = datetime.now().strftime("%d/%m/%Y %H:%M:%S")
    normalized["ultima_actualizacion"] = now_str

    with _DRAFT_LOCK:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        tmp_path = DATA_DIR / "borrador_actual.json.tmp"
        serialized = json.dumps(normalized, ensure_ascii=False, indent=2)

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


class _OpenFileNameW(ctypes.Structure):
    """Estructura OPENFILENAMEW de Win32 con punteros de cadena tipados como c_void_p."""

    _fields_ = [
        ("lStructSize", ctypes.c_uint32),
        ("hwndOwner", ctypes.c_void_p),
        ("hInstance", ctypes.c_void_p),
        ("lpstrFilter", ctypes.c_void_p),
        ("lpstrCustomFilter", ctypes.c_void_p),
        ("nMaxCustFilter", ctypes.c_uint32),
        ("nFilterIndex", ctypes.c_uint32),
        ("lpstrFile", ctypes.c_void_p),
        ("nMaxFile", ctypes.c_uint32),
        ("lpstrFileTitle", ctypes.c_void_p),
        ("nMaxFileTitle", ctypes.c_uint32),
        ("lpstrInitialDir", ctypes.c_void_p),
        ("lpstrTitle", ctypes.c_void_p),
        ("Flags", ctypes.c_uint32),
        ("nFileOffset", ctypes.c_uint16),
        ("nFileExtension", ctypes.c_uint16),
        ("lpstrDefExt", ctypes.c_void_p),
        ("lCustData", ctypes.c_ssize_t),
        ("lpfnHook", ctypes.c_void_p),
        ("lpTemplateName", ctypes.c_void_p),
        ("pvReserved", ctypes.c_void_p),
        ("dwReserved", ctypes.c_uint32),
        ("FlagsEx", ctypes.c_uint32),
    ]


def _open_windows_file_dialog(
    mode: str,
    title: str,
    filter_spec: str,
    default_ext: str,
    suggested_name: str = "",
) -> Path | None:
    """Abre el explorador nativo de Windows (Guardar o Abrir) usando comdlg32 sin tkinter."""
    global _LAST_DIALOG_DIR

    if sys.platform != "win32":
        raise NotImplementedError("El dialogo nativo solo esta disponible en Windows.")

    ole32 = ctypes.windll.ole32
    user32 = ctypes.windll.user32
    comdlg32 = ctypes.windll.comdlg32

    ole32.CoInitializeEx.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
    ole32.CoInitializeEx.restype = ctypes.c_long
    ole32.CoUninitialize.argtypes = []
    ole32.CoUninitialize.restype = None

    user32.CreateWindowExW.argtypes = [
        ctypes.c_uint32,
        ctypes.c_wchar_p,
        ctypes.c_wchar_p,
        ctypes.c_uint32,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
    ]
    user32.CreateWindowExW.restype = ctypes.c_void_p
    user32.DestroyWindow.argtypes = [ctypes.c_void_p]
    user32.DestroyWindow.restype = ctypes.c_int

    comdlg32.GetSaveFileNameW.argtypes = [ctypes.POINTER(_OpenFileNameW)]
    comdlg32.GetSaveFileNameW.restype = ctypes.c_int
    comdlg32.GetOpenFileNameW.argtypes = [ctypes.POINTER(_OpenFileNameW)]
    comdlg32.GetOpenFileNameW.restype = ctypes.c_int
    comdlg32.CommDlgExtendedError.argtypes = []
    comdlg32.CommDlgExtendedError.restype = ctypes.c_uint32

    # Mantener vivas todas las referencias a los buffers Unicode durante toda la llamada
    file_buf = ctypes.create_unicode_buffer(suggested_name if mode == "save" else "", 4096)
    filter_buf = ctypes.create_unicode_buffer(filter_spec)
    title_buf = ctypes.create_unicode_buffer(title)
    ext_buf = ctypes.create_unicode_buffer(default_ext)

    initial_dir = _LAST_DIALOG_DIR if (_LAST_DIALOG_DIR and _LAST_DIALOG_DIR.is_dir()) else None
    init_dir_buf = ctypes.create_unicode_buffer(str(initial_dir)) if initial_dir else None

    ofn_overwrite_prompt = 0x00000002
    ofn_no_change_dir = 0x00000008
    ofn_path_must_exist = 0x00000800
    ofn_file_must_exist = 0x00001000
    ofn_explorer = 0x00080000

    flags = ofn_no_change_dir | ofn_explorer | ofn_path_must_exist
    if mode == "save":
        flags |= ofn_overwrite_prompt
    else:
        flags |= ofn_file_must_exist

    coinit_apartment_threaded = 0x2
    ws_ex_topmost = 0x00000008
    hr = ole32.CoInitializeEx(None, coinit_apartment_threaded)
    com_initialized = hr in (0, 1)  # S_OK o S_FALSE
    hwnd_owner = None
    try:
        hwnd_owner = user32.CreateWindowExW(
            ws_ex_topmost,
            "STATIC",
            "",
            0,
            0,
            0,
            0,
            0,
            None,
            None,
            None,
            None,
        )

        ofn = _OpenFileNameW()
        ofn.lStructSize = ctypes.sizeof(_OpenFileNameW)
        ofn.hwndOwner = hwnd_owner
        ofn.lpstrFilter = ctypes.addressof(filter_buf)
        ofn.nFilterIndex = 1
        ofn.lpstrFile = ctypes.addressof(file_buf)
        ofn.nMaxFile = len(file_buf)
        ofn.lpstrInitialDir = ctypes.addressof(init_dir_buf) if init_dir_buf is not None else None
        ofn.lpstrTitle = ctypes.addressof(title_buf)
        ofn.Flags = flags
        ofn.lpstrDefExt = ctypes.addressof(ext_buf)

        fn = comdlg32.GetSaveFileNameW if mode == "save" else comdlg32.GetOpenFileNameW
        ok = fn(ctypes.byref(ofn))
        if not ok:
            err = comdlg32.CommDlgExtendedError()
            if err == 0:
                return None
            raise OSError(f"Error en el dialogo de archivos (codigo {err}).")

        selected_raw = file_buf.value.strip()
        if not selected_raw:
            return None

        selected = Path(selected_raw)
        if mode == "save" and default_ext and not selected.suffix:
            selected = selected.with_suffix(f".{default_ext}")

        _LAST_DIALOG_DIR = selected.parent
        return selected
    finally:
        if hwnd_owner:
            user32.DestroyWindow(hwnd_owner)
        if com_initialized:
            ole32.CoUninitialize()


def _open_file_with_default_app(path: Path) -> tuple[bool, str | None]:
    """Abre un archivo con la aplicacion predeterminada de Windows."""
    if sys.platform != "win32":
        return False, "Apertura automatica disponible unicamente en Windows."
    try:
        os.startfile(str(path))
        return True, None
    except OSError as exc:
        return False, str(exc)


class LiquidacionesHandler(BaseHTTPRequestHandler):
    server_version = "LiquidacionesHTTP/1.2"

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
                {"error": "Tamano de solicitud invalido o archivo demasiado grande (max 30 MB)."},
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
        self.send_header("Cache-Control", "no-store")
        if as_attachment:
            ascii_name = _ascii_filename_fallback(path.name)
            utf8_name = quote(path.name, safe="")
            self.send_header(
                "Content-Disposition",
                f'attachment; filename="{ascii_name}"; filename*=UTF-8\'\'{utf8_name}',
            )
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

    def _handle_append_master(self) -> None:
        payload = self._read_json_body()
        if payload is None:
            return

        raw_b64 = str(payload.get("archivo_base64") or "").strip()
        if not raw_b64:
            self._send_json(
                HTTPStatus.BAD_REQUEST,
                {"error": "No se recibio el contenido del archivo maestro."},
            )
            return

        orig_name = _sanitize_filename(str(payload.get("nombre_archivo") or "maestro.xlsx"))
        if not orig_name.lower().endswith(".xlsx"):
            orig_name += ".xlsx"

        liq_payload = payload.get("liquidacion")
        try:
            liquidacion = parse_liquidacion(liq_payload)
            resumen = calcular_resumen(liquidacion)
        except ValueError as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        try:
            master_bytes = base64.b64decode(raw_b64)
        except Exception:
            self._send_json(
                HTTPStatus.BAD_REQUEST,
                {"error": "El archivo maestro enviado no tiene formato base64 valido."},
            )
            return

        # Guardar copia de respaldo del archivo maestro antes de modificarlo
        try:
            MASTER_BACKUP_DIR.mkdir(parents=True, exist_ok=True)
            backup_stem = orig_name[:-5] if orig_name.lower().endswith(".xlsx") else orig_name
            backup_path = MASTER_BACKUP_DIR / f"{backup_stem}.bak.xlsx"
            backup_path.write_bytes(master_bytes)
        except OSError:
            pass

        try:
            updated_bytes, sheet_name = agregar_hoja_a_maestro(
                master_bytes, liquidacion, resumen
            )
        except Exception as exc:
            self._send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"error": f"No se pudo abrir o actualizar el archivo maestro: {exc}"},
            )
            return

        self._send_json(
            HTTPStatus.OK,
            {
                "ok": True,
                "hoja": sheet_name,
                "nombre_archivo": orig_name,
                "archivo_base64": base64.b64encode(updated_bytes).decode("ascii"),
                "resumen": resumen.to_dict(),
                "memoria_mb": _get_memory_mb(),
            },
        )

    def _handle_save_file_native(self) -> None:
        payload = self._read_json_body()
        if payload is None:
            return

        if sys.platform != "win32":
            self._send_json(
                HTTPStatus.NOT_IMPLEMENTED,
                {"error": "El guardado nativo solo esta disponible en Windows."},
            )
            return

        filename = str(payload.get("archivo") or "").strip()
        kind = str(payload.get("tipo") or "").strip().lower()
        if not filename or "/" in filename or "\\" in filename or ".." in filename:
            self._send_json(
                HTTPStatus.BAD_REQUEST, {"error": "Nombre de archivo invalido."}
            )
            return

        src_path = (OUTPUT_DIR / filename).resolve()
        if OUTPUT_DIR.resolve() not in src_path.parents or not src_path.is_file():
            self._send_json(
                HTTPStatus.NOT_FOUND, {"error": "Archivo generado no encontrado."}
            )
            return

        if kind == "excel" or (not kind and filename.lower().endswith(".xlsx")):
            title = "Guardar archivo Excel"
            filter_spec = "Archivo de Excel (*.xlsx)\0*.xlsx\0Todos los archivos (*.*)\0*.*\0\0"
            default_ext = "xlsx"
        elif kind == "pdf" or (not kind and filename.lower().endswith(".pdf")):
            title = "Guardar documento PDF"
            filter_spec = "Documento PDF (*.pdf)\0*.pdf\0Todos los archivos (*.*)\0*.*\0\0"
            default_ext = "pdf"
        else:
            self._send_json(
                HTTPStatus.BAD_REQUEST, {"error": "Tipo de archivo invalido."}
            )
            return

        if not _DIALOG_LOCK.acquire(blocking=False):
            self._send_json(
                HTTPStatus.CONFLICT,
                {"error": "Ya hay un explorador de archivos abierto. Cierralo e intenta de nuevo."},
            )
            return

        try:
            dest_path = _open_windows_file_dialog(
                mode="save",
                title=title,
                filter_spec=filter_spec,
                default_ext=default_ext,
                suggested_name=filename,
            )
        except NotImplementedError as exc:
            self._send_json(HTTPStatus.NOT_IMPLEMENTED, {"error": str(exc)})
            return
        except OSError as exc:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})
            return
        finally:
            _DIALOG_LOCK.release()

        if dest_path is None:
            self._send_json(HTTPStatus.OK, {"ok": False, "cancelado": True})
            return

        try:
            if src_path.resolve() != dest_path.resolve():
                dest_path.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src_path, dest_path)
        except PermissionError:
            self._send_json(
                HTTPStatus.CONFLICT,
                {
                    "error": f'No se pudo guardar "{dest_path.name}" porque esta abierto en otro programa. Cierralo e intenta de nuevo.'
                },
            )
            return
        except OSError as exc:
            self._send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"error": f"No se pudo guardar el archivo: {exc}"},
            )
            return

        opened, err_open = _open_file_with_default_app(dest_path)
        self._send_json(
            HTTPStatus.OK,
            {
                "ok": True,
                "nombre": dest_path.name,
                "ruta": str(dest_path),
                "abierto": opened,
                "aviso_abrir": err_open,
            },
        )

    def _handle_append_master_native(self) -> None:
        payload = self._read_json_body()
        if payload is None:
            return

        liq_payload = payload.get("liquidacion")
        try:
            liquidacion = parse_liquidacion(liq_payload)
            resumen = calcular_resumen(liquidacion)
        except ValueError as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if sys.platform != "win32":
            self._send_json(
                HTTPStatus.NOT_IMPLEMENTED,
                {"error": "La seleccion nativa solo esta disponible en Windows."},
            )
            return

        if not _DIALOG_LOCK.acquire(blocking=False):
            self._send_json(
                HTTPStatus.CONFLICT,
                {"error": "Ya hay un explorador de archivos abierto. Cierralo e intenta de nuevo."},
            )
            return

        try:
            selected_path = _open_windows_file_dialog(
                mode="open",
                title="Seleccionar archivo maestro de Excel",
                filter_spec="Archivo de Excel (*.xlsx)\0*.xlsx\0\0",
                default_ext="xlsx",
            )
        except NotImplementedError as exc:
            self._send_json(HTTPStatus.NOT_IMPLEMENTED, {"error": str(exc)})
            return
        except OSError as exc:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})
            return
        finally:
            _DIALOG_LOCK.release()

        if selected_path is None:
            self._send_json(HTTPStatus.OK, {"ok": False, "cancelado": True})
            return

        if not selected_path.is_file():
            self._send_json(
                HTTPStatus.NOT_FOUND,
                {"error": "El archivo maestro seleccionado no existe."},
            )
            return

        if selected_path.suffix.lower() != ".xlsx":
            self._send_json(
                HTTPStatus.BAD_REQUEST,
                {"error": "El archivo maestro debe tener extension .xlsx."},
            )
            return

        try:
            master_bytes = selected_path.read_bytes()
        except OSError as exc:
            self._send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"error": f"No se pudo leer el archivo maestro: {exc}"},
            )
            return

        try:
            MASTER_BACKUP_DIR.mkdir(parents=True, exist_ok=True)
            backup_path = MASTER_BACKUP_DIR / f"{selected_path.stem}.bak.xlsx"
            backup_path.write_bytes(master_bytes)
        except OSError:
            pass

        try:
            updated_bytes, sheet_name = agregar_hoja_a_maestro(
                master_bytes, liquidacion, resumen
            )
        except Exception as exc:
            self._send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"error": f"No se pudo abrir o actualizar el archivo maestro: {exc}"},
            )
            return

        try:
            selected_path.write_bytes(updated_bytes)
        except PermissionError:
            self._send_json(
                HTTPStatus.CONFLICT,
                {
                    "error": f'No se pudo actualizar "{selected_path.name}" porque esta abierto en Excel. Cierralo e intenta de nuevo.'
                },
            )
            return
        except OSError as exc:
            self._send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"error": f"No se pudo guardar el archivo maestro: {exc}"},
            )
            return

        opened, err_open = _open_file_with_default_app(selected_path)
        self._send_json(
            HTTPStatus.OK,
            {
                "ok": True,
                "hoja": sheet_name,
                "nombre_archivo": selected_path.name,
                "ruta": str(selected_path),
                "abierto": opened,
                "aviso_abrir": err_open,
                "resumen": resumen.to_dict(),
                "memoria_mb": _get_memory_mb(),
            },
        )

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
        if parsed.path == "/api/agregar-maestro":
            self._handle_append_master()
            return
        if parsed.path == "/api/agregar-maestro-nativo":
            self._handle_append_master_native()
            return
        if parsed.path == "/api/guardar-archivo":
            self._handle_save_file_native()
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
