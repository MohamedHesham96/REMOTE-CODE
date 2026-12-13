# RemoteCode background runner for Windows.
# service.bat is the entry point. This file owns the parts cmd cannot do
# cleanly: a hidden Startup shortcut, a supervising loop that restarts a
# crashed server, and process lookup for start/stop/status.
#
# Everything runs in the signed-in user's session on purpose. OpenCode keeps
# its auth and session data under the user profile, so a LocalSystem service
# would run against the wrong home directory and would need an administrator.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("install", "uninstall", "start", "stop", "restart", "status", "logs", "supervise")]
  [string]$Action
)

$ErrorActionPreference = "Stop"

$scriptPath = $PSCommandPath
$root = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $root "dist-server\server\index.js"
$dataDirectory = Join-Path $root "data"
$supervisorPidFile = Join-Path $dataDirectory "supervisor.pid"
$startupDirectory = [Environment]::GetFolderPath("Startup")
$startupShortcut = Join-Path $startupDirectory "RemoteCode.lnk"
$windowsPowerShell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
$supervisorArguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$scriptPath`" -Action supervise"

# The Startup shortcut launches this same script with -Action supervise, so
# both the supervisor and the node child are found by their command line.
# Matching the absolute script/entry path keeps other PowerShell windows and
# other node projects on the machine out of the query.
function Get-SupervisorProcesses {
  @(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
      $_.CommandLine -and
      $_.CommandLine.IndexOf($scriptPath, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -and
      $_.CommandLine.IndexOf("supervise", [System.StringComparison]::OrdinalIgnoreCase) -ge 0
    })
}

function Get-ServerProcesses {
  @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
      $_.CommandLine -and
      $_.CommandLine.IndexOf($entry, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
    })
}

# Kill the supervisor before the server: if the server dies first the
# supervisor would treat it as a crash and start it again. /T takes the node
# child down with it, and the second pass catches an orphan left by an earlier
# supervisor that was killed from outside this script.
function Stop-RemoteCode {
  foreach ($process in (Get-SupervisorProcesses)) {
    & taskkill.exe /PID $process.ProcessId /T /F 2>$null | Out-Null
  }
  Start-Sleep -Milliseconds 400
  foreach ($process in (Get-ServerProcesses)) {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
  }
  Remove-Item -LiteralPath $supervisorPidFile -Force -ErrorAction SilentlyContinue
}

function Start-RemoteCode {
  if (-not (Test-Path -LiteralPath $entry)) {
    throw "Build output is missing: $entry. Run service.bat install to build it."
  }
  if ((Get-SupervisorProcesses).Count -gt 0) {
    return
  }
  # A supervisor killed outside this script can leave node behind; clear that
  # orphan first or the new instance would fail with EADDRINUSE.
  foreach ($process in (Get-ServerProcesses)) {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
  }
  Start-Process -FilePath $windowsPowerShell -ArgumentList $supervisorArguments -WorkingDirectory $root -WindowStyle Hidden | Out-Null
}

# The Startup folder is the no-admin equivalent of a logon task: Explorer
# launches it after the profile is ready, which is exactly when OpenCode can
# read its auth and sessions. WindowStyle 7 plus -WindowStyle Hidden keeps the
# console off screen.
function Install-StartupShortcut {
  if (-not (Test-Path -LiteralPath $startupDirectory)) {
    New-Item -ItemType Directory -Force -Path $startupDirectory | Out-Null
  }
  $shell = New-Object -ComObject WScript.Shell
  try {
    $shortcut = $shell.CreateShortcut($startupShortcut)
    $shortcut.TargetPath = $windowsPowerShell
    $shortcut.Arguments = $supervisorArguments
    $shortcut.WorkingDirectory = $root
    $shortcut.WindowStyle = 7
    $shortcut.Description = "RemoteCode background server"
    $shortcut.Save()
  } finally {
    [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
  }
}

function Show-Status {
  $installed = Test-Path -LiteralPath $startupShortcut
  $supervisors = @(Get-SupervisorProcesses)
  $servers = @(Get-ServerProcesses)

  if ($installed) {
    Write-Output "Autostart    installed (Startup folder)"
  } else {
    Write-Output "Autostart    not installed"
  }

  if ($supervisors.Count -gt 0) {
    $ids = ($supervisors | ForEach-Object { $_.ProcessId }) -join ", "
    Write-Output "Supervisor   running (PID $ids)"
  } else {
    Write-Output "Supervisor   stopped"
  }

  if ($servers.Count -gt 0) {
    $ids = ($servers | ForEach-Object { $_.ProcessId }) -join ", "
    Write-Output "Server       running (PID $ids)"
  } else {
    Write-Output "Server       stopped"
  }

  $latest = Get-ChildItem -LiteralPath $dataDirectory -Filter "service-*.log" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if ($latest) {
    Write-Output "Latest log   $($latest.FullName)"
  }
}

function Show-Logs {
  $main = Get-ChildItem -LiteralPath $dataDirectory -Filter "service-*.log" -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -notlike "*.error.log" } |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  $errors = Get-ChildItem -LiteralPath $dataDirectory -Filter "service-*.error.log" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

  if (-not $main -and -not $errors) {
    Write-Output "No service logs yet."
    return
  }

  foreach ($file in @($main, $errors)) {
    if (-not $file) {
      continue
    }
    Write-Output ""
    Write-Output "--- $($file.Name) (last 120 lines) ---"
    Get-Content -LiteralPath $file.FullName -Tail 120 -Encoding UTF8
  }
}

# One supervisor process for the whole session. It restarts node whenever the
# server exits, with exponential backoff so a broken .env cannot turn into a
# tight spawn loop. Stop-RemoteCode kills this process first, which is how a
# requested stop differs from a crash.
function Invoke-Supervisor {
  Set-Location -LiteralPath $root
  New-Item -ItemType Directory -Force -Path $dataDirectory | Out-Null
  Set-Content -LiteralPath $supervisorPidFile -Value $PID -Encoding Ascii

  $node = $null
  try {
    $node = (Get-Command node.exe -ErrorAction Stop).Source
  } catch {
    Add-Content -LiteralPath (Join-Path $dataDirectory "service-bootstrap.error.log") -Value "Node.js was not found in PATH. RemoteCode cannot start."
    exit 1
  }

  $restartDelay = 5
  try {
    while ($true) {
      if (-not (Test-Path -LiteralPath $entry)) {
        Add-Content -LiteralPath (Join-Path $dataDirectory "service-bootstrap.error.log") -Value "Build output is missing: $entry"
        exit 1
      }

      # A timestamped pair per run preserves the evidence of a crash instead
      # of truncating it when the supervisor starts the server again.
      $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
      $logPath = Join-Path $dataDirectory "service-$stamp.log"
      $errorPath = Join-Path $dataDirectory "service-$stamp.error.log"

      # Keep the folder bounded; ten runs is plenty for troubleshooting.
      Get-ChildItem -LiteralPath $dataDirectory -Filter "service-*.log" -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -Skip 20 |
        Remove-Item -Force -ErrorAction SilentlyContinue

      $process = Start-Process -FilePath $node -ArgumentList "`"$entry`"" -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput $logPath -RedirectStandardError $errorPath
      $startedAt = Get-Date
      $process.WaitForExit()
      $lifetime = ((Get-Date) - $startedAt).TotalSeconds

      # Back off when the server dies immediately (bad .env, port taken), and
      # reset once a run proves healthy enough to stay up for a minute.
      if ($lifetime -ge 60) {
        $restartDelay = 5
      } else {
        $restartDelay = [Math]::Min($restartDelay * 2, 60)
      }
      Start-Sleep -Seconds $restartDelay
    }
  } finally {
    Remove-Item -LiteralPath $supervisorPidFile -Force -ErrorAction SilentlyContinue
  }
}

switch ($Action) {
  "install" {
    Install-StartupShortcut
    Stop-RemoteCode
    Start-RemoteCode
  }
  "uninstall" {
    Stop-RemoteCode
    if (Test-Path -LiteralPath $startupShortcut) {
      Remove-Item -LiteralPath $startupShortcut -Force
    }
  }
  "start" {
    Start-RemoteCode
  }
  "stop" {
    Stop-RemoteCode
  }
  "restart" {
    Stop-RemoteCode
    Start-RemoteCode
  }
  "status" {
    Show-Status
  }
  "logs" {
    Show-Logs
  }
  "supervise" {
    Invoke-Supervisor
  }
}
