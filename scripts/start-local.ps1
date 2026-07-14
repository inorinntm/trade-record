param([switch]$NoBrowser)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$url = "http://127.0.0.1:4173"
$pidFile = Join-Path $root ".trade-record-local.pid"
$outLog = Join-Path $root ".local-server.log"
$errorLog = Join-Path $root ".local-server-error.log"
$researchWorkerPidFile = Join-Path $root ".research-sync-worker.pid"
$researchWorkerScript = Join-Path $root "scripts\research-sync-worker.ps1"

function Test-TradeRecord {
  try {
    $response = Invoke-WebRequest -Uri "$url/api/sync/ibkr" -UseBasicParsing -TimeoutSec 2
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

if (-not (Test-Path (Join-Path $root "node_modules"))) {
  Write-Host "First run: installing dependencies..."
  & npm.cmd install --prefix $root
  if ($LASTEXITCODE -ne 0) { throw "Dependency installation failed." }
}

if (-not (Test-Path (Join-Path $root ".dev.vars"))) {
  throw "Local secrets file .dev.vars is missing."
}

if (-not (Test-TradeRecord)) {
  Remove-Item -LiteralPath $outLog, $errorLog -Force -ErrorAction SilentlyContinue
  $startInfo = New-Object System.Diagnostics.ProcessStartInfo
  $startInfo.FileName = "$env:SystemRoot\System32\cmd.exe"
  $startInfo.Arguments = "/d /s /c `"npm.cmd run local 1>`"$outLog`" 2>`"$errorLog`"`""
  $startInfo.WorkingDirectory = $root
  $startInfo.UseShellExecute = $false
  $startInfo.CreateNoWindow = $true
  $process = [System.Diagnostics.Process]::Start($startInfo)
  Set-Content -LiteralPath $pidFile -Value $process.Id -Encoding ascii

  $ready = $false
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    Start-Sleep -Milliseconds 500
    if ($process.HasExited) { break }
    if (Test-TradeRecord) { $ready = $true; break }
  }
  if (-not $ready) {
    $detail = if (Test-Path $errorLog) { Get-Content -LiteralPath $errorLog -Tail 20 | Out-String } else { "No error log was produced." }
    throw "Trade Record failed to start.`n$detail"
  }
}

$autoSync = Select-String -LiteralPath (Join-Path $root ".dev.vars") -Pattern '^\s*RESEARCH_AUTO_SYNC\s*=\s*true\s*$' -Quiet
if (Test-Path -LiteralPath $researchWorkerPidFile) {
  $existingWorkerPid = [int](Get-Content -LiteralPath $researchWorkerPidFile -Raw)
  if (-not (Get-Process -Id $existingWorkerPid -ErrorAction SilentlyContinue)) {
    Remove-Item -LiteralPath $researchWorkerPidFile -Force
  }
}
if ($autoSync -and -not (Test-Path -LiteralPath $researchWorkerPidFile)) {
  $workerStart = New-Object System.Diagnostics.ProcessStartInfo
  $workerStart.FileName = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  $workerStart.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$researchWorkerScript`""
  $workerStart.WorkingDirectory = $root
  $workerStart.UseShellExecute = $false
  $workerStart.CreateNoWindow = $true
  $worker = [System.Diagnostics.Process]::Start($workerStart)
  Set-Content -LiteralPath $researchWorkerPidFile -Value $worker.Id -Encoding ascii
  Write-Host "Research auto-sync worker is running." -ForegroundColor Green
}

Write-Host "Trade Record is running locally: $url" -ForegroundColor Green
if (-not $NoBrowser) { Start-Process $url }
