$ErrorActionPreference = "SilentlyContinue"
$root = Split-Path -Parent $PSScriptRoot
$pidFile = Join-Path $root ".trade-record-local.pid"

if (Test-Path $pidFile) {
  $serverPid = [int](Get-Content -LiteralPath $pidFile -Raw)
  & taskkill.exe /PID $serverPid /T /F | Out-Null
  Remove-Item -LiteralPath $pidFile -Force
}

Write-Host "Trade Record local server has stopped."
