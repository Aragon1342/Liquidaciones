# Liquidaciones

Sistema ligero de control de recibos de caja, cuadre de boletas de deposito y generacion automatica de liquidaciones en Excel (`.xlsx`) y PDF (`.pdf`).

## Descarga (Windows)

Descarga el archivo ejecutable **`Liquidaciones.exe`** desde la seccion de **Releases** (tag `1.0.0`) en GitHub:

1. Entra a la pestana **Releases** del repositorio y selecciona la version **`1.0.0`**.
2. Descarga `Liquidaciones.exe` y colocalo en una carpeta propia con permisos de escritura (por ejemplo `C:\Liquidaciones\`).
3. Ejecuta `Liquidaciones.exe`. El programa abrira la interfaz en una ventana de aplicacion independiente (usando Microsoft Edge o Google Chrome instalado en el equipo) y se cerrara automaticamente al cerrar la ventana.

## Guardado de datos y archivos generados

- **`data/borrador_actual.json`**: guarda automaticamente la liquidacion en curso (recibos, boletas de deposito, empresa, periodo y comision) junto con un respaldo `data/borrador_actual.bak.json`.
- **`output/`**: copia local de los archivos Excel y PDF generados con nombre `<Empresa> - <Periodo>.xlsx` y `.pdf`. Ademas, los botones **Guardar Excel** y **Guardar PDF** permiten elegir carpeta y nombre desde el explorador de archivos.
- Si `Liquidaciones.exe` se ubica en una carpeta sin permisos de escritura (como `C:\Program Files\`), las carpetas `data/` y `output/` se crean automaticamente en `%LOCALAPPDATA%\Liquidaciones`.

## Ejecucion en modo desarrollo

Requisitos: Python 3.10+ y dependencias de `requirements.txt` (`openpyxl`, `reportlab`).

```powershell
pip install -r requirements.txt
python server.py
```

Luego abre `http://127.0.0.1:8000` en tu navegador.
