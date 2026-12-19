<#
.SYNOPSIS
  One-time switch of this Windows machine from the old folder, database and container names to StartOva.

.DESCRIPTION
  Run it ONCE, from a normal PowerShell window, with the app stopped and the
  Claude desktop app closed (both keep files open inside these folders, and
  Windows refuses to rename a folder that has open files):

    git -C "D:\TradeW Main Branch" fetch origin main
    git -C "D:\TradeW Main Branch" show origin/main:scripts/windows/switch-machine-to-startova.ps1 > "$env:TEMP\switch-machine-to-startova.ps1"
    powershell -ExecutionPolicy Bypass -File "$env:TEMP\switch-machine-to-startova.ps1" -WhatIf
    powershell -ExecutionPolicy Bypass -File "$env:TEMP\switch-machine-to-startova.ps1"

  -WhatIf only prints what would happen. Every step is skipped when it is
  already done, so the script can be re-run after a failure.

  1. Database: moves the Docker Postgres `tradew-postgres` (role/db `tradew`)
     into `startova-postgres` (role/db `startova`) with
     scripts/migrate-local-postgres-to-startova.mjs, and rewrites DATABASE_URL
     in the live checkout's .env files. The old container and volume are
     stopped and kept, not deleted.
  2. Folders: D:\TradeW LLC -> D:\StartOva LLC (and the TradeW items inside it),
     D:\TradeW Main Branch (+ .worktrees) -> D:\StartOva Main Branch (+ .worktrees),
     D:\TradeW-REA -> D:\StartOva-REA,
     D:\TradeW Private Content (+ Backups) -> D:\StartOva Private Content (+ Backups).
  3. Git: repairs every worktree link of both repositories after the move.
  4. Python: re-registers sentinel-py's editable install at its new path.
  5. Claude: copies each project's memory folder to the key for its new path,
     with the old paths in the notes updated. Transcripts are left in place.
  6. Reports (does not change) shortcuts and scheduled tasks that still point
     at a TradeW path.
#>
[CmdletBinding()]
param(
  [switch]$WhatIf,
  # The drive (or, for testing, a scratch folder) that holds the TradeW folders.
  [string]$Root = 'D:\',
  # Claude's per-folder data. Overridable for testing.
  [string]$ClaudeProjects = (Join-Path $env:USERPROFILE '.claude\projects'),
  # Testing only: skip the running-app / open-Claude checks and the database step.
  [switch]$SkipChecks,
  [switch]$SkipDatabase
)

# 'Continue', not 'Stop': under Windows PowerShell 5.1 any stderr line from git or
# docker would otherwise become a terminating error. Failures are checked explicitly.
$ErrorActionPreference = 'Continue'

# Run from a copy in %TEMP%: the original lives inside a folder this script renames.
$self = $MyInvocation.MyCommand.Path
if ($self -and -not $self.StartsWith($env:TEMP, [StringComparison]::OrdinalIgnoreCase)) {
  $copy = Join-Path $env:TEMP 'switch-machine-to-startova.ps1'
  Copy-Item -LiteralPath $self -Destination $copy -Force
  Set-Location $env:TEMP
  $argsList = @('-ExecutionPolicy', 'Bypass', '-File', $copy, '-Root', $Root, '-ClaudeProjects', $ClaudeProjects)
  if ($WhatIf) { $argsList += '-WhatIf' }
  if ($SkipChecks) { $argsList += '-SkipChecks' }
  if ($SkipDatabase) { $argsList += '-SkipDatabase' }
  & powershell.exe @argsList
  exit $LASTEXITCODE
}
Set-Location $env:TEMP

