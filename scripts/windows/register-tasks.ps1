# Register the three processes continuous collection needs.
#
# ASCII only. Windows PowerShell 5.1 reads a .ps1 without a BOM as ANSI, so
# non-ASCII here does not merely display wrong - it can break the parser.
# A build script was lost to exactly that.
#
# Not a service: BlueStacks and Npcap capture both need a desktop session.
# dumpcap is the packet source rather than dw-capture, which keeps one
# reassembler for the life of the process and goes silently quiet when a
# stream wedges. Reading files gives every file a fresh one.
#
# This file used to live only in C:\DW_data, which is how a fix to it could
# not be reviewed, tested, or recovered. The machine-specific parts are
# parameters now; everything else is the same script.
#
# Find the interface with:  & 'C:\Program Files\Wireshark\dumpcap.exe' -D
#
# On a machine that has been registered before, -Interface is optional: the
# device name is read back out of the run-Capture.cmd this script wrote, so a
# re-registration keeps capture on the adapter it is already bound to.

[CmdletBinding()]
param(
    # The NPF device name, not the friendly name: dumpcap -i takes either, but
    # the friendly name on this machine is Korean and survives neither the
    # .cmd file nor the task XML intact.
    [string]$Interface  = $env:DW_CAPTURE_NPF_DEVICE,
    [string]$CaptureDir = 'C:\DW_data\live',
    [string]$LogDir     = 'C:\DW_data\logs',
    [string]$ScriptDir  = 'C:\DW_data',
    [string]$Collector  = 'C:\darkwar-platform\services\collector',
    [string]$Dumpcap    = 'C:\Program Files\Wireshark\dumpcap.exe',
    # Rows per sync drain. 100 kept up with live capture and is eleven hours
    # of catching up after any outage; the cost of a drain is the round trips,
    # not the rows.
    [int]$SyncBatchSize = 1000,
    # Hours to keep a capture file that has been read; 0 keeps every file.
    # dumpcap's ring only removes files of its own run, so each restart leaves
    # the previous run's behind (53,441 files on 25 December against the 5,760
    # of one day). DELETES RAW CAPTURES, so it is off unless asked for. Below 24
    # counts as 24, and a file never read is always kept. Left out on a
    # re-registration, it keeps what run-Ingest.cmd has now.
    [int]$DropCapturesAfterHours = -1
)

# Rotation, min-age and poll. Worst case is their sum, plus the sync loop:
#
#   15 + 20 + 10 = 45s
#
# MIN-AGE MUST BE LONGER THAN THE ROTATION. dumpcap buffers what it writes, so
# the open file's mtime can stand still for as long as traffic is light: at
# min-age 5 a file still being written looked finished, was read, and was
# marked done without the login that followed. Older than one whole rotation
# means dumpcap has moved on to the next file.
#
# ONE SET OF TIMINGS, NOT TWO. These used to be the "sweep" half of a toggle,
# with 60/20/30 as the everyday default, on the assumption that running fast
# all the time was wasteful. That assumption was never measured and it was
# wrong:
#
#   * the total bytes captured are IDENTICAL - quartering the rotation makes
#     four files where there was one, not four times the data
#   * ingesting one file costs about 0.05s: six real files, a full six
#     minutes of capture, took 1.48s wall including process startup
#   * the per-poll directory scan is 0.35s against 8,948 files, so a 10s
#     poll runs at a 4% duty cycle
#
# Against that, the toggle cost a UAC prompt, a full re-registration of every
# task, and on 22 August it took collection down completely when it failed
# partway. A mode nobody can reach in a hurry is worse than no mode.
#
# What this still cannot fix: dumpcap only hands over a file it has CLOSED,
# so the rotation period is the floor on staleness. Capture is one socket and
# commands are inside the stream, so there is no way to make map traffic
# specifically faster - the floor is shared by everything.
$timings = @{ Rotation = 15; MinAge = 20; Poll = 10; Files = 5760 }
# 5760 files at 15s is a day of history, the same day the old 1440 at 60s
# held. Losing that is how a fast rotation silently costs the previous day's
# capture, which is not a trade anybody asked for.

