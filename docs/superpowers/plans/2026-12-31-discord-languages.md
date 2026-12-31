# Discord messages by language: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every member alert also goes, translated, to one Discord channel per language; English does not change.

**Architecture:** An AFTER INSERT trigger on `notification_outbox` adds one translated row per language channel. The words live in `internal.discord_phrases` and are put together by `internal.discord_translate`. Both senders deliver the copies as ordinary rows.

**Tech Stack:** PostgreSQL 17 (Supabase) + pgTAP, Python (`dw-notify`), React + TanStack Query + Vitest.

**Spec:** `docs/superpowers/specs/2026-12-31-discord-languages-design.md`

## Global Constraints

- Languages: `ko, fr, tr, it, es, de, zh, vi`. A null `language` is the English message.
- Copied events: `rank_period, departures, treasure_spots, member_attacked, shield_alert, gift_key_expired, schedule_reminder, notices, guides`. Never officer or system alerts, `message_test`, `test`, or a row with `alarm_step = 'test'`.
- With no language channel, every row and payload is what it is today.
- A copy carries no ping, `player_id`, `schedule_event_id`, `alarm_step` or `anchor_at`.
- A failure in translation or copying never loses the English row.
- Values are translated by position or by whole value, never by searching text an officer or player wrote.
- Event names stay English in every language, as `lib/i18n/core.ts` says.
- Webhook URLs stay readable by admins only.
- Migration numbers come from `origin/main` at push time (0467 and 0468 when written).

## Review Focus

1. A database error inside one language: the English row and the other languages are still written (Task 2).
2. An alert burst with eight languages: English rows are posted first and none expire behind copies (Task 2).
3. A player name holding `{body}`, ` and 3 more` or markdown: printed as it is, not expanded (Task 1).
4. A long notice: the translated dashboard link survives Discord's 4,096 limit (Task 1).
5. `dw-notify` from before this change: rows with no `ungraded` value still translate (Task 1).

---

### Task 1: The words (migration 0467)

**Files:** create `supabase/migrations/20260728000467_discord_phrases.sql`, `supabase/tests/467_discord_phrases_test.sql`.

**Interfaces, produces:**
- `notification_channels.language`, `notification_outbox.language` (`text`, null, checked), `schedule_categories.message_translations` (`jsonb`, null, checked: an object with language keys and text values)
- `internal.discord_languages() returns text[]`, `internal.discord_language_events() returns text[]`
- `internal.discord_phrases(phrase, language, body)`, primary key `(phrase, language)`, no grants
- `internal.discord_phrase(p_phrase text, p_language text, p_vars jsonb default '{}') returns text`; raises when the phrase is missing
- `internal.alarm_line_key(p_kind, p_anchor, p_minutes, p_send_at, p_starts, p_ends) returns text`: `alarm_starts | alarm_opens | alarm_open_closes | alarm_open | alarm_closes`
- `internal.discord_translate(o notification_outbox, p_language text) returns notification_outbox`: title, body, vars and language replaced
- `schedule_reminder` vars: `line`, `message`, `own` (`yes` or empty), `at`, `in`, `end`, `end_in`, `unlinked`, `also`

- [ ] Write the pgTAP file: every phrase exists in all eight languages with the same placeholders; each of the nine events translated to Korean from its sample; `alarm_line_key` agrees with `alarm_line` in each case; game titles translated and a renamed title kept; the board message used, empty falling back, an entry's own message winning; Review Focus 3, 4 and 5; a member cannot read `internal.discord_phrases`.
- [ ] Run `python scripts/pgtap/run.py 467`. Expected: fails, the migration does not exist.
- [ ] Write the migration.
- [ ] Run it again. Expected: passes.

### Task 2: The copies (migration 0468)

**Files:** create `supabase/migrations/20260728000468_discord_language_channels.sql`, `supabase/tests/468_discord_language_channels_test.sql`; modify `packages/shared-types/src/database.types.ts`.

**Interfaces, consumes:** Task 1. **Produces:**
- `notification_channels` unique `(alliance_id, language)`; view `notification_channel_names(channel, enabled, language)`
- trigger `copy_to_language_channels` after insert on `notification_outbox`; copy key `lang:<language>:<alliance>:<original key, less its channel for notices, guides and treasure_spots>`
- `internal.discord_dress` drops every mention when `o.language` is set
- `internal.next_alerts` posts English first; `internal.deliver_owned_alerts(p_limit int default 40)`
- `public.create_discord_webhook(p_channel text, p_discord_channel text, p_language text default null) returns text`
- `public.preview_discord_message(…, p_language text default null) returns jsonb`
- `public.send_language_channel_test(p_language text) returns text`: `sent | wait | off`, admins only
- `detect_schedule_reminders` and `announce_alarm_move` write the vars of Task 1; `announce_rank_period` and the catalogue gain `ungraded`

- [ ] Write the pgTAP file: no language channel makes no copy; one copy per language for a notice sent to two channels; officer alerts, tests and `alarm_step = 'test'` not copied; another alliance's language channel gets nothing; a disabled one gets nothing; no ping on a copy; Review Focus 1 and 2; both RPCs refused to a member and an officer where admin only; the view shows no URL.
- [ ] Run `python scripts/pgtap/run.py 468`. Expected: fails.
- [ ] Write the migration, then edit the generated types by hand.
- [ ] Run the whole suite, `python scripts/pgtap/run.py`. Expected: clean.

### Task 3: The collector

**Files:** modify `services/collector/src/dw_collector/notify/{compose,worker}.py`; tests `services/collector/tests/test_notify*.py`.

**Interfaces, produces:** `rank_period_message` vars gain `"ungraded"`: the count as text, `""` when nobody is ungraded. `pending()` reads 100 rows a pass instead of 20.

- [ ] Add the failing tests (`vars["ungraded"] == "2"`, and `== ""`), run them, implement, run `uv run pytest`.

### Task 4: The dashboard

**Files:** create `features/admin/DiscordLanguageChannels.tsx`, `features/alarms/BoardTranslations.tsx` and their tests; modify `features/admin/{DiscordChannelsTab,DiscordMessagesTab,DiscordLogTab}.tsx`, `features/admin/{discordDelivery,discordMessages}.ts`, `features/alarms/{AlarmBoardEditor.tsx,alarms.ts,alarmLogic.ts}`, `lib/{channels,discordDirectory}.ts`, the eight catalogues, dev fixtures.

**Interfaces, produces:**
- `Channel.language`, `OutboxRow.language: string | null`; `AlarmBoard.messageTranslations: Partial<Record<Language, string>>`
- `useLanguageChannels(): Language[]`, from `notification_channel_names`
- `cleanTranslations(record) => record | null`: trimmed, empty ones dropped, null when none is left

- [ ] Write the failing tests: language channels leave the ordinary list and every picker; add, switch, test and remove one; the log's Language column sorts and is searched; the preview asks with `p_language`; an empty board box is saved as absent.
- [ ] Implement; add every new string to the eight catalogues.
- [ ] Run `pnpm check`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and look at the three screens in the dev harness.

### Task 5: Close out

- [ ] Log entry `docs/log/2026-12/31-discord-languages.md`; set the spec's status.
- [ ] Full gates, `scripts/check-migration-order.sh`, a fresh code review, then fix what it finds.
