# Register the tasks that do chores and read trucks by looking at the screen.
#
# ASCII only. Windows PowerShell 5.1 reads a .ps1 without a BOM as ANSI, so
# non-ASCII here does not merely display wrong - it can break the parser.
#
#   DarkWar-ChoreAlliance  donate, claim gifts   00:20 and every 4 h
#   DarkWar-ChoreCamp      adventure camp        01:14 and every 8 h
#   DarkWar-ChoreTrucks    Dark Syndicate list   00:14 and every 4 h
#
# TAKE THE THREE MACROS OFF THE BLUESTACKS SCHEDULE FIRST ("alliance donation and
# collect", "adventure camp collect" and "syndicate_truck_scan"). Both hands on one screen is the one
# thing the looking cannot fix. The times are the macros' own slots, so nothing
# else on the BlueStacks schedule needs to move.
#
#   .\scripts\windows\register-chores.ps1

[CmdletBinding()]
param(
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
if (-not (Test-Path $launcher)) {
    Write-Output ('FAIL: ' + $launcher + ' is missing.')
    Write-Output '      run scripts\windows\register-tasks.ps1 first - it writes the launcher.'
    exit 1
}
$uv = (Get-Command uv).Source
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$chores = @(
    @{ Name = 'DarkWar-ChoreAlliance'; Chore = 'alliance'; Start = '00:20'; Hours = 4 }
    @{ Name = 'DarkWar-ChoreCamp';     Chore = 'camp';     Start = '01:14'; Hours = 8 }
    @{ Name = 'DarkWar-ChoreTrucks';   Chore = 'trucks';   Start = '00:14'; Hours = 4 }
)
foreach ($c in $chores) {
    $log    = Join-Path $LogDir ('chore-' + $c.Chore + '.log')
    $script = Join-Path $ScriptDir ('run-Chore-' + $c.Chore + '.cmd')
    # --no-sync for the reason register-tasks.ps1 documents: `uv run` re-syncs
    # the environment and the always-on tasks hold .venv\Scripts open.
    $body = @(
        '@echo off'
        'chcp 65001 >nul'
        'set PYTHONIOENCODING=utf-8'
        ('echo [%date% %time%] chore ' + $c.Chore + ' >> "' + $log + '"')
        ('cd /d "' + $Collector + '"')
        ('"' + $uv + '" run --no-sync dw-ui-worker chore ' + $c.Chore + ' --jitter 60 >> "' + $log + '" 2>&1')
    )
    [IO.File]::WriteAllLines($script, $body, [Text.UTF8Encoding]::new($false))

    # The next slot of the grid, not tomorrow's first one.
    $first = [datetime]::ParseExact($c.Start, 'HH:mm', $null)
    while ($first -lt (Get-Date)) { $first = $first.AddHours($c.Hours) }
    # Repetition assigned as an object: PowerShell 5.1 silently drops
    # -RepetitionInterval when no duration is given (register-tasks.ps1).
    $trigger = New-ScheduledTaskTrigger -Once -At $first
    $trigger.Repetition = (
        New-ScheduledTaskTrigger -Once -At $first `
            -RepetitionInterval (New-TimeSpan -Hours $c.Hours) `
            -RepetitionDuration (New-TimeSpan -Days 3650)
    ).Repetition
    # No StartWhenAvailable: a slot missed while the PC slept must not fire at
    # whatever minute it wakes, which may belong to a macro.
    $settings = New-ScheduledTaskSettingsSet `
        -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -ExecutionTimeLimit (New-TimeSpan -Minutes 15) `
        -MultipleInstances IgnoreNew
    $action = New-ScheduledTaskAction -Execute 'wscript.exe' `
        -Argument ('//B //Nologo "' + $launcher + '" "' + $script + '"') `
        -WorkingDirectory $Collector
    try {
        Register-ScheduledTask -TaskName $c.Name -Action $action -Trigger $trigger `
            -Settings $settings -Description ('Dark War chore: ' + $c.Chore) `
            -Force -ErrorAction Stop | Out-Null
    } catch {
        Write-Output ('FAIL ' + $c.Name + ' : ' + $_.Exception.Message)
        exit 1
    }
    $repeat = (Get-ScheduledTask -TaskName $c.Name).Triggers[0].Repetition.Interval
    if ($repeat -ne ('PT' + $c.Hours + 'H')) {
        Write-Output ('FAIL ' + $c.Name + ' : repetition is "' + $repeat + '"')
        exit 1
    }
    Write-Output ('OK   ' + $c.Name + ' : from ' + $first.ToString('yyyy-MM-dd HH:mm') +
        ' every ' + $c.Hours + 'h, log ' + $log)
}
