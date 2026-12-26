# Contributing

Thanks for considering a contribution to GitHub Integrity Guard.

## Getting started

1. Open an issue or a discussion before starting a larger change, so we can agree on the direction.
2. Fork the repository and create a branch for your work.
3. Follow the project's existing style: plain JavaScript, no build step, no dependencies.
4. Keep the extension fully accessible. That means no non-semantic charts, real headings and labels, keyboard support for every control, and screen-reader friendly announcements for new content.

## Running the tests

The suite uses Node's built-in test runner and needs no install:

```sh
cd test && node --test
```

It runs against `src/` directly, so a change is covered the moment it is made. `test/manifest.test.mjs` also fails if the manifest names a file that is not in `src/`.

## Changing the score

Every threshold in the score is a judgement call, and each one lives in `SCORE_MODEL` in `src/github-service.js` with the reasoning next to it. A pull request that changes a threshold has to say, in the description, what the old number got wrong and why the new one is better, and it has to update the threshold table in the README. The rows in the card must keep adding up to the headline score, and the suite checks that they do.

## Commit messages

Use the [Conventional Commits](https://www.conventionalcommits.org/) specification. Examples:

- `fix(ui): handle the rate limit error card gracefully`
- `feat(core): add a new scoring signal`
- `docs: clarify the token setup steps`

## Before you open a pull request

- Test the change on both a repository with a sidebar and one without, so the floating card fallback is covered.
- Check that nothing is logged or exposed that does not need to be, and that no secrets end up in the repo.
- Summarize what changed and roughly why in the pull request description.