$Root = $Root.TrimEnd('\')
$MainOld = "$Root\TradeW Main Branch";          $MainNew = "$Root\StartOva Main Branch"
$LlcOld = "$Root\TradeW LLC";                   $LlcNew = "$Root\StartOva LLC"
$LiveOld = "$Root\TradeW LLC\TradeW"
$LiveNew = "$Root\StartOva LLC\StartOva"
$PrivOld = "$Root\TradeW Private Content";      $PrivNew = "$Root\StartOva Private Content"
$BackOld = "$Root\TradeW Private Content Backups"; $BackNew = "$Root\StartOva Private Content Backups"
$WtOld = "$Root\TradeW Main Branch.worktrees";   $WtNew = "$Root\StartOva Main Branch.worktrees"
$ReaOld = "$Root\TradeW-REA";                    $ReaNew = "$Root\StartOva-REA"

# Longest first, so a path is mapped by its most specific prefix.
$PathMap = [ordered]@{
  $LiveOld = $LiveNew
  $BackOld = $BackNew
  $WtOld   = $WtNew
  $ReaOld  = $ReaNew
  $PrivOld = $PrivNew
  $MainOld = $MainNew
  $LlcOld  = $LlcNew
}

function Say($m) { Write-Host "[startova] $m" }
function Act($m, [scriptblock]$do) {
  if ($WhatIf) { Write-Host "[startova] WOULD: $m" -ForegroundColor Cyan } else { Say $m; & $do }
}
function Map-Path([string]$p) {
  foreach ($k in $PathMap.Keys) {
    if ($p.Equals($k, [StringComparison]::OrdinalIgnoreCase) -or $p.StartsWith("$k\", [StringComparison]::OrdinalIgnoreCase)) {
      return $PathMap[$k] + $p.Substring($k.Length)
    }
  }
  return $p
}
# Every linked worktree of a repository, at its CURRENT location: read from the
# repo's own .git\worktrees\*\gitdir records (which still hold the old paths after
# a move) and mapped to the new names. Works the same on a first run and a re-run.
function Worktrees([string]$repo) {
  $admin = Join-Path $repo '.git\worktrees'
  if (-not (Test-Path -LiteralPath $admin)) { return @() }
  return @(Get-ChildItem -LiteralPath $admin -Directory | ForEach-Object {
    $gd = Join-Path $_.FullName 'gitdir'
    if (Test-Path -LiteralPath $gd) {
      $wt = ((Get-Content -LiteralPath $gd -TotalCount 1).Trim() -replace '/', '\') -replace '\\\.git$', ''
      Map-Path $wt
    }
  } | Where-Object { $_ -and (Test-Path -LiteralPath $_) })
}

# -- 0. preconditions ---------------------------------------------------------
if (-not $SkipChecks) {
$busy = @(3000, 3001, 4000, 4010, 4011, 4020, 4600) | Where-Object {
  Get-NetTCPConnection -LocalPort $_ -State Listen -ErrorAction SilentlyContinue
}
if ($busy) {
  Write-Host "[startova] The app is still running (listening on: $($busy -join ', ')). Stop it (Ctrl+C in its window, or npm run dev:stop), then run this again." -ForegroundColor Red
  exit 1
}
if (Get-Process -Name 'Claude' -ErrorAction SilentlyContinue) {
  Write-Host '[startova] The Claude desktop app is open. Close it fully (also from the tray), then run this again.' -ForegroundColor Red
  exit 1
}
}


# -- 1. database --------------------------------------------------------------
$names = if ($SkipDatabase) { @() } else { @(& docker ps -a --format '{{.Names}}' 2>$null) }
if ($SkipDatabase) {
  Say 'database: skipped (-SkipDatabase)'
} elseif ($names -contains 'startova-postgres') {
  Say 'database: startova-postgres already exists - already moved'
} elseif ($names -contains 'tradew-postgres') {
  $repo = if (Test-Path -LiteralPath $MainOld) { $MainOld } else { $MainNew }
  $work = Join-Path $env:TEMP 'startova-db-move'
  New-Item -ItemType Directory -Force -Path $work | Out-Null
  & git -C $repo fetch origin main --quiet
  # Taken from origin/main, so it does not matter which branch the checkout is on.
  # cmd's redirect keeps the bytes exactly (a PowerShell pipe would re-encode them).
  & cmd.exe /c "git -C `"$repo`" show origin/main:scripts/migrate-local-postgres-to-startova.mjs > `"$work\migrate.mjs`""
  & cmd.exe /c "git -C `"$repo`" show origin/main:infra/docker/docker-compose.yml > `"$work\docker-compose.yml`""
  if (-not (Test-Path -LiteralPath "$work\migrate.mjs") -or (Get-Item -LiteralPath "$work\migrate.mjs").Length -lt 1000) { throw 'could not read the migration script from origin/main' }
  $live = if (Test-Path -LiteralPath $LiveOld) { $LiveOld } else { $LiveNew }
  $env:MIGRATE_COMPOSE_FILE = Join-Path $work 'docker-compose.yml'
  $env:MIGRATE_ENV_FILES = (@('.env', 'packages\database\.env', 'services\api\.env') | ForEach-Object { Join-Path $live $_ }) -join ';'
  Act "move the database tradew-postgres -> startova-postgres (old one kept, stopped)" {
    & node (Join-Path $work 'migrate.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'database move failed; nothing else was changed' }
  }
} else {
  Say 'database: no tradew-postgres container (already moved, or never created)'
}

# -- 2. folders ---------------------------------------------------------------
$renames = @(
  @($LiveOld, 'StartOva'),
  @("$LlcOld\TradeW -(Setup & Paper)", 'StartOva -(Setup & Paper)'),
  @("$LlcOld\TradeW.zip", 'StartOva.zip'),
  @($LlcOld, 'StartOva LLC'),
  @($MainOld, 'StartOva Main Branch'),
  @($WtOld, 'StartOva Main Branch.worktrees'),
  @($ReaOld, 'StartOva-REA'),
  @($BackOld, 'StartOva Private Content Backups'),
  @($PrivOld, 'StartOva Private Content')
)
foreach ($r in $renames) {
  $from = $r[0]; $to = Join-Path (Split-Path -Parent $from) $r[1]
  if (-not (Test-Path -LiteralPath $from)) { continue }
  if (Test-Path -LiteralPath $to) { Write-Host "[startova] SKIP: $to already exists, so $from was left alone" -ForegroundColor Yellow; continue }
  Act "rename $from -> $to" {
    try { Rename-Item -LiteralPath $from -NewName $r[1] -ErrorAction Stop }
    catch { throw "could not rename $from (a program still has a file open in it): $($_.Exception.Message)" }
  }
}

# -- 3. git worktrees ---------------------------------------------------------
foreach ($repo in @($MainNew, $LiveNew, $ReaNew)) {
  if (-not (Test-Path -LiteralPath (Join-Path $repo '.git'))) { continue }
  # @() keeps a single result an array; a lone string would be splatted wrongly.
  [string[]]$trees = @(Worktrees $repo)
  Act "repair $($trees.Count) worktree links of $repo" {
    if ($trees.Count) { & git -C $repo worktree repair $trees } else { & git -C $repo worktree repair }
  }
}

# -- 3b. agent definitions -----------------------------------------------------
# The AI service reads agents\startova-ai\definitions.json (private, git-ignored).
$agentsSrc = Join-Path $PrivNew 'agents\startova-ai'
$agentsDir = Join-Path $LiveNew 'agents'
$agentsOld = Join-Path $agentsDir 'tradew-ai'
if ((Test-Path -LiteralPath $agentsSrc) -and (Test-Path -LiteralPath $agentsDir)) {
  if (-not (Test-Path -LiteralPath (Join-Path $agentsDir 'startova-ai'))) {
    Act "copy agent definitions into $agentsDir\startova-ai" { Copy-Item -LiteralPath $agentsSrc -Destination $agentsDir -Recurse -ErrorAction Stop }
  }
  if (Test-Path -LiteralPath $agentsOld) {
    # Moved, not deleted, in case the live copy had edits of its own.
    $keep = Join-Path $BackNew ('live-agents-old-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    Act "move the old agent definitions folder to $keep" {
      New-Item -ItemType Directory -Force -Path $keep -ErrorAction Stop | Out-Null
      Move-Item -LiteralPath $agentsOld -Destination $keep -ErrorAction Stop
    }
  }
}

# -- 4. sentinel-py editable install ------------------------------------------
$py = Join-Path $LiveNew 'services\sentinel-py\.venv\Scripts\python.exe'
if (Test-Path -LiteralPath $py) {
  Act 're-register sentinel-py at its new path' {
    Push-Location (Join-Path $LiveNew 'services\sentinel-py')
    try { & $py -m pip install -e . --no-deps --quiet } finally { Pop-Location }
  }
}

# -- 5. Claude memory ---------------------------------------------------------
function Claude-Key([string]$path) { return ($path -replace '[^A-Za-z0-9]', '-') }
$projects = $ClaudeProjects
if (Test-Path -LiteralPath $projects) {
  $keyMap = [ordered]@{}
  foreach ($k in $PathMap.Keys) { $keyMap[(Claude-Key $k)] = (Claude-Key $PathMap[$k]) }
  Get-ChildItem -LiteralPath $projects -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'memory') } | ForEach-Object {
    $name = $_.Name; $newName = $null
    foreach ($k in $keyMap.Keys) { if ($name.StartsWith($k)) { $newName = $keyMap[$k] + $name.Substring($k.Length); break } }
    if (-not $newName) { return }
    $dest = Join-Path (Join-Path $projects $newName) 'memory'
    if (Test-Path -LiteralPath $dest) { return }
    $src = Join-Path $_.FullName 'memory'
    Act "copy Claude memory $name -> $newName" {
      New-Item -ItemType Directory -Force -Path $dest -ErrorAction Stop | Out-Null
      Copy-Item -Path (Join-Path $src '*') -Destination $dest -Recurse -Force -ErrorAction Stop
      Get-ChildItem -LiteralPath $dest -Filter *.md -Recurse | ForEach-Object {
        $t = [IO.File]::ReadAllText($_.FullName)
        $n = $t
        foreach ($k in $PathMap.Keys) { $n = $n.Replace($k, $PathMap[$k]) }
        if ($n -ne $t) { [IO.File]::WriteAllText($_.FullName, $n, (New-Object Text.UTF8Encoding($false))) }
      }
    }
  }
}

# -- 6. report what still points at an old path ------------------------------
$shell = New-Object -ComObject WScript.Shell
$places = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('StartMenu'), [Environment]::GetFolderPath('Startup'))
$stale = foreach ($pl in $places) {
  if (-not (Test-Path -LiteralPath $pl)) { continue }
  Get-ChildItem -LiteralPath $pl -Filter *.lnk -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
    $l = $shell.CreateShortcut($_.FullName)
    if ("$($l.TargetPath) $($l.Arguments) $($l.WorkingDirectory)" -match 'TradeW') { "shortcut: $($_.FullName) -> $($l.TargetPath)" }
  }
}
$stale += Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object {
  ($_.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments) $($_.WorkingDirectory)" }) -match 'TradeW'
} | ForEach-Object { "scheduled task: $($_.TaskPath)$($_.TaskName)" }
if ($stale) { Say 'Still pointing at an old TradeW path (update these by hand):'; $stale | ForEach-Object { Write-Host "    $_" } }

Say 'Done.'
Say "Live app: $LiveNew   Main checkout: $MainNew   Private docs: $PrivNew"
Say 'Next: open the Claude desktop app and start new sessions from the new folders (sessions opened on the old paths will not find their folder).'
