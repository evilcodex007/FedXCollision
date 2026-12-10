# Starts the dashboard on http://localhost:5173 (needs the backend running).
$root = Split-Path -Parent $PSScriptRoot
Set-Location (Join-Path $root "frontend")
npm run dev
