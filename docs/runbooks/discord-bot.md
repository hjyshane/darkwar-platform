# The Discord bot

`apps/discord-bot` answers slash commands from reference tables compiled into
the Worker. It reads **nothing** — no Supabase client, no database credential,
no network call outbound. That is the property to preserve; the moment a
command needs live data, most of what follows changes.

## Why a Worker and not the collector

The collector is a Windows process tree on one desk. A bot living there is
offline whenever that machine is. An interactions endpoint is plain HTTP
request/response with no gateway socket to hold open, which is what a Worker
does well.

This does not contradict `apps/dashboard/wrangler.jsonc`, which refuses a Worker
in front of the dashboard's static assets on the grounds that it would be a
second place for auth to be wrong. This Worker is a separate deployment sitting
in front of nothing. The dashboard does not route through it.

## One-time setup

Uses the existing **darkwar** Discord application — the same one behind the
dashboard's Discord OAuth. No second app.

1. **Deploy the Worker.**

   ```
   pnpm --filter @dw/discord-bot exec wrangler deploy
   ```

   Note the `*.workers.dev` URL it prints.

2. **Give it the public key.** Developer portal → General Information → Public
   Key.

   ```
   pnpm --filter @dw/discord-bot exec wrangler secret put DISCORD_PUBLIC_KEY
   ```

   Not strictly a secret — it verifies signatures, it cannot create them — but
   it differs per application and does not belong in git.

3. **Point Discord at the Worker.** Developer portal → General Information →
   Interactions Endpoint URL → the Worker URL → Save.

   Discord will not save it until the endpoint proves itself. It sends requests
   with deliberately invalid signatures and expects **401**. An endpoint that
   answers 200 to those is rejected. This is the platform enforcing the
   security property for you, and it is why `verify.ts` has more negative tests
   than positive ones.

4. **Register the commands.** Deploying does not register anything — the two
   are separate steps, and forgetting this one is the usual first confusion:
   the code is live, the endpoint answers, and no command appears.

   ```
   DISCORD_APPLICATION_ID=... DISCORD_BOT_TOKEN=... DISCORD_GUILD_ID=... \
     pnpm --filter @dw/discord-bot register
   ```

   The bot token is a **real secret**. It is used here, from your own machine,
   and by nothing else — the Worker never needs it, because answering an
   interaction is a reply to an inbound request, not an outbound API call. Do
   not put it in `wrangler secret`, `.env`, or the repo.

   `DISCORD_GUILD_ID` scopes the commands to one server: they appear instantly
   and only there. Omit it for global commands, which take up to an hour to
   propagate and show up in every server the app is in.

## Adding a command

One new file and one line.

1. Copy `src/commands/gear.ts`. It is the worked example and its comment says
   what each of the three parts is for.
2. Append it to `ALL` in `src/commands/registry.ts`.
3. `pnpm --filter @dw/discord-bot test` — the registry tests check the new
   command's name and description against Discord's rules, and the reply tests
   run it to confirm the output fits inside an embed.
4. Deploy, then **register again**. A new command that is deployed but not
   registered does not exist as far as Discord is concerned.

`PUT` is a replace, not an append: whatever `register` posts becomes the
complete list, so a command deleted from the registry disappears from Discord.

## The two traps

- **An oversized embed is not rejected, it is dropped.** Discord returns
  success and the message simply never appears, which from the channel is
  indistinguishable from the bot being down. `reply.ts` is the only place that
  knows the limits and every command goes through it. `notify/compose.py` hit
  this first on the webhook path; the numbers are the same, restated because
  the two live in different languages and neither can import the other.
- **Deploy and register are separate.** Renaming a command and deploying
  without re-registering leaves Discord offering a name the Worker no longer
  has. The router answers that case with an ephemeral "I do not have a command
  called X any more" rather than silence, because silence reads as an outage.

## Reading the server: roles and channels (0411)

