# One control program

2026-12-24. Approved in conversation; the owner added the language choice.

## Why

`dw-console` (is collection working, start and stop it) and `dw-control` (what
the automation does) are two programs with two shortcuts, two languages and two
ways to update. The owner wants one.

## What

One window, "콜렉터 제어" / "Collector Control", with two tabs:

- **자동화 / Automation**: everything `dw-control` had.
- **수집 / Collection**: everything `dw-console` had.

Closing it does not stop collection, which stays in the scheduled tasks.

- **Language:** Korean or English, chosen in the window, kept in `control.json`
  beside the journal, applied at once. Log lines already written, and what the
  collector's processes write, stay as they are.
- **One way to start it:** the checkout's own `pythonw -m dw_collector.control`,
  from one desktop shortcut. `dw-console` and `dw-control` both open it. There is
  no exe: the automation starts its runs with `sys.executable -m ...`, which a
  frozen program cannot do, and an exe hides every change until it is rebuilt.
- **The title holds no word of `idle.DEFAULT_PROTECTED_TERMS`** in either
  language. The old console's title did, and held runs back while in front.
- **The collection tab asks adb, Task Scheduler and the journal only while it is
  looked at**, since this window stays open all day.
- **Without a usable `.env`** the collection tab still opens, to say so; only the
  automation tab is replaced by the reason.

## Known consequence

An open window means "the automation may run" (`profiles.ProgramOpen`). Opening
it only to look at collection therefore lets the automation run in the allowed
windows, where "keep running when closed" is off or the PC has no `DarkWar-Auto`.
"Pause everything" stops that. The owner was told.

## Approaches

1. **One window from the two existing ones, run from the checkout** (chosen).
2. A launcher that opens both programs: two windows are not one program.
3. One exe: brings back the rebuild, and needs another way to start the runs.

For the language, Korean text stays in the code as the source and an English
table stands beside it (`control/english*.py`). A test fails for a sentence
without an English one. Widgets are relabelled in place, not rebuilt, so a run in
progress and what is half typed survive the switch.

## Parts

| File | Holds |
|---|---|
| `control/lang.py`, `control/words.py` | the language chosen and `t()`; the widgets that are said again when it changes |
| `control/english.py`, `english_jobs.py` | the English table |
| `control/table.py` | the sortable table |
| `control/automation.py` | the automation tab |
| `console/panel.py` | the collection tab |
| `control/app.py`, `__main__.py` | the window |