$ErrorActionPreference = 'Stop'

$identity = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Output 'FAIL: run this from an elevated PowerShell (registering tasks needs it).'
    exit 1
}
# Reuse the interface already in use before asking for one.
#
# This script WRITES run-Capture.cmd, so the device name in it is the one
# capture is bound to right now - which is exactly the one a re-registration
# wants. Requiring the operator to supply it again is how a routine
# re-registration turns into a choice, and choosing wrong out of `dumpcap -D`
# rebinds capture to an adapter that never sees the game: dumpcap keeps running,
# the task reads Running, the log stays quiet, and nothing arrives for hours.
#
# An explicit -Interface still wins. This is the fallback, not the default.
if (-not $Interface) {
    $previous = Join-Path $ScriptDir 'run-Capture.cmd'
    if (Test-Path $previous) {
        $found = Select-String -Path $previous -Pattern '(\\Device\\NPF_\{[0-9A-Fa-f-]+\})' |
            Select-Object -First 1
        if ($found) {
            $Interface = $found.Matches[0].Groups[1].Value
            Write-Output ('interface: reusing ' + $Interface)
            Write-Output ('           from ' + $previous + ' - pass -Interface to change it')
        }
    }
}
if (-not $Interface) {
    Write-Output 'FAIL: no capture interface. Pass -Interface or set DW_CAPTURE_NPF_DEVICE.'
    Write-Output ("      list them with:  & '" + $Dumpcap + "' -D")
    exit 1
}
if (-not (Test-Path $Dumpcap)) {
    Write-Output ('FAIL: dumpcap not found at ' + $Dumpcap)
    exit 1
}

if ($DropCapturesAfterHours -lt 0) {
    $DropCapturesAfterHours = 0
    $previousIngest = Join-Path $ScriptDir 'run-Ingest.cmd'
    if ((Test-Path $previousIngest) -and
        ((Get-Content $previousIngest -Raw) -match '--drop-after-hours (\d+)')) {
        $DropCapturesAfterHours = [int]$Matches[1]
    }
}
$dropArg = ''
if ($DropCapturesAfterHours -gt 0) {
    $dropArg = " --drop-after-hours $DropCapturesAfterHours"
    Write-Output "captures: files already read are deleted after $DropCapturesAfterHours h"
}

$uv = (Get-Command uv).Source

New-Item -ItemType Directory -Force -Path $CaptureDir | Out-Null
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
New-Item -ItemType Directory -Force -Path $ScriptDir | Out-Null

