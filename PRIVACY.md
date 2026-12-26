# Privacy Policy for GitHub Integrity Guard

**Effective Date:** December 2026

GitHub Integrity Guard ("the Extension") is an open-source browser extension licensed under the GNU General Public License v3.0. It is built so that there is nothing to collect: there is no server of ours for data to go to.

## What the Extension reads

The Extension reads public repository data from GitHub's API (`https://api.github.com`) and nothing else: stars, forks, commits, issues and discussion counts for the repository you are looking at. That is the only network destination the Extension ever contacts.

It reads nothing from the page you are on, sends no page content anywhere, and does not run on any site other than `github.com`.

## Data collection and telemetry

**Zero telemetry.** The Extension does not collect, track, store or transmit any personal data, analytics or usage statistics. Scores are cached in your browser's local storage for 24 hours so the same repository is not requested again on every visit. That cache holds public numbers only and never leaves your device.

## Personal Access Token (optional)

The GitHub Personal Access Token is entirely optional. The Extension works out of the box on GitHub's free API limit; a token only raises that limit from 60 to 5,000 requests an hour.

- The token is stored only on your device, in your browser's extension storage.
- It is encrypted with AES-GCM through the browser's native Web Crypto API before it is written.
- The encryption key is stored in the same local storage area, so the encryption protects the token at rest, for example in a copied browser profile or a storage dump. It cannot protect against code that already runs inside your browser profile, because the Extension has to be able to decrypt without a password.
- The token is used only to authenticate requests from your browser to `api.github.com`. It is never sent to us, and there is no "us" to send it to.
- You can replace it (paste a new token) or delete it at any time from the Options page, and you can revoke it on GitHub at any time.

## Third-party services

None. No other APIs, no analytics providers, no AI models, no external fonts, no third-party scripts.

## External links

The only external pages the Extension ever opens are official GitHub pages, such as the token creation page from the Options page or the error card. Nothing else is loaded, embedded or contacted.

## Contact

If you have any questions about this Privacy Policy, please open an issue on the repository: https://github.com/ahmedthebest31/gh-integrity-guard/issues
