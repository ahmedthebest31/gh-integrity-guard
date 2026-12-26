# Security policy

## Supported versions

Only the latest release is supported. The extension has no server side, so a
fix ships as a new version in the Chrome Web Store and on Firefox Add-ons.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private
vulnerability reporting on this repository (Security → Report a vulnerability),
or email the address on the maintainer's GitHub profile. Include what you did,
what happened, and the extension version. You will get an answer within a week,
and credit in the release notes if you want it.

## Scope

In scope:

- anything that lets a page read or use the stored GitHub token;
- anything that sends data anywhere other than `api.github.com`;
- script injection through repository data, the options page or the popup;
- a permission the extension asks for that it does not need.

Out of scope:

- the accuracy of the score itself (open a normal issue, or see the note below);
- GitHub's own API behaviour and rate limits;
- anything that requires an already-compromised browser profile.

## How the extension handles data

- The only network destination is `https://api.github.com`, using public
  repository endpoints. Nothing is sent to a server of ours; there is none.
- The optional token is stored in `chrome.storage.local`, encrypted with
  AES-GCM. The key is stored in the same place, so this protects the token at
  rest (a copied profile, a storage dump) and not against code already running
  inside the profile. The token only needs public read access, and it can be
  revoked on GitHub at any time.
- Scores are cached locally for 24 hours. The cache holds public numbers only.
- No telemetry, no analytics, no third-party scripts, no external fonts.

## The score is not a security rating

A high score means a repository shows the signals of a maintained project. It
is not a code audit and says nothing about whether the code is safe to run.
