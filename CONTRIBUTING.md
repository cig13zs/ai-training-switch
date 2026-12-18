# Contributing

The most useful thing right now is trying a site with your own account and saying what happened. No site has been run against a real signed-in page yet, so a report like "ChatGPT worked" or "Gemini said it couldn't find the switch, the page says X" is worth more than code.

## Fixing or adding a site
Each site is one JSON file in `recipes/`. Look at `chatgpt.json` for a plain switch, `github.json` for a dropdown, and `gemini.json` for a switch behind a menu.

1. Copy a recipe and change `settingsUrl`, `hosts`, the switch `labels` and `wantOn`.
2. Add the id to `recipes/index.json` and the host to `optional_host_permissions` in `manifest.json`, then run `npm run sites` to update the README table.
3. Put the company's help page in `source`, and set `checkedAgainstHelp` to today's date.
4. If you tried it on a real account, set `triedOnRealPage` to `true` and say so in the PR.

## Tests
```
npm install
npm test
```
If you change how the engine finds a switch, add a fake page to `test/engine.test.js` that would have caught the old behaviour.

## Rules for the engine
It should never press something it isn't sure about. When in doubt it reports "couldn't find" and links the page. A wrong "off" is worse than no answer.
