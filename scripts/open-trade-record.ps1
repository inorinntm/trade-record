param(
  [switch]$NoBrowser,
  [switch]$NoAutoSync
)

$ErrorActionPreference = "Stop"
$startScript = Join-Path $PSScriptRoot "start-local.ps1"
$url = "http://127.0.0.1:4173"

if (-not $NoBrowser) {
  try {
    $noticeShell = New-Object -ComObject WScript.Shell
    $null = $noticeShell.Popup("Trade Record is starting. The first launch after restarting Windows can take 1-3 minutes. The browser will open only when the app is ready. Please do not click again.", 6, "Trade Record", 64)
  } catch {
    # A startup notification is optional; continue if Windows cannot show it.
  }
}

try {
  $arguments = @{ NoBrowser = $true }
  if ($NoAutoSync) { $arguments.NoAutoSync = $true }
  & $startScript @arguments
  if (-not $NoBrowser) {
    try {
      Start-Process -FilePath "$env:SystemRoot\explorer.exe" -ArgumentList $url
    } catch {
      Start-Process $url
    }
  }
} catch {
  $message = "Trade Record could not start.`n`n$($_.Exception.Message)`n`nIf this keeps happening, send this message to Codex."
  try {
    $shell = New-Object -ComObject WScript.Shell
    $null = $shell.Popup($message, 0, "Trade Record startup failed", 16)
  } catch {
    Write-Error $message
  }
  exit 1
}
