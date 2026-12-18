# Red team, v0.1.0

- **Permissions.** Only storage, alarms and scripting at install. Each site's access is asked for when you press its button, so the install warning is empty. No tabs permission, no access to every site.
- **Chrome Web Store review.** One clear purpose, no remote code (recipes ship inside the extension), no data leaves the browser. Risk: reviewers may ask why it opens tabs; the listing must say so.
- **Wrong switch.** Matching is by the switch's own words. It refuses when two switches match, and ignores long blocks of help text that only mention the words. Tested.
- **Site changes.** A changed page gives "couldn't find the switch", never a false "off". The weekly check shows a red number for anything that needs a look.
- **Recipe updates are slow.** Fixes ship with an extension update, which takes store review. Fetching recipes from the repo would be faster but adds a way to change behaviour without review. Kept bundled for now.
- **Surprise tabs.** The weekly check opens background tabs for a few seconds. The popup says so. Could move to a manual "check now" if people dislike it.
- **Unverified recipes.** Biggest risk. Gemini's control is a dropdown, not a switch, so it will likely say "couldn't find" until its recipe learns to pick "Turn off". Copilot's switch sits behind a menu, so it shows steps.

## Update 2026-12-14: checked against official help pages
- What changed: Perplexity's settings address was wrong; Copilot's switch is "Training on conversation activity", not "Model training on text"; Gemini's training control is now a box ("Chat content including text & uploads") behind the History menu, saved with a Turn off button; Adobe's official wording is the section "Content analysis for product improvement"; Meta's objection route goes through its Privacy Rights Request page and mostly applies in the EU and UK.
- Still only third-party wording: LinkedIn's switch text (the official page names the setting but couldn't be read in full). Settings addresses for X, LinkedIn and Grammarly aren't shown on their help pages.
- New risk from the Gemini flow: a menu with a delete option. The engine only presses a save button whose whole text matches, refuses if two match, refuses if the text has a word on the recipe's avoid list, and a test checks that delete is never pressed.
- New status `unconfirmed`: when a dialog closes after saving and the switch can't be read back. The popup says so instead of claiming success, and the weekly check reads it again.

## Update 2026-12-14 (v0.1.2): four sites and a second read

Added GitHub Copilot, Pinterest, Quora and Tumblr. Each was checked against the company's own help page that day:
- GitHub: on by default for Free, Pro, Pro+ and Max since April 24, 2026. It's a dropdown, so the engine learned to pick an option in a plain `<select>`. The page address is from community posts, not GitHub's docs. Risk: GitHub may use its own menu instead of a `<select>`. Then the result is "not found" plus steps, never a wrong click.
- Pinterest: a checkbox plus a Save button. The Save button must be the only exact "Save" on the page, and it's refused if its text has "delete" or "deactivate".
- Quora: Quora says it doesn't train on user answers today. The switch only covers the future, so it's a weaker win and the README shouldn't oversell it.
- Tumblr: the switch is ON to opt out, and it's per blog. Only one blog gets done.

Attacked my own "Turned off" message. Before, it meant "the switch moved on screen". A page can show the switch moved and still not save it. Now every press is followed by a fresh page load that only reads, and "Turned off" needs that read to agree. If it doesn't, the person sees "after reloading the page it was still on". Cost: one more background tab per press.

## v0.2.0 (2026-12-18): three critics, then a second round

Ran separate reviews for UX, security and store policy, and rivals. Then an independent reviewer attacked the result.

What they found and what changed:
- **The popup was a wall of buttons.** Rebuilt it: one main action, a list sorted by what needs you, rows that open for details. Pastel blue design, every text color pair passes WCAG AA (lowest 5.55:1), dark mode, reduced motion.
- **Closing the popup lost the run.** The worker now owns the queue and progress. Runs are one site at a time, and a site can't be queued twice.
- **It could run a script on the wrong page.** Before injecting, it checks the tab is still on the site's own origin and not a login path. Redirects count as signed out.
- **It could flip a hidden copy of a switch, or the first of two.** Hidden controls are ignored, and it acts only when the same single control shows up on two reads in a row.
- **Gemini could read "Off" by mistake.** Only exactly one opener match counts as already off.
- **"Log in" anywhere in the page text meant signed out.** Now it has to be a visible button or link.
- **A stale permission grant could start changes later.** Pending work expires after 2 minutes and only runs for sites whose access was just given.
- **The weekly check was on by default.** Now off until turned on, and the first check is a week after you turn it on.
- **Tabs could be left open after a crash.** Tab ids are saved and closed on the next start.
- **Badge counted problems that aren't problems.** It counts only "training is on" and "didn't stay off".
- **LinkedIn and X ban automation in their terms.** Left out of the weekly check.
- **Quora** was dropped: it says it doesn't train on answers, so the switch did little. Microsoft Copilot moved to steps. Added Twitch (training on by default since August 2026) and Grok (steps).
- Added a privacy policy, which the store requires for host access.

Still open: nothing has run on a real signed-in page, and the popup hasn't been seen in a real Chrome window. Both need a person with accounts.
