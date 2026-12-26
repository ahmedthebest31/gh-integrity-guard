# GitHub Integrity Guard

[![license: GPL-3.0](https://img.shields.io/github/license/ahmedthebest31/gh-integrity-guard?color=brightgreen)](LICENSE)
[![PRs: welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![Chrome Web Store: Install](https://img.shields.io/badge/Chrome_Web_Store-Install-1a73e8?logo=chrome&logoColor=white)](https://chromewebstore.google.com/detail/github-integrity-guard/ffmjlnmfgggbfpiidebpfdehfipehcla)
[![Firefox Add-ons: Install](https://img.shields.io/badge/Firefox_Add--ons-Install-ff7139?logo=firefox&logoColor=white)](https://addons.mozilla.org/firefox/addon/github-integrity-guard/)

Star farming works. You see a repository with 20,000 stars, you assume it is worth your time, and sometimes it is a launch that went well and nothing since.

GitHub Integrity Guard is a browser extension that scores every repository from 0 to 100 while you browse, so the numbers stop being the whole story. It reads public repository data from GitHub's API and nothing else, calculates the score inside your browser, and puts the result in the repository sidebar, or in a floating card when there is no sidebar.

The card in dark mode, in three states: healthy, warning, and a red flag.

<table>
  <tr>
    <td><img src="docs/readme/healthy.png" width="260" alt="The Integrity Score card in dark mode: 83 out of 100, Healthy, for a repository with 559,000 stars. Commit Activity 25 out of 30, Issue Health 30 out of 30, Forks and Stars 21 out of 30, Discussion 7 out of 10, each with its number spelled out underneath."></td>
    <td><img src="docs/readme/warning.png" width="260" alt="The same card in dark mode: 62 out of 100, Warning, with all four rows scoring lower and their numbers spelled out underneath each label."></td>
    <td><img src="docs/readme/red-flag.png" width="260" alt="The same card in dark mode: 70 out of 100, Warning, with a red flag banner reading far fewer forks than a repository this popular should have, and an evidence row of minus one."></td>
  </tr>
</table>

## How it scores

It is a pure formula, not AI. Four public numbers go in: recent commit activity, how quickly issues get closed, forks earned per star, and whether issues get discussed. Each one is scored from 0 to 1, weighted, and summed to 100. The weights move with the size of the repository, so a project is never pushed over a cliff because it gained one star. No model reads the code and no server does the thinking: the same data always produces the same score, and the same repository can move as its numbers do. Every number behind it is on the page you are already looking at, so you can check the work yourself.

Stars alone barely count. Forks only start to matter after 200 stars, because a fork ratio on a two star project is noise. A repository too new to have evidence says "Too new to judge" instead of pretending to know, and a huge repository with almost no forks gets a red flag, because that is the shape star farming leaves behind.

The four rows in the card, plus the evidence row when it applies, always add up to the number at the top.

| Stars | Activity | Issues | Forks | Discussion |
| --- | --- | --- | --- | --- |
| 1 | 55 | 25 | 0 | 20 |
| 200 | 40 | 30 | 20 | 10 |
| 5,000 and above | 30 | 30 | 30 | 10 |

Between those rows the weights are interpolated on a log scale of the star count. Fork ratio is worth nothing below 200 stars: with a handful of stars the ratio is noise, and nobody forking a two star project is not a defect.

### The signals, and every threshold

| Signal | Full credit at | Why that number |
| --- | --- | --- |
| Commit activity | 30 commits in 90 days, plus a push within 30 days | One commit every three days is a maintained project. Daily commits are not a health signal, and one commit is not maintenance. The recency half separates "quiet but alive" from "abandoned", fading to zero at a year. |
| Issue handling | 70% of issues closed | Maintainers who close most of what is opened are keeping up. Below that the backlog grows faster than it is worked. |
| Issue confidence | 5 issues | Under five, one closed issue out of one is not a 100% resolution rate, so issue handling is scored neutral instead. |
| Fork ratio | 10% forks per star | Measured from the GitHub API on 26 December 2026, popular projects sit between 13% and 26%: rust-lang/rust 13.3%, microsoft/vscode 22.3%, vercel/next.js 22.3%, godotengine/godot 22.9%, torvalds/linux 25.9%. Full credit starts at 10%, just below the bottom of that band, so ordinary adoption earns it without a fork-heavy culture. |
| Discussion | 3 comments per recent issue | A repository where issues average three replies has people using it. One where issues get none is a code drop. |
| Evidence | 200 stars and 180 days old | Stars say other people looked. Age says the project survived. Both are needed before a score is worth reading. |

### The formula, in full

The model lives in `src/github-service.js`: `calculateTrustScore()` computes the score, `weightsForStars()` the weights, and every threshold is a named constant in `SCORE_MODEL`.

1. Each signal scores from 0 to 1:

| Signal | Value |
| --- | --- |
| Activity | `0.6 × min(1, commits90 / 30) + 0.4 × recency`, where recency is 1 up to 30 days after the last push, 0 at a year, and falls linearly between the two. An archived or disabled repository scores a neutral 0.5 instead: finished is not abandoned |
| Issues | `min(1, (closed / (open + closed)) / 0.7)`, or 0.5 when the repository has fewer than 5 issues in total, or when GitHub did not report the counts |
| Forks | `min(1, (forks / stars) / 0.10)`, or 0 when it has no stars |
| Discussion | `min(1, averageCommentsPerIssue / 3)` across the 30 most recently updated issues, pull requests excluded |

2. Each signal becomes points: `points = round(signal × weight)`.
3. The weights come from the anchors above, interpolated on `log10(stars)`. With `t = (log10(stars) − log10(lower)) / (log10(upper) − log10(lower))`, each weight is `lower + (upper − lower) × t`. The four are then rounded to whole points by largest remainder so they always total exactly 100, and above 5,000 stars they stop moving.
4. `score = min(Σ points, ceiling)`, where `ceiling = round(40 + 60 × confidence)` and `confidence = 0.5 × min(1, stars / 200) + 0.5 × min(1, ageDays / 180)`. A red flag lowers the ceiling to 70, and a repository GitHub reports as empty, through a 409 on its commits or no default branch, scores 0. A size of 0 KB is not that: GitHub rounds size down, and plenty of real repositories report it.
5. When the ceiling binds, the card shows the difference as an evidence row, so the visible rows still add up to the number at the top.

Worked example, measured on 26 December 2026 for `nvaccess/nvda`, the screen reader the developer uses. At 2,719 stars the weights are interpolated between the 200 and 5,000 anchors: `t = (3.434 − 2.301) / (3.699 − 2.301) = 0.81`, so activity `40 + (30 − 40) × 0.81 = 31.9`, issues `30`, forks `20 + (30 − 20) × 0.81 = 28.1` and discussion `10`. Largest remainder rounds those to 32 / 30 / 28 / 10, which still totals 100. Then the signals: 100 or more commits in 90 days and a push today is full activity, so 32 points. 12,738 closed against 2,215 open issues is 85%, past the 70% target, so 30. 901 forks for 2,719 stars is 33%, past the 10% target, so 28. The recent issues average 5.4 comments, past 3, so 10. That is 32 + 30 + 28 + 10 = 100, confidence is 1, so nothing is capped and the card reads 100/100, Healthy.

A repository that fills every row but carries little evidence shows the cap instead. `ahmedthebest31/PureLink-Android` on the same day: 44 + 29 + 15 + 12 = 100, confidence 0.63, so the ceiling is 78 and the card reads 78/100 with an evidence row of −22.

### Too new to judge

A brand new repository with three commits is not a healthy project, it is an unknown one. So the score is capped by how much evidence exists: the ceiling is 40 out of 100 at zero confidence and rises continuously to 100 as stars and age arrive. Below 35% confidence the card says "Too new to judge" instead of Warning or Danger, because the number is mostly the absence of evidence. This is what stops a dead repository with no stars from being called excellent.

### Red flag

On a repository with 10,000 stars or more, a fork ratio under 2% is far outside the normal band and is the shape star farming leaves behind. The card shows a red flag and the score cannot read Healthy. The flag is a suspicion, not proof, so it lands at the top of Warning rather than in Danger.

### Colour bands

| Score | Label |
| --- | --- |
| 0 to 39 | Danger |
| 40 to 70 | Warning |
| 71 to 100 | Healthy |

Below 35% confidence the label is "Too new to judge" whatever the score says, so a brand new repository never reads Danger. Confidence is checked first, then the score.

Successful checks are cached locally for 24 hours, so revisiting a repository does not spend your API quota twice.

## What it is not

A code audit. It will not tell you whether the code is safe to run. It tells you whether a project is alive, maintained and discussed, which is the question you are asking before you clone it.

It is an activity and health indicator built from public numbers: it helps you tell a maintained project from an abandoned one, and a suspiciously popular one from a popular one. A low score is not an accusation.

## Install

From the official stores:

- [Install for Chrome](https://chromewebstore.google.com/detail/github-integrity-guard/ffmjlnmfgggbfpiidebpfdehfipehcla)
- [Install for Firefox](https://addons.mozilla.org/firefox/addon/github-integrity-guard/)

From source:

1. Clone this repository.
2. Open your browser's extension page (`chrome://extensions`, or `about:debugging` in Firefox).
3. Turn on Developer Mode.
4. Choose "Load unpacked" (or "Load Temporary Add-on") and select the `src` folder inside the clone.

The extension asks for no setup. A GitHub token is optional and only raises the API limit from 60 to 5,000 requests an hour.

## Accessibility

The extension is built for screen readers first, by a developer who uses one:

- Exactly one polite live region, carrying one short sentence: the score, the label, and a red flag if there is one. Nothing is announced twice, and the card itself is not a live region.
- The card is plain text and real buttons. No charts, no graphs, no images to describe.
- Every control is reachable with Tab and works with Enter and Space.
- Dismissing the card hides it for that repository and leaves a "Show Integrity Score" button in its place, so it can always be brought back from the keyboard.
- The copy button puts the full breakdown on the clipboard and confirms it out loud.

## Privacy

- The only host the extension ever contacts is `https://api.github.com`, for public repository data. Nothing is sent anywhere else, and there is no server of ours.
- The optional token is encrypted with AES-GCM through the browser's Web Crypto API before it is stored. The key is stored in the same local area, so this protects the token at rest, against a copied profile or a storage dump, and not against code already running inside your browser profile. The token only needs public read access and can be revoked on GitHub at any time.
- Scores are cached for 24 hours. The cache holds public numbers only.
- No telemetry, no analytics, no third party scripts, no external fonts.

See [PRIVACY.md](PRIVACY.md) for the full policy and [SECURITY.md](SECURITY.md) for how to report a problem.

## Development

No build step, no dependencies. The extension is plain JavaScript loaded unpacked from `src`.

- `src/github-service.js` holds the API calls and the whole scoring model, with every threshold and its reasoning next to it.
- `src/page.js` decides whether the current page is a repository, using GitHub's own `octolytics-dimension-repository_nwo` meta tag.
- `src/content.js` places the card and handles the announcements.
- `src/storage.js` is the 24 hour cache and the token wrapper.
- `test/` runs on Node's built-in test runner against `src/` directly: `cd test && node --test`.

## Store listing assets

Everything used to publish the extension lives in `store/`:

- `store/STORE_LISTING.md`: the listing copy for both stores.
- `store/icon-128.png` and `store/icon-512.png`: the product icon.
- `store/promo-440x280.png`: the Chrome Web Store promo tile.
- `store/screenshots/`: five 1280x800 screenshots: the card in a repository sidebar, the "too new to judge" state, and the danger, red flag and warning states.
- `docs/readme/`: the three dark card images this README shows, captured from the running extension at twice their displayed size.

## Roadmap

- A community reporting layer so inaccurate scores can be flagged by hand.
- Localized screen reader announcements, including Arabic.

## Contributing

Pull requests are welcome. Keep the accessibility bar high: no non-semantic charts, and every change has to stay navigable by keyboard and screen reader. Commits follow [Conventional Commits](https://www.conventionalcommits.org/). See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[GNU General Public License v3.0](https://www.gnu.org/licenses/gpl-3.0.html), see [LICENSE](LICENSE).

## A note from the developer

I am a blind engineer, and the open source community is what makes it possible for me to write code at all. NVDA is the reason I can use a computer the way I do every day. This extension is my way of giving something back. That is also why it is deliberately AI free: pure math, fixed rules, and numbers anyone can check.
