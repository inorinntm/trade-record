param([switch]$NoBrowser)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$url = "http://127.0.0.1:4173"
$pidFile = Join-Path $root ".trade-record-local.pid"
$outLog = Join-Path $root ".local-server.log"
$errorLog = Join-Path $root ".local-server-error.log"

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

Write-Host "Trade Record is running locally: $url" -ForegroundColor Green
if (-not $NoBrowser) { Start-Process $url }
