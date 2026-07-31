param(
  [switch]$NoBrowser,
  [switch]$NoAutoSync
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$url = "http://127.0.0.1:4173"
$pidFile = Join-Path $root ".trade-record-local.pid"
$outLog = Join-Path $root ".local-server.log"
$errorLog = Join-Path $root ".local-server-error.log"
$researchWorkerPidFile = Join-Path $root ".research-sync-worker.pid"
$researchWorkerScript = Join-Path $root "scripts\research-sync-worker.ps1"
$ibkrWorkerPidFile = Join-Path $root ".ibkr-sync-worker.pid"
$ibkrWorkerScript = Join-Path $root "scripts\ibkr-sync-worker.ps1"
$ibkrLivePidFile = Join-Path $root ".ibkr-live-bridge.pid"
$ibkrLiveScript = Join-Path $root "scripts\ibkr-live-bridge.mjs"
$ibkrLiveOutLog = Join-Path $root ".ibkr-live-bridge.log"
$ibkrLiveErrorLog = Join-Path $root ".ibkr-live-bridge-error.log"
$serverRunner = Join-Path $root "scripts\run-local-server.cmd"

function Test-TradeRecord {
  try {
    $response = Invoke-WebRequest -Uri "$url/api/sync/ibkr" -UseBasicParsing -TimeoutSec 2
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

function Stop-TradeRecordProcess {
  param([System.Diagnostics.Process]$Process)
  if (-not $Process) { return }
  & taskkill.exe /PID $Process.Id /T /F 2>$null | Out-Null
  Start-Sleep -Milliseconds 300
}

function Remove-IncompleteViteCache {
  $viteCache = Join-Path $root "node_modules\.vite"
  if (-not (Test-Path -LiteralPath $viteCache)) { return }

  foreach ($name in @("deps", "deps_rsc", "deps_ssr")) {
    $cachePath = Join-Path $viteCache $name
    $metadataPath = Join-Path $cachePath "_metadata.json"
    if ((Test-Path -LiteralPath $cachePath) -and -not (Test-Path -LiteralPath $metadataPath)) {
      Remove-Item -LiteralPath $cachePath -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

function Remove-StaleProcessFile {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $value = (Get-Content -LiteralPath $Path -Raw).Trim()
  $processId = 0
  if (-not [int]::TryParse($value, [ref]$processId)) {
    Remove-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    return
  }
  if (-not (Get-Process -Id $processId -ErrorAction SilentlyContinue)) {
    Remove-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
  }
}

function Get-TrackedProcess {
  if (-not (Test-Path -LiteralPath $pidFile)) { return $null }
  $value = (Get-Content -LiteralPath $pidFile -Raw).Trim()
  $processId = 0
  if (-not [int]::TryParse($value, [ref]$processId)) { return $null }
  return Get-Process -Id $processId -ErrorAction SilentlyContinue
}

function Wait-ForTradeRecord {
  param([System.Diagnostics.Process]$Process)
  $deadline = [DateTime]::UtcNow.AddMinutes(3)
  while ([DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 500
    if (Test-TradeRecord) { return $true }
    if ($Process -and $Process.HasExited) { return $false }
  }
  return $false
}

function Start-TradeRecord {
  Remove-Item -LiteralPath $outLog, $errorLog -Force -ErrorAction SilentlyContinue
  $process = Start-Process -FilePath $serverRunner -WorkingDirectory $root -WindowStyle Hidden -PassThru
  Set-Content -LiteralPath $pidFile -Value $process.Id -Encoding ascii
  return $process
}

function LastLogLines {
  $lines = @()
  if (Test-Path -LiteralPath $errorLog) { $lines += Get-Content -LiteralPath $errorLog -Tail 20 }
  if (-not $lines -and (Test-Path -LiteralPath $outLog)) { $lines += Get-Content -LiteralPath $outLog -Tail 20 }
  return ($lines -join [Environment]::NewLine)
}

if (-not (Test-Path (Join-Path $root "node_modules"))) {
  Write-Host "Installing dependencies for the first run..." -ForegroundColor Yellow
  & npm.cmd install --prefix $root
  if ($LASTEXITCODE -ne 0) { throw "Dependencies could not be installed." }
}

if (-not (Test-Path (Join-Path $root ".dev.vars"))) {
  throw "Missing .dev.vars. Restore the local configuration file before starting Trade Record."
}

Remove-StaleProcessFile $pidFile
Remove-StaleProcessFile $researchWorkerPidFile
Remove-StaleProcessFile $ibkrWorkerPidFile
Remove-StaleProcessFile $ibkrLivePidFile
Remove-IncompleteViteCache

if (-not (Test-TradeRecord)) {
  $server = Get-TrackedProcess
  if ($server) {
    # A live PID with an unresponsive HTTP endpoint is a false start. Restart
    # its whole process tree instead of silently waiting on the wedged server.
    Stop-TradeRecordProcess $server
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  }
  $server = Start-TradeRecord
  $ready = Wait-ForTradeRecord $server
  if (-not $ready) {
    Stop-TradeRecordProcess $server
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
    $detail = LastLogLines
    if (-not $detail) { $detail = "The local server did not become ready within 3 minutes." }
    throw "Trade Record could not start.`n$detail"
  }
}

if (-not $NoAutoSync) {
  if (-not (Test-Path -LiteralPath $ibkrWorkerPidFile)) {
    $ibkrWorker = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $ibkrWorkerScript -WorkingDirectory $root -WindowStyle Hidden -PassThru
    Set-Content -LiteralPath $ibkrWorkerPidFile -Value $ibkrWorker.Id -Encoding ascii
  }
  $liveBridgeConfig = Join-Path $root ".ibkr-live.env"
  $liveBridgeEnabled = (Test-Path -LiteralPath $liveBridgeConfig) -and (Select-String -LiteralPath $liveBridgeConfig -Pattern '^\s*IBKR_LIVE_ENABLED\s*=\s*true\s*$' -Quiet)
  if ($liveBridgeEnabled -and -not (Test-Path -LiteralPath $ibkrLivePidFile)) {
    $node = (Get-Command node -ErrorAction Stop).Source
    $liveBridge = Start-Process -FilePath $node -ArgumentList $ibkrLiveScript -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $ibkrLiveOutLog -RedirectStandardError $ibkrLiveErrorLog -PassThru
    Set-Content -LiteralPath $ibkrLivePidFile -Value $liveBridge.Id -Encoding ascii
  }
  $autoSync = Select-String -LiteralPath (Join-Path $root ".dev.vars") -Pattern '^\s*RESEARCH_AUTO_SYNC\s*=\s*true\s*$' -Quiet
  if ($autoSync -and -not (Test-Path -LiteralPath $researchWorkerPidFile)) {
    $worker = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $researchWorkerScript -WorkingDirectory $root -WindowStyle Hidden -PassThru
    Set-Content -LiteralPath $researchWorkerPidFile -Value $worker.Id -Encoding ascii
  }
}

Write-Host "Trade Record is ready: $url" -ForegroundColor Green
if (-not $NoBrowser) {
  try {
    Start-Process -FilePath "$env:SystemRoot\explorer.exe" -ArgumentList $url
  } catch {
    Start-Process $url
  }
}