Settings pick Discord roles and channels **by name**: the Messages tab of
Settings › Operations › Discord and the alarm boards' role ping list the
server's roles, and its Channels tab lists the server's channels and has the bot
make the webhook in the one picked. The Worker
still reads nothing — this is the database, through pg_net, with the bot token
the gift-code feed already stores (`internal.gift_discord_feed`, set by
`internal.set_gift_discord_feed`; runbook `gift-codes.md`). No token, no lists:
the screens fall back to pasting an ID or a webhook URL, as before.

- **Which server** is learned from the alliance's own webhooks (a webhook URL
  answers with its server and channel, no token needed), never typed, so one
  alliance cannot point the bot at another's server. An alliance with no
  webhook yet pastes one URL first; after that the lists appear.
- **Permissions, per alliance server.** The bot user must be in the server
  (`bot` scope) with View Channels and, to make webhooks, **Manage Webhooks**:
  `permissions=536937472`. The screen shows an invite link with the server
  already chosen when the bot is missing; re-authorising a bot that is already
  in the server with that link updates its role's permissions. Giving the bot's
  role Manage Webhooks by hand does the same. A channel whose overrides hide it
  from the bot lists, but the webhook is refused there (403, the screen says
  which permission).
- **What is kept.** `internal.discord_directory`, one row per alliance: server
  name, roles (no managed integration roles in the pickers), text, announcement
  and category channels, and which Discord channel each named webhook posts
  into. Asked on opening a picker when the last read is over an hour old, or on
  "Read roles and channels again"; answers settle when the screen polls and, as a backstop, every
  minute (`discord-directory-settle` cron).
- **Who.** Reading: officers and admins (`discord.messages` or
  `schedule.manage`). Making a webhook writes `notification_channels`, so it is
  admin-only like pasting a URL. Nothing returns the bot token or a webhook
  token to the browser.
- **Discord's limits.** A channel holds 15 webhooks (error 30007, said as
  such); a server rate-limits webhook creation, which is why a second "Make the
  webhook" for the same name waits for the first.

## Who is who: Discord tags (0437)

Settings › Access › **Discord tags** says which Discord user each website
account is, so alerts can mention people who sign in with the game, an email or
Google. It is a tag only: no sign-in, no access. Needs `members.manage`.

- **Whose word wins.** `internal.discord_user_id` decides for every mention: the
  account's own Discord identity first (signed in with Discord, or connected it),
  then the link made here. One Discord user is one account. A link made for
  somebody who later connects their own Discord stops counting, and its ID can
  be given to another account.
- **By name.** "Read members from Discord" has the bot read the member list of
  the alliance's server. Discord only answers with **Server Members Intent** on:
  Developer Portal, the darkwar app, Bot, Privileged Gateway Intents. Without it
  the screen says so, and each row takes a pasted user ID instead (Discord:
  Developer Mode on, right-click the person, Copy User ID). "Paste user IDs
  instead" does the same beside a list that is out of date.
- **A mention reaches somebody only if** they are in the server and can see the
  channel. "Not in the server" beside a linked ID means the last read did not
  list them.
- **Members with no account (0440)** are listed too, one row per character on the
  roster that no account has. They are mentioned when their base is attacked and
  for Black Gold battles. Not for shield alerts (turned on from an account) or an
  expired gift key (its link opens only signed in; the officers' list has them).
  One Discord user may be several characters: alts. When a character gets an
  account the tag moves there, unless that account has one or the Discord user is
  already another account.
- Each change is in `audit_logs` (`app_users.discord_tag`, `players.discord_tag`).
  Merging a game-made
  account (0404) moves its link to the account that is kept.
- **Run against real Discord 2026-12-26:** both servers' member lists read with
  the intent on. What Discord answers with it off is still taken to be 403.

## `/gear` is a placeholder

The numbers in `src/commands/gear.ts` are **invented** and are not the real
game values. It exists to fix the shape the real commands will take. Its test
deliberately pins the shape and not the values, so filling in real figures does
not turn the suite red. Delete the warning at the top of the file when the real
table goes in.
