# Discord messages by language: design

2026-12-31. Status: **approved by the owner.**

The owner's decisions (2026-12-31):

- English goes out exactly as it does now.
- Each language gets one Discord channel, and every alert goes to it. There is
  no channel to pick per message.
- Only the built-in wording is translated, with no translation API. What
  officers write goes out as written, with one exception:
- Each alarm board gets an optional message per language. Empty sends the
  original.

Everything else below is a proposal, marked **(call)** where another choice
was possible.

## 1. What goes to a language channel

| Messages | In the language channel |
|---|---|
| Rank period, departures, treasure spots, under attack, shield alerts, gift key expired | Translated |
| Calendar reminders | Translated: the fixed line ("Starts …", "Closes …", "moved") and the titles of the game's own entries. The board's message in that language when one is saved, else the original. A title or a one-entry message an officer typed: as written |
| Notices, guides | The officer's title and text as written; the fixed lines around them ("Read it on the dashboard") translated |
| Officer alerts (claims, sign-ups, expired-key list) and collector/database alerts | Not sent there; English channel only **(call)** |

- The last row is left out because a language channel is for members, and those
  alerts name people waiting for access or report on our own machines.
- Languages: the site's other eight (ko, fr, tr, it, es, de, zh, vi). A language
  with no channel sends nothing. With none set, everything is as it is today.
- A message switched off in English is off in every language.
- **One copy per message per language**, even when a notice or guide goes to
  several English channels, and whichever channel a calendar board uses. These
  posts are already readable by members on the dashboard.
- **Custom wording** saved for a message on the Messages tab is officers' text: it is used as
  written in every language, with its placeholders filled with the translated
  values. **(call)**
- **Tags** (member, team, role, @everyone) go out only with the English message,
  so nobody is pinged once per language. **(call)** Consequence: a member who
  cannot see the English channel is not pinged.

## 2. Screen

Settings › Operations › Discord › Channels (admins, as today) gets a section:

```
Language channels
Every member alert also goes to these, in that language.

  한국어      #알림            On   Send test   Remove
  Français    #alertes         On   Send test   Remove
  [ Language v ]  [ Discord channel v ]  [ Add ]
```

- Adding one picks a Discord channel by name and the bot makes the webhook, or
  a webhook URL is pasted, as for any channel today.
- Language channels are not offered as a target in the per-message channel
  picker, or on notices, guides and calendar boards: the message would post
  there twice.
- Alarms › a board's settings: under today's message box, one box for each
  language that has a channel. Whoever may edit the board may fill them in.

  ```
  Message (when an entry has none of its own)
  [ Vote for the time that suits you!            ]
  In other languages (empty sends the message above)
  한국어     [ 원하는 시간에 투표하세요!              ]
  Français   [                                      ]
  ```

- Messages tab: the preview gets a language switch (English and the languages
  that have a channel).
- Log tab: a Language column, sortable and covered by the filter.
- New screen text goes through `t()` into all eight catalogues.

## 3. Approaches

1. **The database makes the copies (chosen, call).** When a message enters
   `notification_outbox`, a trigger adds one translated row per language
   channel. One place for both senders (dw-notify and the database cron), and
   each copy has its own delivery, retry and log line. Cost: translations live
   in SQL.
2. **Each sender writes every language.** The words would live twice, in Python
   and in SQL, and both collector PCs would need an update for every wording
   change.
3. **Translate while posting.** One row would post to several channels, but a
   row has one delivered/failed state, so one failed channel would hide or
   repeat the others.

## 4. How it works

- **Which channel.** `notification_channels` gains a nullable `language`, unique
  per alliance. That is the whole setting; the routing blob does not change.
  The view `notification_channel_names` shows the language (never the URL), so
  the pickers can leave those channels out and officers, who cannot read the
  channel table, still get the right boxes on an alarm board.
- **Outbox.** New nullable column `language`; null is the English message. A
  copy's key is made from the language, the alliance and the original's key
  without its channel, so the unique key stops a second copy when one post goes
  to several English channels.
- **Trigger**, after insert, for the nine events in section 1. It skips copies,
  message tests and a member's own shield test, and uses only enabled channels
  of the alliance that owns the original's channel. A copy takes the values,
  the picture and the expiry. It leaves out the pings, `player_id`,
  `schedule_event_id` and `alarm_step`: detectors look up earlier alerts by
  those, and a copy must not count as one.
- **Wording.** `internal.discord_phrases` (event, phrase, language, text) and
  one function that builds title, body and values from the row's `vars`.
  Counts are written as `×2` rather than in plural forms. Game terms follow the
  site's catalogues; event names stay English, as on the site.
- **Calendar reminders** carry no `vars` today. Their detector and the "moved"
  notice add the parts of the fixed line, the message, and whether that message
  is the board's or the entry's own, so a copy can be written in another
  language. The English text does not change.
- **Board messages.** `schedule_categories` gains `message_translations`, a
  map of language to text, null by default, with the length limit of
  `message_template` on the screen and only the eight languages as keys. An
  entry's own message wins over the board's in every language, as it does now.
  `{start}`, `{in}` and `{end}` work in each.
- **The game's titles** are the fixed ones the database writes (Black Gold time
  selection; Black Gold, team A; City attack: Lv 5 (120, 340)). A title that
  matches one of those forms from start to end is translated, with its team,
  level and coordinates kept. Anything else is left alone, so a renamed entry
  keeps its name.
- **Values containing English**, such as "Nobody changed rank.", "unlit
  lantern" and "… and 3 more", are translated by their fixed position in the
  sender's own format, never by searching the text, so a player's name is never
  altered.
- **Rank period** has two English layouts today (automatic report and Send
  button). Its translations use one layout: period, scoring version, tiers,
  ungraded count, rank changes. Both senders add an `ungraded` value; the
  sentences saying why someone is ungraded stay in the English report.
- **Failure.** A translation error must never lose the English alert. The
  trigger catches it per language and sends that copy in English instead.
- **Rendering.** `discord_dress` drops all mentions for a row with a language.
  `preview_discord_message` takes a language, English by default. Send test on a
  language channel posts a sample in that language.

## 5. Tests

- pgTAP: no language channel gives the same rows as today; one copy per
  language; one copy for a notice in two channels; no second copy on a repeated
  insert; off, disabled channel, another alliance's channel, test rows; no
  mentions in a copy; a board message in the copy's language, empty falling back
  to the original, an entry's own message winning; a renamed entry's title kept;
  a broken translation still sends the English row and an
  English copy; reminder and shield repeat checks ignore copies.
- pgTAP: every phrase exists in all eight languages with the same placeholders.
- pgTAP: a player named like a fixed phrase keeps their name; an officer's text
  comes through unchanged.
- pgTAP negative tests: members cannot read `discord_phrases` or set a channel's
  language, and cannot preview without `discord.messages`.
- pytest: `ungraded` is in the rank period's values.
- Vitest: the board's language boxes; adding and removing a language channel, the pickers leaving them out,
  the log column.

## 6. Going live

1. Merge, then `supabase db push`. The migration number is taken from
   `origin/main` at push time.
2. Restart `dw-notify` on both Windows PCs. Until then it still delivers the
   copies; only the ungraded count is missing.
3. Make one Discord channel per language and add it on the Channels tab.
4. Send a test to each and check it in Discord.
5. Fill in the board messages. Claude can draft them from the current ones.

Translations are written by Claude. Someone who reads each language should look
at the tests before that channel is announced.

## Not included

Translating notices, guides or one-entry messages; choosing a language per member; changing the main
message's language; slash-command replies.
