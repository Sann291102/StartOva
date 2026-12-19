<#
.SYNOPSIS
  Register (or remove) a Windows scheduled task that starts the StartOva runtime
  when you log in, so a reboot does not leave the trading stack off.

.DESCRIPTION
  Creates the task "StartOva Runtime" for the CURRENT user:
    - trigger: at your logon, after a 1-minute delay (lets Postgres and the
      network come up first; the supervisor also waits up to 3 minutes for
      Postgres on its own)
    - action:  node scripts\runtime\supervisor.mjs, in this repository
    - if the supervisor itself stops unexpectedly, Windows restarts it
      (every 1 minute, up to 3 times)
  It runs only while you are logged in (no stored password). It does not
  log you in to Dhan: run `npm run dhan:login` each morning.

  Run it yourself, once, from the repository root:
    powershell -ExecutionPolicy Bypass -File scripts\runtime\install-windows-task.ps1
  Remove it:
    powershell -ExecutionPolicy Bypass -File scripts\runtime\install-windows-task.ps1 -Uninstall

.NOTES
  Build first (npm run prod:build). The task starts the built services; it
  never builds and never runs in watch mode.
#>
param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$TaskName = 'StartOva Runtime'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path

if ($Uninstall) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Removed scheduled task '$TaskName'."
  } else {
    Write-Host "No scheduled task named '$TaskName'."
  }
  exit 0
}

$node = (Get-Command node -ErrorAction Stop).Source
$supervisor = Join-Path $Root 'scripts\runtime\supervisor.mjs'
if (-not (Test-Path $supervisor)) { throw "Supervisor not found at $supervisor" }
if (-not (Test-Path (Join-Path $Root 'services\api\dist\main.js'))) {
  throw 'StartOva is not built. Run: npm run prod:build'
}

$action = New-ScheduledTaskAction -Execute $node -Argument "`"$supervisor`"" -WorkingDirectory $Root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$trigger.Delay = 'PT1M'
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) `
  -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description "Starts the StartOva production runtime (supervised, no watch mode) at logon. Repository: $Root" -Force | Out-Null

Write-Host "Registered '$TaskName': starts the StartOva runtime 1 minute after you log in."
Write-Host "It runs: $node `"$supervisor`"  (in $Root)"
Write-Host 'Check it any time with: npm run prod:status'
