# An account says when the game opens it (0449)

Signing in with the game asks for no password and sends no mail, so nothing told
the owner that it had happened. Now every scan that opens an existing account
leaves a message in its box and pushes to the devices with alerts on.

- It names the character and says what to do: Sign out ends the sign-in on every
  device (Supabase's `signOut()` is global by default; a page already open keeps
  working until its token runs out, an hour at most).
- It has no topic, so it cannot be muted: whoever is signed in could mute it.
- Written by a trigger on the ticket. `game_login_resolve` and the Edge Function
  are as they were, so nothing has to be deployed but the migration and the page.
- The words are stored in English and translated on the page by the audience
  `sign_in`. A phone still holding the old service worker shows "Dark War
  dashboard" and the character's name until it next opens the site.
- `#/account/sign-in` opens My account at Sign in with the game.

Not run against a real sign-in yet: after `db push`, scan once with a character
whose account exists and look in Messages.
