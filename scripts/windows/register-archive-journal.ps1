# Register the daily move of old journal history and raw captures to another drive.
#
# ASCII only: Windows PowerShell 5.1 reads a .ps1 without a BOM as ANSI.
#
#   DarkWar-ArchiveJournal   archive-journal, then archive-captures   daily at 05:30
#
# Captures: whole UTC days that ended 24 hours ago or more, files already read
# only, one zip a day. Pass -Captures '' to leave them where they are.
#
# 05:30 is between the 04:14-04:20 chores and the 06:24 one. It never touches
# the screen; the gap only keeps the disk quiet for the screen tasks.
#
#   .\scripts\windows\register-archive-journal.ps1 -ArchiveDir D:\DW_archive

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$ArchiveDir,
    [string]$Journal   = 'C:\DW_data\live.db',
    [string]$Captures  = 'C:\DW_data\live',
    [int]$KeepDays     = 14,
    [string]$At        = '05:30',
    [string]$LogDir    = 'C:\DW_data\logs',
    [string]$ScriptDir = 'C:\DW_data',
    [string]$Collector = 'C:\darkwar-platform\services\collector'
)

$ErrorActionPreference = 'Stop'

$identity = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Output 'FAIL: run this from an elevated PowerShell (registering tasks needs it).'
    exit 1
}
$launcher = Join-Path $ScriptDir 'run-hidden.vbs'
foreach ($path in @($launcher, $ArchiveDir, $Journal, $Captures) | Where-Object { $_ }) {
    if (-not (Test-Path $path)) {
        Write-Output ('FAIL: ' + $path + ' is missing.')
        exit 1
    }
}
$uv = (Get-Command uv).Source
$name = 'DarkWar-ArchiveJournal'
$log = Join-Path $LogDir 'archive-journal.log'
$script = Join-Path $ScriptDir 'run-archive-journal.cmd'
# --no-sync for the reason register-tasks.ps1 documents.
$body = @(
    '@echo off'
    'chcp 65001 >nul'
    'set PYTHONIOENCODING=utf-8'
    ('echo [%date% %time%] archive-journal >> "' + $log + '"')
    ('cd /d "' + $Collector + '"')
    ('"' + $uv + '" run --no-sync dw-collector archive-journal --archive-dir "' + $ArchiveDir +
        '" --db "' + $Journal + '" --keep-days ' + $KeepDays + ' >> "' + $log + '" 2>&1')
    'set RESULT=%ERRORLEVEL%'
)
# The second runs whatever became of the first, and either failure is the task's.
if ($Captures) {
    $body += '"' + $uv + '" run --no-sync dw-collector archive-captures --dir "' + $Captures +
        '" --archive-dir "' + $ArchiveDir + '" --db "' + $Journal + '" >> "' + $log + '" 2>&1'
    $body += 'if errorlevel 1 set RESULT=1'
}
$body += 'exit /b %RESULT%'
[IO.File]::WriteAllLines($script, $body, [Text.UTF8Encoding]::new($false))

# StartWhenAvailable, unlike the chores: a night the PC was off should be made
# up when it is back, and nothing here needs a particular minute.
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Hours 2) `
    -MultipleInstances IgnoreNew
$action = New-ScheduledTaskAction -Execute 'wscript.exe' `
    -Argument ('//B //Nologo "' + $launcher + '" "' + $script + '"') `
    -WorkingDirectory $Collector
Register-ScheduledTask -TaskName $name -Action $action `
    -Trigger (New-ScheduledTaskTrigger -Daily -At $At) -Settings $settings `
    -Description 'Dark War: move old journal history and captures to the archive drive' -Force | Out-Null
$next = (Get-ScheduledTask -TaskName $name | Get-ScheduledTaskInfo).NextRunTime
if (-not $next) {
    Write-Output ('FAIL ' + $name + ' : registered with no next run')
    exit 1
}
Write-Output ('OK   ' + $name + ' : next ' + $next + ', log ' + $log)
