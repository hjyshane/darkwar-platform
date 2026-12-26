# Register the weekly copy of what people typed in to another drive.
#
# ASCII only: Windows PowerShell 5.1 reads a .ps1 without a BOM as ANSI.
#
#   DarkWar-WeeklyBackup   Sunday 06:10
#     backup-tables, restore_backup.py, and only if both went well prune-backups
#
# One PC is enough: the one that has the drive.
#
#   .\scripts\windows\register-weekly-backup.ps1 -TargetDir D:\DW_archive -PgBin C:\pgsql\bin
#
# With -PgBin (PostgreSQL 17 and pgTAP, what pnpm db:test:local uses) every
# backup is also loaded into a throwaway database and compared. Without it the
# zip is only read back.

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$TargetDir,
    [string]$PgBin     = '',
    [int]$Keep         = 8,
    [string]$At        = '06:10',
    [string]$LogDir    = 'C:\DW_data\logs',
    [string]$ScriptDir = 'C:\DW_data',
    [string]$Repo      = 'C:\darkwar-platform'
)

$ErrorActionPreference = 'Stop'

$identity = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Output 'FAIL: run this from an elevated PowerShell (registering tasks needs it).'
    exit 1
}
$collector = Join-Path $Repo 'services\collector'
$launcher = Join-Path $ScriptDir 'run-hidden.vbs'
$needed = @($launcher, $TargetDir, $collector)
if ($PgBin) { $needed += Join-Path $PgBin 'psql.exe' }
foreach ($path in $needed) {
    if (-not (Test-Path $path)) {
        Write-Output ('FAIL: ' + $path + ' is missing.')
        exit 1
    }
}
$uv = (Get-Command uv).Source
$name = 'DarkWar-WeeklyBackup'
$log = Join-Path $LogDir 'weekly-backup.log'
$script = Join-Path $ScriptDir 'run-weekly-backup.cmd'
$to = ' >> "' + $log + '" 2>&1'
# --no-sync for the reason register-tasks.ps1 documents.
$body = @(
    '@echo off'
    'chcp 65001 >nul'
    'set PYTHONIOENCODING=utf-8'
    ('echo [%date% %time%] backup-tables >> "' + $log + '"')
    ('cd /d "' + $collector + '"')
    ('"' + $uv + '" run --no-sync dw-collector backup-tables --target-dir "' + $TargetDir +
        '"' + $to)
    'if errorlevel 1 exit /b 1'
)
if ($PgBin) {
    $body += 'set PGBIN=' + $PgBin
    $body += '"' + $uv + '" run --no-sync python "' + $Repo +
        '\scripts\pgtap\restore_backup.py" "' + $TargetDir + '"' + $to
    $body += 'if errorlevel 1 exit /b 1'
}
# Last: backups that do not restore must not push out the ones that did.
$body += '"' + $uv + '" run --no-sync dw-collector prune-backups --target-dir "' + $TargetDir +
    '" --keep ' + $Keep + $to
$body += 'exit /b %ERRORLEVEL%'
[IO.File]::WriteAllLines($script, $body, [Text.UTF8Encoding]::new($false))

# StartWhenAvailable: a Sunday the PC was off is made up when it is back.
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1) `
    -MultipleInstances IgnoreNew
$action = New-ScheduledTaskAction -Execute 'wscript.exe' `
    -Argument ('//B //Nologo "' + $launcher + '" "' + $script + '"') `
    -WorkingDirectory $collector
Register-ScheduledTask -TaskName $name -Action $action `
    -Trigger (New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At $At) -Settings $settings `
    -Description 'Dark War: weekly copy of what people typed in, to the archive drive' -Force | Out-Null
$next = (Get-ScheduledTask -TaskName $name | Get-ScheduledTaskInfo).NextRunTime
if (-not $next) {
    Write-Output ('FAIL ' + $name + ' : registered with no next run')
    exit 1
}
Write-Output ('OK   ' + $name + ' : next ' + $next + ', log ' + $log)
