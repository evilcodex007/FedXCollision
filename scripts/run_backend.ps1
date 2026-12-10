# Starts the Flask backend on http://127.0.0.1:5000 (Ctrl+C to stop; the COM port is released on exit).
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
.\venv\Scripts\python.exe backend\app.py
