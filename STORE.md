# Store listing notes (draft, not submitted)

Single purpose: turn off AI-training settings on the user's own accounts and check they stay off.

Permission reasons:
- `storage`: keeps each site's result and the weekly setting on the device.
- `scripting`: runs a small script on a site's settings page to find and flip the training switch.
- `alarms`: the optional weekly check.
- Optional host access per site: asked for when the user presses Turn off, only for the sites in the list. Needed to open the settings page and read the switch.

Disclose in the description: the extension opens settings pages in background tabs for a few seconds, one at a time. The weekly check does the same but only reads, and is off by default.

Data disclosure: collects nothing, sends nothing. Privacy policy text is in PRIVACY.md and needs a public URL before submission (for example the repo, once it's public).
