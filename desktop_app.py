"""Lanzador de escritorio para Liquidaciones.exe (sin ventana de consola)."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser

import server

PREFERRED_PORT = 18765
WATCHDOG_INTERVAL_SECONDS = 10
WATCHDOG_IDLE_LIMIT_SECONDS = 90


def _find_app_browser() -> str | None:
    """Busca Microsoft Edge o Google Chrome para abrir en modo ventana de aplicacion."""
    env_dirs = [
        os.environ.get("ProgramFiles(x86)", ""),
        os.environ.get("ProgramFiles", ""),
        os.environ.get("LOCALAPPDATA", ""),
    ]
    candidates = []
    for base in env_dirs:
        if not base:
            continue
        candidates.append(os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"))
        candidates.append(os.path.join(base, "Google", "Chrome", "Application", "chrome.exe"))

    for path in candidates:
        if os.path.isfile(path):
            return path

    for exe in ("msedge.exe", "msedge", "chrome.exe", "chrome"):
        found = shutil.which(exe)
        if found:
            return found

    return None


def _open_app_window(url: str) -> None:
    """Abre la interfaz en ventana independiente (--app) o en el navegador por defecto."""
    browser = _find_app_browser()
    if browser:
        kwargs: dict = {}
        if sys.platform == "win32":
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            subprocess.Popen(
                [browser, f"--app={url}", "--window-size=1280,760"],
                **kwargs,
            )
            return
        except OSError:
            pass
    webbrowser.open(url)


def _is_existing_instance(port: int) -> bool:
    """Detecta si ya hay una instancia de Liquidaciones respondiendo en ese puerto."""
    url = f"http://127.0.0.1:{port}/api/salud"
    try:
        with urllib.request.urlopen(url, timeout=0.4) as resp:
            if resp.status != 200:
                return False
            data = json.loads(resp.read().decode("utf-8"))
            return data.get("estado") == "ok"
    except Exception:
        return False


def _watchdog_loop(httpd) -> None:
    """Apaga el servidor si la ventana se cerro de golpe sin enviar /api/cerrar."""
    while True:
        time.sleep(WATCHDOG_INTERVAL_SECONDS)
        if server.is_idle_beyond(WATCHDOG_IDLE_LIMIT_SECONDS):
            try:
                httpd.shutdown()
            except Exception:
                pass
            return


def main() -> None:
    parser = argparse.ArgumentParser(description="Liquidaciones")
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="Inicia el servidor sin abrir la ventana del navegador.",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=PREFERRED_PORT,
        help="Puerto local preferido.",
    )
    args = parser.parse_args()

    port = args.port
    if not args.no_browser and _is_existing_instance(port):
        _open_app_window(f"http://127.0.0.1:{port}")
        return

    httpd, actual_port = server.start_server("127.0.0.1", port, auto_exit=True)
    url = f"http://127.0.0.1:{actual_port}"

    if not args.no_browser:
        opener = threading.Timer(0.25, _open_app_window, args=(url,))
        opener.daemon = True
        opener.start()

    watchdog = threading.Thread(target=_watchdog_loop, args=(httpd,), daemon=True)
    watchdog.start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        try:
            httpd.server_close()
        except Exception:
            pass


if __name__ == "__main__":
    main()