$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit (New-TimeSpan -Seconds 0) `
    -MultipleInstances IgnoreNew

# Repetition attached to the at-logon trigger BEFORE registering.
#
# At-logon alone left collection down for 18.7 hours: all three tasks exited
# with 0xC000013A (a console Ctrl+C), which Task Scheduler does not count as
# a failure, so RestartCount never applied and nothing restarted them.
# MultipleInstances IgnoreNew means a running task ignores the repeat, so
# this only ever revives a dead one.
#
# Assigned as a Repetition object rather than passed as -RepetitionInterval:
# PowerShell 5.1 drops that parameter when no duration is given, and does it
# silently - the task registers looking correct with no repetition on it,
# which happened twice.
#
# And NOT via `schtasks /change`, which prompts for the account password.
# Nothing here needs a stored credential; the task runs as the logged-on user.
$trigger = New-ScheduledTaskTrigger -AtLogOn
$trigger.Repetition = (
    New-ScheduledTaskTrigger -Once -At (Get-Date) `
        -RepetitionInterval (New-TimeSpan -Minutes 5) `
        -RepetitionDuration (New-TimeSpan -Days 3650)
).Repetition

# AND a time trigger carrying the same repetition, because the one above is
# not armed until a logon happens AFTER registration.
#
# A repetition hangs off its trigger's firing. This script is always run from
# inside a logged-on session, so the logon it would need has already passed:
# registered at 18:58 on 17 November, an hour after that day's logon, all four
# tasks had a five-minute repetition that had never started and would not
# until the next reboot. Nothing showed it - the trigger reads PT5M in every
# listing. On 19 November ingest died at 01:45 UTC on a locked journal and sat
# in Ready for sixteen hours with not one restart attempt in its log.
#
# A time trigger is armed the moment it is registered and survives reboots
# (it fires on its schedule, not on an event). The tell that one is missing is
# an empty NextRunTime, which the check below now refuses.
$revive = New-ScheduledTaskTrigger -Once -At (Get-Date) `
    -RepetitionInterval (New-TimeSpan -Minutes 5) `
    -RepetitionDuration (New-TimeSpan -Days 3650)
#
# RestartCount 999 in $settings above does not do this job and never did: Task
# Scheduler counts a task as failed when it cannot START it, not when the
# action exits non-zero, so an ingest that crashes is never "restarted".
#
# Nor does a `goto` loop in run-*.cmd, which was considered and rejected.
# Stop-ScheduledTask ends wscript only, so a looping cmd outlives it as an
# orphan and starts the worker again half a minute later - in the middle of
# a prune or vacuum that needed the writers stopped. It would also swallow the
# exit code the launcher below now returns on purpose. Five minutes is well
# inside dumpcap's 24-hour ring, and a stopped task stays stopped.

# Each task runs through wscript -> cmd, and both parts are load-bearing.
#
# wscript, because PowerShell -WindowStyle Hidden does NOT hide anything when
# Task Scheduler starts it in an interactive session: three empty console
# windows appeared at every logon anyway. WScript.Shell.Run with style 0 has
# no window at all.
#
# cmd's >> rather than PowerShell's *>>, because PowerShell 5.1 writes
# redirections as UTF-16 and the log tail in dw-console reads UTF-8, which
# made every line arrive as mojibake. cmd copies the child's bytes through
# untouched, and PYTHONIOENCODING makes those bytes UTF-8.
#
# A .cmd per task rather than one long nested command line. Task Scheduler,
# wscript and cmd each have their own quoting rules, and threading one string
# through all three is how this kind of thing breaks silently. A file has no
# quoting problem at all.
$launcher = Join-Path $ScriptDir 'run-hidden.vbs'

# The launcher must return the child's exit code.
#
# It used to swallow it: WScript.Shell.Run's return value went unused and
# wscript exited 0, so a task whose worker died on startup reported
# LastTaskResult 0 - indistinguishable from a clean run. DarkWar-Ingest sat
# in that state for hours, restarted every five minutes by the repetition
# trigger and failing within a second each time, while the task history said
# success. The repetition is what actually revives things here; propagating
# the code is what makes the failure legible when it does not.
$vbs = @(
    "' Launch a command with no window at all."
    "'"
    "' PowerShell -WindowStyle Hidden does not do this when Task Scheduler starts"
    "' it in an interactive session: a console window still appears and stays."
    "' WScript.Shell.Run with intWindowStyle 0 genuinely has none."
    "'"
    #   register-tasks.ps1
    'Option Explicit'
    'Dim shell, command, code'
    'If WScript.Arguments.Count < 1 Then WScript.Quit 2'
    'Set shell = CreateObject("WScript.Shell")'
    'command = WScript.Arguments(0)'
    "' 0 = hidden, True = wait for the child so its exit code is ours to"
    "' return. Returning it is the point: Task Scheduler judges the task by"
    "' what wscript exits with, and a swallowed code reads as success."
    'code = shell.Run(command, 0, True)'
    'WScript.Quit code'
)
[IO.File]::WriteAllLines($launcher, $vbs, [Text.UTF8Encoding]::new($false))

function New-HiddenAction {
    param(
        [string]$Name, [string]$Exe, [string]$TaskArgs,
        [string]$Dir, [string]$Log, [hashtable]$Env = @{}
    )
    $script = Join-Path $ScriptDir "run-$Name.cmd"
    # chcp 65001 as well as PYTHONIOENCODING: dumpcap is not Python, and it
    # writes the interface's friendly name - which is Korean on this machine -
    # in the console codepage. Without this the capture tab showed mojibake on
    # every startup line even after the UTF-16 redirection was fixed.
    $body = @(
        '@echo off'
        'chcp 65001 >nul'
        'set PYTHONIOENCODING=utf-8'
    )
    foreach ($key in $Env.Keys) { $body += ("set $key=" + $Env[$key]) }
    $body += "cd /d `"$Dir`""
    $body += "`"$Exe`" $TaskArgs >> `"$Log`" 2>&1"
    # ASCII, no BOM: cmd chokes on a UTF-8 BOM at the top of a batch file.
    [IO.File]::WriteAllLines($script, $body, [Text.UTF8Encoding]::new($false))
    New-ScheduledTaskAction -Execute 'wscript.exe' `
        -Argument "//B //Nologo `"$launcher`" `"$script`"" `
        -WorkingDirectory $Dir
}

# --no-sync on every uv invocation.
#
# This is the fix for the outage that produced a 288,471-row backlog. `uv run`
# re-syncs the project environment before it runs anything, and syncing
# rewrites the console scripts in .venv\Scripts. dw-sync is a long-running
# task holding dw-sync.exe open, so every ingest start hit
#
#   error: failed to remove file `...\.venv\...\Scripts\dw-sync.exe`:
#   The process cannot access the file because it is being used by another
#   process. (os error 32)
#
# and exited before doing any work. Two tasks sharing one project directory
# make this permanent, not intermittent: ingest can never start while sync is
# alive. --no-sync takes the environment as it finds it, which is what a
# supervised process should do anyway - installing dependencies is not a
# thing a scheduled task should be doing behind the operator's back.
#
# The environment is instead synced once below, while everything is stopped.
$uvRun = 'run --no-sync'

$tasks = @(
    @{
        Name = 'DarkWar-Capture'
        # 1-minute files, 1440 of them: still a day of history, and a wedged
        # decoder still costs one file rather than the rest of the run.
        #
        # Was 5 minutes. A file is only ingested after dumpcap closes it, so
        # the rotation period is the floor on how stale the dashboard can be -
        # it was 5m30s end to end. That floor also has to be shorter than the
        # UI worker's `expect` timeout, which waits for a command to reach the
        # journal before sending the next tap; at 5 minutes a 94-member sweep
        # could not verify a single step.
        Exe  = $Dumpcap
        # Double quotes: these end up in a .cmd file, and cmd treats a single
        # quote as an ordinary character. With single quotes dumpcap saw
        # "8680'" as a separate argument and refused to start.
        #
        # Every game port, not 580's alone. Each server listens on 8100 + its
        # id (580 → 8680, 579 → 8679), and this machine runs several
        # BlueStacks instances on several servers; with `tcp port 8680` only
        # the 580 account was ever captured and the others' files ingested 0
        # without a word (2026-11-24). The range is `ALL_GAME_PORTS`
        # in protocol/pcapng.py (servers 500–799); change both together.
        Args = "-i `"$Interface`" -f `"tcp portrange 8600-8899`" -w `"$CaptureDir\cap.pcapng`" -b duration:$($timings.Rotation) -b files:$($timings.Files) -B 64"
        Dir  = $CaptureDir
        Log  = "$LogDir\capture.log"
        # Match the WHOLE chain: wscript -> cmd -> uv -> python. The first
        # attempt matched only the uv wrapper ("run dw-sync"), because that is
        # the argument list written here - but the process that actually holds
        # the log open is the python underneath, whose command line reads
        # "...\Scripts\dw-sync.exe" with no "run" in it. Killing the wrapper
        # and leaving the worker is worse than not killing at all: the log
        # stays locked, every new task fails its `>>` redirect, and all three
        # go straight back to Ready.
        Match = @("$CaptureDir\cap.pcapng", 'run-Capture.cmd')
    },
    @{
        Name = 'DarkWar-Ingest'
        Exe  = $uv
        # Poll and min-age both cut to match the 60s ring. min-age is what
        # keeps the file dumpcap is still writing out of the reader, so it
        # stays above the rotation; see $timings.
        #
        # --follow-login-server: dumpcap takes every BlueStacks instance on
        # the adapter, so one file carries several accounts. Each TCP
        # connection is labelled with the server ITS OWN `init` named, so a
        # sub-account on another server is filed under that server rather
        # than under the default. A connection that logged in before the
        # last ingest restart keeps the default until the client reconnects.
        Args = "$uvRun dw-collector ingest-dir --dir `"$CaptureDir`" --min-age-seconds $($timings.MinAge) --interval-seconds $($timings.Poll) --follow-login-server$dropArg"
        Dir  = $Collector
        Log  = "$LogDir\ingest.log"
        Match = @('ingest-dir', 'run-Ingest.cmd')
    },
    @{
        Name = 'DarkWar-Sync'
        Exe  = $uv
        Args = "$uvRun dw-sync"
        Dir  = $Collector
        Log  = "$LogDir\sync.log"
        Env  = @{ DW_SYNC_BATCH_SIZE = $SyncBatchSize }
        Match = @('dw-sync', 'run-Sync.cmd')
    },
    @{
        # Missing until now, and that is the whole reason nothing a board
        # published ever reached Discord. BOTH halves live in this process -
        # working out what to announce AND posting it - so with no task the
        # outbox was neither filled nor drained. The settings screen's "Send
        # test" button only enqueues a row, which is what made the gap look
        # like a webhook or routing problem rather than a missing process.
        Name = 'DarkWar-Notify'
        Exe  = $uv
        # Its own task rather than folded into dw-sync: an outward-facing POST
        # to a third party must not be able to stall the path data takes to the
        # cloud behind it. It sleeps five minutes between passes, so this is a
        # long-running task like sync, not a periodic one.
        Args = "$uvRun dw-notify"
        # The repo root .env is found by walking up from here, the same way
        # every other entrypoint finds it.
        Dir  = $Collector
        Log  = "$LogDir\notify.log"
        Match = @('dw-notify', 'run-Notify.cmd')
    }
)

