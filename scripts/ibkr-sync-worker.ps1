param(
  [string]$BaseUrl = "http://127.0.0.1:4173"
)

$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
$logPath = Join-Path $root ".ibkr-auto-sync.log"
$markerPath = Join-Path $root ".ibkr-auto-sync-date"
$newYork = [TimeZoneInfo]::FindSystemTimeZoneById("Eastern Standard Time")

function Write-SyncLog([string]$message) {
  "$(Get-Date -Format o) $message" | Add-Content -LiteralPath $logPath
}

while ($true) {
  try {
    $easternNow = [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $newYork)
    $weekday = $easternNow.DayOfWeek -notin @([DayOfWeek]::Saturday, [DayOfWeek]::Sunday)
    $afterCutoff = $easternNow.TimeOfDay -ge [TimeSpan]::FromMinutes(22 * 60 + 15)
    $dateKey = $easternNow.ToString("yyyy-MM-dd")
    $completedDate = if (Test-Path -LiteralPath $markerPath) { (Get-Content -LiteralPath $markerPath -Raw).Trim() } else { "" }
    if ($weekday -and $afterCutoff -and $completedDate -ne $dateKey) {
      $status = Invoke-RestMethod -Uri "$BaseUrl/api/sync/ibkr" -TimeoutSec 20
      $modes = @()
      if ($status.liveConfigured) { $modes += "live" }
      if ($status.paperConfigured) { $modes += "paper" }
      $allSucceeded = $true
      foreach ($mode in $modes) {
        try {
          $body = @{ accountMode = $mode } | ConvertTo-Json -Compress
          $result = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/sync/ibkr" -ContentType "application/json" -Body $body -TimeoutSec 300
          Write-SyncLog "$mode account success: $($result.message)"
          if ($status.marketDataConfigured) {
            $market = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/sync/market" -ContentType "application/json" -Body $body -TimeoutSec 300
            Write-SyncLog "$mode market success: $($market.message)"
          }
        } catch {
          $allSucceeded = $false
          Write-SyncLog "$mode failed: $($_.Exception.Message)"
        }
      }
      if ($modes.Count -gt 0 -and $allSucceeded) { Set-Content -LiteralPath $markerPath -Value $dateKey -Encoding ascii }
    }
  } catch {
    Write-SyncLog "worker check failed: $($_.Exception.Message)"
  }
  Start-Sleep -Seconds 900
}
