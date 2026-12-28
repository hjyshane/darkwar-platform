# Community access for server 580 (2026-12-28)

Owner-approved. Opens the dashboard to players of game server 580 who are in
neither of our alliances, through the `community` role (0282, 0283, 0285).

## Sign-up

One QR scan decides, in the database, in one place (`game_login_resolve`):

| The scanned character | Result |
|---|---|
| already signs in to an account | that account, wherever the character is |
| is linked to an account that does not allow it | refused, as before |
| is on a CBFW/ACE roster | new account, `member` |
| is on server 580 | new account, `community`, character linked |
| anything else, or the server is unknown | refused, no account is made |

- The server is `belongSid` in the store's answer, read by the Edge Function and
  never taken from the browser. Missing or unreadable means unknown. The game
  UID names the HOME server (ADR-0001), so it is no substitute.
- The ticket remembers the server; `game_login_attach` checks it again.
- A game-made account whose row still says `viewer` becomes `community` at its
  next scan on 580. An account an officer removed has no row and stays out.
  Nothing lowers a role.
- A community account holds one character at a time; to change it, unlink first.
- The scan does not file a Gift Center key for a newcomer: they link it in My
  account when they want codes.

## Password and email for accounts the game made

- After sign-up: `#/welcome`, where a password and an email can be set or skipped.
- The placeholder address has a random part. An older account gets one at its
  next sign-in with the game or its UID.
- **UID + password.** The function finds the account by UID, signs in to Auth
  itself and returns the session. The browser never gets the address before it
  is signed in; every failure reads the same and takes the same minimum time.
  Attempts are counted per caller and per UID before the password is tried.
- **Adding an email.** Auth's own change flow also mails the old address, which
  is a placeholder nobody reads. So the function mails an 8-digit code to the new
  address, and only the right code, typed in the same signed-in account, changes
  anything. A code rather than a link: a stranger who gets the mail by mistake
  cannot attach their address to somebody's account by clicking. Thirty minutes,
  five tries, three mails an hour. Only for an account still on its placeholder;
  a real address keeps Auth's double confirmation.
- The mail goes through Resend's API, already the project's mail provider for
  Auth. It needs one function secret, `RESEND_API_KEY`. Without it, adding an
  email says it is unavailable; everything else works.

## What a community account sees

The member menu and Home with the alliance taken out, not a second menu.
`community` on a route decides both the menu entry and the page, so opening a
page later is one flag. `buildCommunityNav` goes away.

Home: today and tomorrow. Season: alliance and influence boards of 580. Tools:
Calculator, Planner, Text studio without saved texts. Guides: Game guide. Map.
Rankings, calendar and shop value open by link. The alliance's own pages stay
closed in the menu, on the page and in RLS.

## Database

- 0460: `community` reads the tables those pages need and the `site.*`
  settings; alliance settings are read by members; members' gift codes go first.
- 0461: the sign-up rules above, the two rate-limited lookups, the email codes.

## Drift test

`communityReads.test.ts` walks each community page's imports for `.from()` and
`.rpc()` names. Each must be in the list in pgTAP 460, which checks it against
the real grants and policies, or in the test's own list of names the page never
asks for as community, with the reason. A new read in an open page fails until
somebody says which it is.
