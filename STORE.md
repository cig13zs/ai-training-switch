# Store listing notes (draft, not submitted)

Don't submit until at least three sites have `triedOnRealPage: true` after a real signed-in pass. Until then the listing would be promising something nobody has seen work. When it does go up, the description should say it's early and link the site table. Before submitting, read the terms of each automatic site and note in its recipe whether they say anything about automated access, since LinkedIn and X were moved to steps for that reason.

Single purpose: turn off AI-training settings on the user's own accounts and check they stay off.

Permission reasons:
- `storage`: keeps each site's result and the weekly setting on the device.
- `scripting`: runs a small script on a site's settings page to find and flip the training switch.
- `alarms`: the optional weekly check.
- Optional host access per site: asked for when the user presses Turn off, only for the sites they use (each can be marked "I don't use this" first). Needed to open the settings page and read the switch. LinkedIn and X are steps only and get no host access.

Disclose in the description: the extension opens settings pages in background tabs for a few seconds, one at a time. The weekly check does the same but only reads, and is off by default.

Data disclosure: collects nothing, sends nothing. Privacy policy: https://github.com/cig13zs/ai-training-switch/blob/main/PRIVACY.md
