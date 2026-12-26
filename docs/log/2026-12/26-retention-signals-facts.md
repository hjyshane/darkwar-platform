# Signals and facts age out (0451)

Two tables were written and never read back, and had no end.

- `data_change_notifications` keeps a day. A row tells the open pages to read
  something again; a page opened later reads everything anyway.
- `activity_facts` keeps two weeks from when a row was written. No screen, function
  or job reads it. In a 1% sample of production (2026-12-26) all 4,564 contribution
  facts had their score, unchanged, in `alliance_contribution_snapshots`, and 73% of
  the arena facts pointed at an entry already gone. 82% of the rows were older than
  two weeks. The spec's fact table (FR-ACT-001) is still written; its long history
  is not kept.
- Realtime no longer hears of deletes (`publish = 'insert, update'`). No page
  listens for any, and clearing months of signals would have queued ahead of the
  live updates.

Left alone: `alliance_contribution_snapshots` (its history is read),
`battle_report_ingests` (undecoded bodies nothing else has) and
`command_payload_samples` (ends after 30 days since 0392).

Freed space is reused by the tables; the database file does not shrink by itself.
