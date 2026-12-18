# AI Training Switch

A Chrome extension that turns off the "use my data to train AI" setting on your accounts from one popup, then reloads each page to make sure it stayed off.

Many apps train on what you write unless you turn it off, and each one puts the switch somewhere else. This puts them in one list.

## What it does
- One button, **Turn off everywhere**. Chrome asks once for access to the sites in the list. The extension then opens each settings page in a background tab, one at a time, flips the switch and closes the tab.
- After a change it loads the page again and only reads it. It says "Off" only if that fresh read agrees.
- If it can't find the switch, or finds two that could be it, it touches nothing and gives you a link to the page.
- If you're signed out, it says so instead of guessing, and it stops before running anything on a login page or another domain.
- **I don't use this** on any site moves it to a Not using list, gives back Chrome's access and forgets its result.
- **Check every week** is off until you turn it on. It only reads, and a red number on the icon means a site needs a look.
- Nothing leaves your browser. No account, no server, no analytics. See [PRIVACY.md](PRIVACY.md).

## Sites
<!-- sites:start -->
| Site | Switch it looks for | Tried on a real account |
|---|---|---|
| [ChatGPT](https://chatgpt.com/#settings/DataControls) | Improve the model for everyone | Not yet |
| [Claude](https://claude.ai/settings/data-privacy-controls) | Help improve Claude | Not yet |
| [Google Gemini](https://myactivity.google.com/product/gemini) | Chat content including text | Not yet |
| [GitHub Copilot](https://github.com/settings/copilot/features) | Allow GitHub to use my data for AI model training | Not yet |
| [Twitch](https://www.twitch.tv/settings/security) | Training for Generative AI | Not yet |
| [Perplexity](https://www.perplexity.ai/account/preferences) | AI data retention | Not yet |
| [Grammarly](https://account.grammarly.com/customize) | Product improvement and training | Not yet |
| [Adobe](https://account.adobe.com/privacy) | Content analysis for product improvement | Not yet |
| [Pinterest](https://www.pinterest.com/settings/privacy) | Use your data to train Pinterest Canvas | Not yet |
| [Tumblr](https://www.tumblr.com/settings/blog) | Prevent third-party sharing for [blog] | Not yet |
| [LinkedIn](https://www.linkedin.com/mypreferences/d/settings/data-for-ai-improvement) | By hand, with steps | Not yet |
| [X](https://x.com/settings/grok_settings) | By hand, with steps | Not yet |
| [Grok](https://grok.com/) | By hand, with steps | Not yet |
| [Meta (Facebook, Instagram)](https://help.meta.com/support/privacy/) | By hand, with steps | Not yet |
| [Microsoft Copilot](https://copilot.microsoft.com/) | By hand, with steps | Not yet |
<!-- sites:end -->

LinkedIn and X are steps only. Both sites' terms say plainly that automated access isn't allowed, so the extension gives you the steps and a link and never opens them itself.

## Status: early
**No site has been tried on a real signed-in account yet.** Every recipe was checked against the company's own help page, or a named guide where there isn't one (Twitch, Grok, part of LinkedIn). Help pages describe the words on screen, not the page structure, so expect some sites to say "couldn't find the switch" until someone runs them for real. That answer is safe: it changes nothing.

If you try it, please [tell us what happened](https://github.com/cig13zs/ai-training-switch/issues/new?template=site-report.yml), even if it worked. One real report per site is the most useful thing anyone can do for this project right now.

## Install
It isn't on the Chrome Web Store yet.

1. Download this repo (Code → Download ZIP) and unzip it, or `git clone` it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder that has `manifest.json` in it.

## Adding or fixing a site
Each site is one JSON file in `recipes/`: the settings address, the words next to the switch, and which way it should be. See [CONTRIBUTING.md](CONTRIBUTING.md). After changing a recipe, run `npm run sites` to update the table above.

## Tests
```
npm install
npm test
```
The tests run the page engine against fake settings pages (hidden copies of a switch, two matching switches, a delete button next to save, a switch the page swaps out, login pages), the background worker against a fake Chrome, and the popup in jsdom.

How it was attacked and what changed because of it: [REDTEAM.md](REDTEAM.md).

MIT licensed.