$failed = @()

# Stop and unregister everything BEFORE touching the logs.
#
# A running task holds its log open through cmd's `>>`, so rotating first
# fails with a sharing violation on whichever task happens to be alive - which
# it did, on sync.log.
#
# Cmdlets, not `schtasks ... 2>&1`. Same trap as the uv sync below: with
# $ErrorActionPreference 'Stop', redirecting a native command's stderr makes
# every stderr line a terminating error. `schtasks /end` writes "ERROR: The
# system cannot find the file specified." when the task is not registered -
# which is the normal first-run case, and which killed this script partway
# through a re-registration, leaving all three tasks unregistered and
# collection down until it was run again.
# STOP HERE, UNREGISTER LATER. Stopping is recoverable - the five-minute
# repetition starts a stopped task again by itself - and it is all that the
# uv sync below actually needs, since what breaks that is a running process
# holding its .exe open. Unregistering is NOT recoverable: nothing restarts a
# task that no longer exists.
#
# This script used to unregister here, and twice that has taken collection
# down. Once when uv's stderr aborted the run (see the note above the sync),
# and again on 22 August when a sweep-mode toggle failed after this point and
# left all four tasks gone - capture included - with the console still
# reporting the mode it read from a wrapper file that was never rewritten.
#
# So the destructive step now sits immediately before the registration that
# undoes it, and everything that can fail happens first.
foreach ($task in $tasks) {
    Stop-ScheduledTask -TaskName $task.Name -ErrorAction SilentlyContinue
}

