# AI Training Switch

A Chrome extension that turns off the "use my data to train AI" setting on your accounts from one popup, then reloads each page to make sure it stayed off.

## What it does
- One button, **Turn off everywhere**. Chrome asks once for access to the sites in the list. Then the extension opens each settings page in a background tab, one at a time, flips the switch, and closes the tab.
- After each change it loads the page again and only reads it. It says "Off" only if that fresh read agrees. If the site didn't keep the change, it says so.
- If it can't find the switch, or finds two that could be it, it touches nothing and gives you a link to the page.
- If you're signed out of a site, it says that instead of guessing. If the page sends it to a login or another domain, it stops before running anything there.
- You can close the popup while it works. Progress lives in the extension, not the popup.
- **Check every week** is off until you turn it on. When on, it opens each site in a background tab for a few seconds and only reads. A red number on the icon means a site needs a look.
- **Remove access** on any site gives Chrome's permission back and forgets the result.

## Sites
Automatic (12): ChatGPT, Claude, Google Gemini, GitHub Copilot, LinkedIn, X, Twitch, Perplexity, Grammarly, Adobe, Pinterest, Tumblr.

By hand, with steps (3): Grok, Meta (an objection form, mainly EU and UK), Microsoft Copilot (the newer app has no switch we could confirm).

LinkedIn and X are left out of the weekly check. LinkedIn's terms ban automated browsing, so for those two the extension only visits when you press a button.

## What isn't checked yet
- **No site has been tried on a real signed-in account.** Every recipe was checked against the company's own help page (or a named third-party guide where no help page exists: Twitch and Grok). Help pages describe the words on screen, not the page structure, so each site still needs one real pass. Until then, the honest expectation is that some will say "couldn't find the switch" rather than doing the wrong thing.
- The popup has been tested in jsdom, not looked at in a real Chrome window.
- Gemini's control may be a "Keep activity" dropdown rather than the box the recipe looks for.

## Tests
```
npm install jsdom   # once
npm test
```
47 tests: the page engine against fake settings pages (hidden copies, two matching switches, a delete button next to save, login pages), the background worker with a fake Chrome (one site at a time, tabs always closed, redirects, incognito, the weekly check, permission flow), and the popup.

## Load it
`chrome://extensions` → Developer mode → Load unpacked → pick this folder.

## Adding a site
Copy a file in `recipes/`, change the address, the switch words and `hosts`, add the id to `recipes/index.json`, and add the host to `optional_host_permissions` in `manifest.json`. A test checks that these line up.

Privacy: see [PRIVACY.md](PRIVACY.md). How it was attacked: see [REDTEAM.md](REDTEAM.md).
