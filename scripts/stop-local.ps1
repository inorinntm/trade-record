$ErrorActionPreference = "SilentlyContinue"
$root = Split-Path -Parent $PSScriptRoot
$pidFile = Join-Path $root ".trade-record-local.pid"
$researchWorkerPidFile = Join-Path $root ".research-sync-worker.pid"

if (Test-Path $pidFile) {
  $serverPid = [int](Get-Content -LiteralPath $pidFile -Raw)
  & taskkill.exe /PID $serverPid /T /F | Out-Null
  Remove-Item -LiteralPath $pidFile -Force
}

if (Test-Path $researchWorkerPidFile) {
  $workerPid = [int](Get-Content -LiteralPath $researchWorkerPidFile -Raw)
  & taskkill.exe /PID $workerPid /T /F | Out-Null
  Remove-Item -LiteralPath $researchWorkerPidFile -Force
}

Write-Host "Trade Record local server has stopped."