# Then kill what /end left behind.
#
# /end terminates the task's own process - wscript - and nothing below it.
# The cmd, uv and python underneath are orphaned and keep running. One
# dw-sync survived this way for 17 minutes while its task read "Ready",
# still writing to Supabase and still holding sync.log open.
#
# That is the same class of failure as the 18.7-hour outage: the task state
# said one thing and the machine was doing another. Match on the command line
# rather than the image name, because uv.exe and python.exe are also this
# session's tooling and a broad kill would take those with it.
$candidates = Get-CimInstance Win32_Process `
    -Filter "Name='uv.exe' or Name='python.exe' or Name='dumpcap.exe' or Name='cmd.exe' or Name='wscript.exe'"
foreach ($task in $tasks) {
    foreach ($pattern in $task.Match) {
        $candidates |
            Where-Object { $_.CommandLine -and $_.CommandLine -like ('*' + $pattern + '*') } |
            ForEach-Object {
                Write-Output ("kill  " + $task.Name + " : orphan pid " + $_.ProcessId + " (" + $_.Name + ")")
                Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
            }
    }
}
Start-Sleep -Seconds 2  # let the handles on the log files actually close

# Prove the kill worked before going any further.
#
# A surviving worker keeps its log open, and cmd's `>>` cannot open a locked
# file - so the task starts, fails the redirect, and exits 0 within a second.
# Task Scheduler then shows "Ready" and LastTaskResult 0, which reads exactly
# like a task that has never been asked to run. Registering on top of that
# produces three tasks that look fine and collect nothing.
foreach ($task in $tasks) {
    if (-not (Test-Path $task.Log)) { continue }
    try {
        $handle = [IO.File]::Open($task.Log, 'Open', 'ReadWrite', 'None')
        $handle.Close()
    } catch {
        Write-Output ("FAIL " + $task.Name + " : " + $task.Log + " still locked - a worker survived the kill")
        Write-Output '      find it with:'
        Write-Output ("      Get-CimInstance Win32_Process | ? { `$_.CommandLine -like '*" + $task.Match[0] + "*' }")
        $failed += $task.Name
    }
}
if ($failed.Count -gt 0) {
    Write-Output ''
    Write-Output 'Not registering: the logs are not free, so the tasks would exit immediately.'
    exit 1
}

