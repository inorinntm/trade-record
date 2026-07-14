param(
  [string]$BaseUrl = "http://127.0.0.1:4173"
)

$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
$varsPath = Join-Path $root ".dev.vars"
$logPath = Join-Path $root ".research-sync.log"

function Read-DevVars {
  $values = @{}
  if (-not (Test-Path -LiteralPath $varsPath)) { return $values }
  foreach ($line in Get-Content -LiteralPath $varsPath) {
    if ($line -match '^\s*#' -or $line -notmatch '^\s*([^=]+?)\s*=\s*(.*)\s*$') { continue }
    $values[$matches[1].Trim()] = $matches[2].Trim()
  }
  return $values
}

$vars = Read-DevVars
$autoSync = if ($vars.ContainsKey("RESEARCH_AUTO_SYNC")) { $vars["RESEARCH_AUTO_SYNC"] } else { "false" }
if ($autoSync.ToLowerInvariant() -ne "true") { exit 0 }

$interval = 900
if ($vars["RESEARCH_SYNC_INTERVAL_SECONDS"] -as [int]) {
  $interval = [Math]::Max(300, [int]$vars["RESEARCH_SYNC_INTERVAL_SECONDS"])
}

$headers = @{ "Content-Type" = "application/json" }
if ($vars["RESEARCH_SYNC_SECRET"]) {
  $headers["Authorization"] = "Bearer $($vars['RESEARCH_SYNC_SECRET'])"
}

while ($true) {
  foreach ($provider in @("sec", "ir")) {
    try {
      $body = @{ provider = $provider } | ConvertTo-Json -Compress
      $result = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/research/sync" -Headers $headers -Body $body -TimeoutSec 240
      "$(Get-Date -Format o) $provider success $($result | ConvertTo-Json -Compress -Depth 4)" | Add-Content -LiteralPath $logPath
    } catch {
      "$(Get-Date -Format o) $provider failed $($_.Exception.Message)" | Add-Content -LiteralPath $logPath
    }
  }
  Start-Sleep -Seconds $interval
}
