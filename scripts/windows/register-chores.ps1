# Register the tasks that do chores, read trucks and scan maps by looking at the screen.
#
# ASCII only. Windows PowerShell 5.1 reads a .ps1 without a BOM as ANSI, so
# non-ASCII here does not merely display wrong - it can break the parser.
#
#   DarkWar-ChoreAlliance  donate, claim gifts   00:20 and every 4 h
#   DarkWar-ChoreCamp      adventure camp        01:14 and every 8 h
#   DarkWar-ChoreTrucks    Dark Syndicate list   00:14 and every 4 h
#   DarkWar-MapScan        maps of 579 and 580   every hour at :03
#   DarkWar-Auto           whatever is due       every 2 minutes
#                          (help, mail, pets, radar, rallies...: auto.py; on the
#                          kill day also the maps, back to back)
#
# TAKE THE MACROS OFF THE BLUESTACKS SCHEDULE FIRST ("alliance donation and
# collect", "adventure camp collect", "syndicate_truck_scan", "579_580_scan" and
# "579580_scan"). Both hands on one screen is the one thing the looking cannot fix. The times are the macros' own slots, so nothing
# else on the BlueStacks schedule needs to move.
#
#   .\scripts\windows\register-chores.ps1
#
# ANOTHER PC (the main one) needs DarkWar-Auto alone. The control program
# registers it there, and then the runner starts the scans too:
#
#   .\scripts\windows\register-chores.ps1 -Only DarkWar-Auto -WithoutTasks

[CmdletBinding()]
param(
    [string]$LogDir    = 'C:\DW_data\logs',
    [string]$ScriptDir = 'C:\DW_data',
    [string]$Collector = 'C:\darkwar-platform\services\collector',
    # Register this task and leave the others as they are.
    [string]$Only      = '',
    # No other task starts the scans here, so DarkWar-Auto does.
    [switch]$WithoutTasks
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
    @{ Name = 'DarkWar-ChoreAlliance'; Log = 'chore-alliance'; Command = 'chore alliance'; Start = '00:20'; Hours = 4 }
    @{ Name = 'DarkWar-ChoreCamp';     Log = 'chore-camp';     Command = 'chore camp';     Start = '01:14'; Hours = 8 }
    @{ Name = 'DarkWar-ChoreTrucks';   Log = 'chore-trucks';   Command = 'chore trucks';   Start = '00:14'; Hours = 4 }
    @{ Name = 'DarkWar-MapScan';       Log = 'map-scan';       Command = 'map-scan --skip-fresh-minutes 30'; Start = '00:03'; Hours = 1 }
    # Pagoda reads 579 at :45, clear of its own macros (:04, :07, :20, :37). When
    # it is closed, in use or fails, the scan above reads 579 at :03 instead.
    @{ Name = 'DarkWar-MapScanPagoda'; Log = 'map-scan-pagoda'; Command = '--instance pagoda map-scan --servers 579'; Start = '00:45'; Hours = 1 }
    @{ Name = 'DarkWar-ChoreCenters';  Log = 'chore-centers';  Command = 'chore centers';  Start = '02:24'; Hours = 4 }
    # The boards as they stand at the end of the game day (21:00 Eastern in
    # winter). Waits longer for a free screen: the day has no second chance. Even
    # with every wait used up it is done by 20:59, inside the 15-minute limit.
    @{ Name = 'DarkWar-ChoreRankings'; Log = 'chore-rankings'; Command = 'chore rankings --wait-for-idle-seconds 240'; Start = '20:45'; Hours = 24 }
    # Which routines it may run is accounts.py. A run that finds the screen taken
    # or nothing due ends at once, so the short interval costs little.
    @{ Name = 'DarkWar-Auto';          Log = 'auto';           Command = 'auto'; Start = '00:01'; Minutes = 2; Jitter = 20 }
)
if ($Only) {
    $chores = @($chores | Where-Object { $_.Name -eq $Only })
    if (-not $chores) {
        Write-Output ('FAIL: no task is called ' + $Only)
        exit 1
    }
}
foreach ($c in $chores) {
    if ($WithoutTasks -and $c.Name -eq 'DarkWar-Auto') { $c.Command += ' --without-tasks' }
    $every  = if ($c.Minutes) { New-TimeSpan -Minutes $c.Minutes } else { New-TimeSpan -Hours $c.Hours }
    $jitter = if ($c.Jitter) { $c.Jitter } else { 60 }
    $log    = Join-Path $LogDir ($c.Log + '.log')
    $script = Join-Path $ScriptDir ('run-' + $c.Log + '.cmd')
    # --no-sync for the reason register-tasks.ps1 documents: `uv run` re-syncs
    # the environment and the always-on tasks hold .venv\Scripts open.
    $body = @(
        '@echo off'
        'chcp 65001 >nul'
        'set PYTHONIOENCODING=utf-8'
        ('echo [%date% %time%] ' + $c.Command + ' >> "' + $log + '"')
        ('cd /d "' + $Collector + '"')
        ('"' + $uv + '" run --no-sync dw-ui-worker ' + $c.Command + ' --jitter ' + $jitter + ' >> "' + $log + '" 2>&1')
    )
    [IO.File]::WriteAllLines($script, $body, [Text.UTF8Encoding]::new($false))

    # The next slot of the grid, not tomorrow's first one.
    $first = [datetime]::ParseExact($c.Start, 'HH:mm', $null)
    while ($first -lt (Get-Date)) { $first = $first.Add($every) }
    # Repetition assigned as an object: PowerShell 5.1 silently drops
    # -RepetitionInterval when no duration is given (register-tasks.ps1).
    $trigger = New-ScheduledTaskTrigger -Once -At $first
    $trigger.Repetition = (
        New-ScheduledTaskTrigger -Once -At $first `
            -RepetitionInterval $every `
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
            -Settings $settings -Description ('Dark War screen task: ' + $c.Command) `
            -Force -ErrorAction Stop | Out-Null
    } catch {
        Write-Output ('FAIL ' + $c.Name + ' : ' + $_.Exception.Message)
        exit 1
    }
    $repeat = (Get-ScheduledTask -TaskName $c.Name).Triggers[0].Repetition.Interval
    # 24 hours comes back as P1D, so compare durations, not text.
    if (-not $repeat -or [Xml.XmlConvert]::ToTimeSpan($repeat) -ne $every) {
        Write-Output ('FAIL ' + $c.Name + ' : repetition is "' + $repeat + '"')
        exit 1
    }
    Write-Output ('OK   ' + $c.Name + ' : from ' + $first.ToString('yyyy-MM-dd HH:mm') +
        ' every ' + $every.TotalMinutes + ' min, log ' + $log)
}
