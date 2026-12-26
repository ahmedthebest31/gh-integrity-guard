/**
 * @fileoverview Which GitHub pages are repository pages.
 *
 * github.com serves a lot of paths that look like repositories to a naive
 * "two path segments" check: /topics/ai, /settings/profile, /sponsors/me,
 * /orgs/vercel, /users/torvalds, /apps/dependabot. Injecting a score card into
 * those pages is noise, so the content script asks GitHub instead of guessing:
 * every repository page carries
 *   <meta name="octolytics-dimension-repository_nwo" content="owner/repo">
 * and no other page does.
 *
 * The popup cannot read the page DOM (it only has a tab URL), so it uses
 * parseRepoPath() below, which rejects the same reserved top-level paths.
 */

export const REPO_NWO_SELECTOR = 'meta[name="octolytics-dimension-repository_nwo"]';

/** First path segments that belong to github.com itself, never to a user. */
export const RESERVED_ROOTS = new Set([
  'about', 'account', 'apps', 'codespaces', 'collections', 'contact',
  'dashboard', 'discussions', 'enterprise', 'events', 'explore', 'features',
  'home', 'issues', 'join', 'login', 'logout', 'marketplace', 'new',
  'notifications', 'organizations', 'orgs', 'pricing', 'pulls', 'readme',
  'search', 'security', 'sessions', 'settings', 'signup', 'site', 'sponsors',
  'stars', 'topics', 'trending', 'users', 'watching',
]);

/**
 * Reads the repository identity from the page GitHub rendered.
 * @param {Document} [doc]
 * @returns {string|null} "owner/repo", or null when this is not a repo page.
 */
export const readRepoNwo = (doc = document) => {
  const meta = doc.querySelector(REPO_NWO_SELECTOR);
  const nwo = meta?.getAttribute('content')?.trim();
  return nwo && /^[^/\s]+\/[^/\s]+$/.test(nwo) ? nwo : null;
};

/**
 * Splits "owner/repo" into its two parts.
 * @param {string} nwo
 * @returns {{owner: string, repo: string}}
 */
export const splitNwo = (nwo) => {
  const [owner, repo] = nwo.split('/');
  return { owner, repo };
};

/**
 * Best-effort repository identity from a URL path, for callers that have no
 * DOM (the popup). Returns null for every github.com page that is not a repo.
 * @param {string} pathname
 * @returns {string|null}
 */
export const parseRepoPath = (pathname) => {
  const parts = String(pathname || '').split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const [owner, repo] = parts;
  if (RESERVED_ROOTS.has(owner.toLowerCase())) return null;
  // /owner/settings and friends are github.com routes, not repositories. A
  // repository that happens to be named after a reserved word (issues,
  // actions) is missed here; the content script still scores it, because it
  // reads the repository identity from the page itself.
  if (RESERVED_ROOTS.has(repo.toLowerCase())) return null;
  return `${owner}/${repo}`;
};

/**
 * Cache key for one repository's audit result.
 * @param {string} nwo
 */
export const repoCacheKey = (nwo) => `repo_score_${nwo}`;
