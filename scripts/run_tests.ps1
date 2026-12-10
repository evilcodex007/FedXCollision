# Runs the automated tests. On Windows the compiled-sketch tests are skipped (they need g++ and a Linux pty).
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
.\venv\Scripts\python.exe -m pytest -q tests
.\venv\Scripts\python.exe tests\verify_all.py