# Sync the environment once, here, with every worker stopped.
#
# This is the counterpart to --no-sync: the tasks no longer install anything,
# so something has to, and this is the one moment in the lifecycle when
# nothing holds a handle on .venv\Scripts. Run this script again after
# changing dependencies.
Write-Output ''
Write-Output ('sync  ' + $Collector)
#
# NOT `& $uv sync 2>&1`. Redirecting a native command's stderr inside
# PowerShell 5.1 wraps each line in an ErrorRecord, and $ErrorActionPreference
# 'Stop' turns that into a terminating NativeCommandError - uv writes its
# progress to stderr, so a perfectly successful sync aborted this script
# after it had already unregistered and killed all three tasks. Collection was
# down until it was run again. Let the child write straight to the console and
# judge it by $LASTEXITCODE, which is the only thing that means failure.
Push-Location $Collector
try {
    & $uv sync
    if ($LASTEXITCODE -ne 0) {
        Write-Output 'FAIL: uv sync failed - the tasks would start against an incomplete venv.'
        exit 1
    }
} finally {
    Pop-Location
}

# Roll the logs aside. Re-registering means the previous arguments were wrong,
# so what is in the file is a record of a run that no longer applies - and the
# console tails these files, which would otherwise open showing the failure
# that was just fixed. Renamed, not deleted: the evidence is still there.
#
# Best-effort: a stale handle is not a reason to abandon the registration,
# which is the part that actually matters.
foreach ($task in $tasks) {
    if (Test-Path $task.Log) {
        try {
            Move-Item $task.Log ($task.Log + '.prev') -Force -ErrorAction Stop
        } catch {
            Write-Output ("WARN " + $task.Name + " : could not rotate " + $task.Log + " (still open)")
        }
    }
}

foreach ($task in $tasks) {
    $name = $task.Name
    $taskEnv = if ($task.ContainsKey('Env')) { $task.Env } else { @{} }
    $action = New-HiddenAction -Name ($name -replace 'DarkWar-', '') -Exe $task.Exe `
        -TaskArgs $task.Args -Dir $task.Dir -Log $task.Log -Env $taskEnv
    try {
        # The only destructive moment, and it is one statement away from the
        # registration that replaces it. Everything that can fail - the
        # interface, the venv sync, writing this wrapper - is already done.
        Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
        Register-ScheduledTask -TaskName $name -Action $action -Trigger @($trigger, $revive) `
            -Settings $settings -Description 'Dark War continuous collection' -ErrorAction Stop | Out-Null
    } catch {
        Write-Output ("FAIL " + $name + " : " + $_.Exception.Message)
        Write-Output ("      " + $name + " IS NOT REGISTERED - that part of collection is down.")
        $failed += $name
    }
}

