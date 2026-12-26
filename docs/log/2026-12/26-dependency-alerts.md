# Dependency updates for the open alerts

Dependabot alerts were switched on, and listed 75. 68 close with this change.

- vitest 3 to 4.1.12, vite to 6.4.6 (the desktop app was on 5), jsdom 25 to 29.1.1,
  wrangler to 4.177.0 in both apps (the Discord bot was on 3), zod 3 to 4.6.7;
  brotli 1.2.1 and certifi 2026.11.20 for the collector.
- vitest 5, vite 8 and jsdom 31 are out. Not taken: the versions above are the
  smallest that close the alerts, and jsdom 31 needs a newer Node 22 than some
  machines here run.
- zod 4's `uuid()` refuses an id without RFC version digits, which the hand-given
  collector ids are. The contracts use `z.guid()`, the old rule.
- jsdom 29 treats a `<span>` as inline, so a link's name no longer has a space
  between two spans. One test assumed it; on the page the two are grid rows.
- `packages/game-clock` used Node's types without asking for them (they came with
  vitest 3). It lists `@types/node` now.

Left: six for vite in `legacy/`, which is never edited or run, and one for pillow,
which has no fixed release yet (13.0.0 is the newest).
