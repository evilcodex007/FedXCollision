# One-time setup on Windows 11. Run from the project folder in PowerShell:
#   Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
#   .\scripts\setup_windows.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
Write-Host "Project folder: $root"
if (-not (Test-Path ".\venv")) { py -3.13 -m venv venv }
.\venv\Scripts\python.exe -m pip install --upgrade pip
.\venv\Scripts\python.exe -m pip install -r requirements.txt
Set-Location .\frontend
npm install
Set-Location $root
if (-not (Test-Path ".\.env")) { Copy-Item ".env.example" ".env" }
Write-Host "Setup finished. Next: .\scripts\run_backend.ps1 (window 1) and .\scripts\run_frontend.ps1 (window 2)."