# Verify rather than announce. Earlier versions printed success after doing
# nothing - once on an access-denied, once on a silently dropped trigger.
Write-Output ''
Write-Output '--- check ---'
foreach ($task in $tasks) {
    $name = $task.Name
    $registered = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    if (-not $registered) {
        Write-Output ("FAIL " + $name + " : not registered")
        $failed += $name
        continue
    }
    $repeat = $registered.Triggers | ForEach-Object { $_.Repetition.Interval } | Where-Object { $_ } |
        Select-Object -First 1
    # What actually revives a dead task: a run already on the calendar. A
    # repetition on the logon trigger alone leaves this empty until the next
    # logon, and the listing above cannot tell the difference.
    $next   = (Get-ScheduledTaskInfo -TaskName $name).NextRunTime
    $hidden = $registered.Actions[0].Execute -match 'wscript'
    $script = Join-Path $ScriptDir ('run-' + ($name -replace 'DarkWar-', '') + '.cmd')
    $text   = if (Test-Path $script) { Get-Content $script -Raw } else { '' }
    $logged = $text -match [regex]::Escape($task.Log)
    # A uv task without --no-sync cannot start while another uv task is
    # running. Checked here because the symptom is a task that looks
    # registered, looks scheduled, and reports success while doing nothing.
    $noSync = ($task.Exe -ne $uv) -or ($text -match '--no-sync')
    if (-not $repeat) {
        Write-Output ("FAIL " + $name + " : no repetition trigger - a dead task will stay dead")
        $failed += $name
    } elseif (-not $next) {
        Write-Output ("FAIL " + $name + " : no next run time - the repetition is not armed, a dead task stays dead until the next logon")
        $failed += $name
    } elseif (-not $hidden) {
        Write-Output ("FAIL " + $name + " : window not hidden")
        $failed += $name
    } elseif (-not $logged) {
        Write-Output ("FAIL " + $name + " : not writing to " + $task.Log)
        $failed += $name
    } elseif (-not $noSync) {
        Write-Output ("FAIL " + $name + " : uv without --no-sync - it will fight the other task for .venv")
        $failed += $name
    } else {
        Write-Output ("OK   " + $name + " : logon + repeat " + $repeat + " (next " + $next + "), hidden, log -> " + $task.Log)
    }
}

if ($failed.Count -gt 0) {
    Write-Output ''
    Write-Output ("failed: " + ($failed -join ', '))
    exit 1
}

# Start them, then check they are still up.
#
# Starting is not the same as running. The failure this script exists to
# prevent looked exactly like a successful start: the task went Running for
# under a second, the worker died, and the state fell back to Ready with
# LastTaskResult 0. Ten seconds is long enough for that to have happened.
Write-Output ''
foreach ($task in $tasks) { Start-ScheduledTask -TaskName $task.Name }
Start-Sleep -Seconds 10

Write-Output '--- running ---'
foreach ($task in $tasks) {
    $state = (Get-ScheduledTask -TaskName $task.Name).State
    $code  = (Get-ScheduledTaskInfo -TaskName $task.Name).LastTaskResult
    if ($state -ne 'Running') {
        Write-Output ("FAIL " + $task.Name + " : " + $state + " after 10s, last result 0x" + ('{0:X}' -f $code))
        Write-Output ("      why:  Get-Content '" + $task.Log + "' -Tail 20")
        $failed += $task.Name
    } else {
        Write-Output ("OK   " + $task.Name + " : Running")
    }
}

Write-Output ''
if ($failed.Count -gt 0) {
    Write-Output ("failed: " + ($failed -join ', '))
    exit 1
}
# Counted, not spelled out. This said "All three" for one task longer than it
# was true - dw-notify made it four, and a summary line that disagrees with the
# check above it is worse than no summary line.
Write-Output ('All ' + $tasks.Count + ' registered and running.')

# The latency the timings buy, printed because it is otherwise invisible:
# the tasks look identical in the scheduler and the difference lives inside
# their arguments.
$worst = $timings.Rotation + $timings.MinAge + $timings.Poll
Write-Output ''
Write-Output ("Worst case to the dashboard: " + $worst + "s, plus the sync loop.")
