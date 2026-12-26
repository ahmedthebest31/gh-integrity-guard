# GitHub Integrity Guard — Store Listing Copy

## Title (Chrome Web Store + Firefox AMO)

GitHub Integrity Guard

## Listing metadata (must match the repository)

| Field | Value |
| --- | --- |
| Licence | GPL-3.0 (the repository licence, `LICENSE`) |
| Chrome category | Developer Tools |
| Firefox category | Web Development |
| Data collected | None |
| Homepage | https://github.com/ahmedthebest31/gh-integrity-guard |
| Support | https://github.com/ahmedthebest31/gh-integrity-guard/issues |

## Short description (Chrome: "Summary" field, max 132 chars; Firefox: "Summary")

Pure formula, zero AI. A 0 to 100 trust score on every GitHub repo, so star farming stops working.

## Detailed description (Chrome: "Detailed description"; Firefox: "Detailed description")

Star farming works. You see a repository with 20,000 stars, you assume it is worth your time, and sometimes it is a launch that went well and nothing since.

GitHub Integrity Guard is a browser extension that scores every repository from 0 to 100 while you browse, so the numbers stop being the whole story.

How it scores
It is a pure formula, not AI. Four public numbers go in: recent commit activity, how quickly issues get closed, forks earned per star, and whether issues get discussed. A fixed formula turns them into one score. No model reads the code, no server does the thinking, and the same repository always gets the same score. Every number behind it is on the page you are already looking at, so you can check the work yourself.

Built to see past the tricks
Stars alone barely count. Forks only start to matter after 200 stars, because a fork ratio on a two star project is noise. A repository too new to have evidence says "Too new to judge" instead of pretending to know. And a huge repository with almost no forks gets a red flag, because that is the shape star farming leaves behind.

No setup, nothing to sign up for
Install it and it works, on GitHub's free anonymous limit of 60 requests an hour. A personal access token is optional and only raises that limit to 5,000. If you add one it is encrypted on your device before it is stored, and you can change it or delete it from the options page whenever you like. Nothing here depends on handing over an account.

Private by design
The GitHub API is the only thing it ever contacts. No telemetry, no analytics, no third-party scripts, no account, no server of ours.

Works with a screen reader
I am a blind developer and I use it every day with NVDA. The card is plain text and real buttons, no charts. One short spoken announcement per page instead of a wall of text, every control reachable from the keyboard, and a copy button that puts the full breakdown on your clipboard.

What it is not
A code audit. It will not tell you whether the code is safe to run. It tells you whether a project is alive, maintained and discussed, which is the question you are asking before you clone it.

Free, open source, GPL-3.0, on Chrome and Firefox. Code and issues: github.com/ahmedthebest31/gh-integrity-guard
