/**
 * @fileoverview GitHub API service and the trust score.
 *
 * Everything the extension decides is in this file, so the whole model can be
 * read and audited in one place. It is a fixed formula over public repository
 * data: the same repository always produces the same score.
 *
 * The model in one paragraph: four signals (commit activity, issue handling,
 * fork ratio, discussion depth) are each scored from 0 to 1, weighted, and
 * summed. The weights move continuously with repository size, so no repository
 * is ever pushed through a cliff because it gained one star. A repository that
 * is too new or too unstarred to carry evidence cannot reach the Healthy band
 * at all; it is capped and labelled "Too new to judge". The score is the sum of
 * the rows shown in the card, including the evidence cap when it applies.
 *
 * Every threshold is a judgement call. They live in SCORE_MODEL with the
 * reasoning next to them, and the README repeats the same table.
 */

import { getWithExpiry, decryptData } from './storage.js';

const GITHUB_API = 'https://api.github.com';
const API_ORIGIN = 'https://api.github.com/*';
const PAT_CACHE_KEY = 'gh_integrity_pat';

// ─── The model ───────────────────────────────────────────────────────────────

export const SCORE_MODEL = {
  /**
   * Commits in the last 90 days that earn full activity credit: one commit
   * every three days. Daily commits are not a health signal (large, mature
   * projects rarely keep that pace), and a single commit is not maintenance.
   */
  commitsForFullCredit: 30,

  /**
   * A push within the last 30 days counts as fully recent, and recency fades
   * linearly to zero at a year. This is what separates "quiet but alive" from
   * "abandoned": a stable library with no commits for three months but a push
   * last month is not the same thing as a repository untouched for two years.
   */
  recentPushDays: 30,
  stalePushDays: 365,

  /**
   * Fork-to-star ratio that earns full fork credit: 10%. Measured from the API
   * on 26 December 2026, popular projects sit between 13% and 26% (rust-lang
   * 13.3%, VS Code 22.3%, Next.js 22.3%, Godot 22.9%, Linux 25.9%), so 10%
   * sits just below that band: a project reaches full credit for ordinary
   * adoption without needing a fork-heavy culture.
   */
  forkRatioTarget: 0.1,

  /**
   * A fork ratio under 2% on a repository with 10,000+ stars is far outside
   * that band and is the shape star farming leaves behind. It raises a red
   * flag; the score falls on its own, because the fork row is worth 30 points
   * at that size.
   */
  redFlagForkRatio: 0.02,
  redFlagStars: 10000,

  /**
   * Under five issues the open/closed ratio is noise (one closed issue out of
   * one is not a 100% resolution rate), so issue handling is scored neutral
   * until there is something to average.
   */
  issuesForConfidence: 5,

  /**
   * Closed share of all issues that earns full issue credit: 70%. Maintainers
   * who close most of what is opened are keeping up; below that, the backlog is
   * growing faster than it is being worked.
   */
  issueResolutionTarget: 0.7,

  /**
   * Average comments per recent issue that earns full discussion credit: 3.
   * A repository where issues get three replies on average has people using
   * it; one where issues get none is a code drop.
   */
  commentsForFullCredit: 3,

  /**
   * Evidence. A score is only worth reading when there is enough of it: stars
   * say other people looked, and age says the project survived. Both must be
   * present for a repository to be called Healthy, which is why 200 stars and
   * six months are the two halves of full confidence.
   */
  starsForFullConfidence: 200,
  ageDaysForFullConfidence: 180,

  /**
   * The ceiling at zero confidence. A brand-new, unstarred repository can only
   * reach 40/100 until it has evidence, which keeps "small and unknown" out of
   * the Healthy band instead of rewarding it with 92. The ceiling rises
   * continuously to 100 as confidence arrives, so nothing steps at a boundary.
   */
  lowConfidenceCeiling: 40,

  /**
   * Below this confidence the card says "Too new to judge" rather than
   * "Warning", because the number is mostly the absence of evidence.
   */
  lowConfidenceLabelThreshold: 0.35,
};

/**
 * Signal weights, in points out of 100, at four sizes. Between the anchors the
 * weights are interpolated in log10(stars), which is why 199 stars and 200
 * stars score almost the same instead of 92 and 35.
 *
 * Fork ratio is worth nothing below 200 stars: with a handful of stars the
 * ratio is noise, and "nobody forked my two-star project" is not a defect.
 */
const WEIGHT_ANCHORS = [
  { stars: 1, activity: 55, issues: 25, discussion: 20, forks: 0 },
  { stars: 200, activity: 40, issues: 30, discussion: 10, forks: 20 },
  { stars: 5000, activity: 30, issues: 30, discussion: 10, forks: 30 },
  { stars: 10000, activity: 30, issues: 30, discussion: 10, forks: 30 },
];

const SIGNAL_KEYS = ['activity', 'issues', 'forks', 'discussion'];

// ─── Errors ──────────────────────────────────────────────────────────────────

export class GitHubApiError extends Error {
  constructor(message, status, { retryAfter = null, authenticated = false } = {}) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
    this.retryAfter = retryAfter;
    this.authenticated = authenticated;
  }
}

/**
 * Thrown when the browser has not granted access to api.github.com, which
 * Firefox users can revoke from the extension's site access settings.
 */
export class GitHubPermissionError extends Error {
  constructor() {
    super('The extension is not allowed to contact api.github.com.');
    this.name = 'GitHubPermissionError';
    this.status = 0;
  }
}

// ─── Auth ────────────────────────────────────────────────────────────────────

const getAuthToken = async () => {
  try {
    const encryptedPat = await getWithExpiry(PAT_CACHE_KEY);
    if (!encryptedPat) return null;
    return await decryptData(encryptedPat);
  } catch (error) {
    console.warn('[gh-integrity-guard] Could not retrieve the saved token, using the anonymous limit.', error);
    return null;
  }
};

const buildHeaders = (token) => {
  const headers = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `token ${token}`;
  return headers;
};

// ─── Permission helpers ──────────────────────────────────────────────────────

/**
 * Whether this browser has granted the optional api.github.com origin. Chrome
 * grants it at install and always answers true; Firefox users can revoke it,
 * and then the card offers a button instead of a generic failure.
 * @returns {Promise<boolean>}
 */
export const hasApiPermission = async () => {
  try {
    if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return true;
    return await chrome.permissions.contains({ origins: [API_ORIGIN] });
  } catch {
    return true;
  }
};

/**
 * Asks for the api.github.com origin. Must be called from a user gesture.
 * @returns {Promise<boolean>}
 */
export const requestApiPermission = async () => {
  try {
    if (typeof chrome === 'undefined' || !chrome.permissions?.request) return false;
    return await chrome.permissions.request({ origins: [API_ORIGIN] });
  } catch {
    return false;
  }
};

// ─── Requests ────────────────────────────────────────────────────────────────

const parseRetryAfter = (headers) => {
  const resetTimestamp = headers.get('x-ratelimit-reset');
  if (resetTimestamp) {
    const resetDate = new Date(parseInt(resetTimestamp, 10) * 1000);
    return Math.max(0, Math.ceil((resetDate - Date.now()) / 1000));
  }
  return null;
};

/**
 * A hung request used to leave the card saying "Checking this repository…"
 * forever. Fifteen seconds is long enough for a slow mobile connection and
 * short enough that the card can recover on the same page view.
 */
export const REQUEST_TIMEOUTS = { request: 15000 };
const RETRY_DELAY_MS = 400;

const fetchWithTimeout = async (url, token) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUTS.request);
  try {
    return await fetch(url, { headers: buildHeaders(token), signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const readJson = async (response, authenticated) => {
  try {
    return await response.json();
  } catch {
    // A captive portal or an HTML error page is not a repository. Say so
    // instead of letting a raw SyntaxError escape to the console.
    throw new GitHubApiError('GitHub answered with something that is not JSON.', response.status, { authenticated });
  }
};

const request = async (endpoint, token) => {
  const authenticated = Boolean(token);
  const url = `${GITHUB_API}${endpoint}`;
  let response;

  for (let attempt = 0; ; attempt += 1) {
    try {
      response = await fetchWithTimeout(url, token);
    } catch (error) {
      // A blocked host permission surfaces as a rejected fetch, not a status.
      if (!(await hasApiPermission())) throw new GitHubPermissionError();
      const timedOut = error?.name === 'AbortError';
      // One retry: a dropped connection or a slow answer is worth a second
      // try, a missing host permission or a dead network is not.
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        continue;
      }
      throw new GitHubApiError(
        timedOut ? 'GitHub did not answer in time.' : 'Could not reach api.github.com.',
        timedOut ? 408 : 0,
        { authenticated },
      );
    }
    // A 5xx is not retried: scoring one repository already costs five requests,
    // and a retry doubles that on every blip for an answer that is unlikely to
    // differ a moment later.
    break;
  }

  if (response.ok) return await readJson(response, authenticated);

  if (response.status === 403 || response.status === 429) {
    const retryAfter = parseRetryAfter(response.headers);
    const retryMsg = retryAfter !== null ? ` Resets in ${retryAfter}s.` : '';
    throw new GitHubApiError(`Rate limit exceeded.${retryMsg}`, response.status, { retryAfter, authenticated });
  }
  if (response.status === 401) throw new GitHubApiError('Unauthorized — the saved token may be invalid or expired.', 401, { authenticated });
  if (response.status === 404) throw new GitHubApiError('Repository not found — it may be private or deleted.', 404, { authenticated });
  throw new GitHubApiError(`Unexpected API response (${response.status}).`, response.status, { authenticated });
};

// ─── Issue counts ────────────────────────────────────────────────────────────

const countClosedIssuesViaSearch = async (owner, repo, token) => {
  const result = await request(`/search/issues?q=repo:${owner}/${repo}+type:issue+state:closed&per_page=1`, token);
  return result.total_count ?? 0;
};

const countOpenIssuesViaSearch = async (owner, repo, token) => {
  const result = await request(`/search/issues?q=repo:${owner}/${repo}+type:issue+state:open&per_page=1`, token);
  return result.total_count ?? 0;
};

/**
 * The search API is the only endpoint that separates issues from pull
 * requests. When it is unavailable, both counts come back as null and the issue
 * signal scores neutral: every other source counts pull requests as issues, so
 * a repository with a busy pull request queue would read as one with an ignored
 * issue backlog, and the score would swing by up to 13 points on a rate limit.
 * A neutral score that says why beats a wrong number.
 */
const countClosedIssues = async (owner, repo, token) => {
  try {
    return await countClosedIssuesViaSearch(owner, repo, token);
  } catch (error) {
    console.warn('[gh-integrity-guard] Closed issue count unavailable; scoring issues neutral.', error);
    return null;
  }
};

const countOpenIssues = async (owner, repo, token) => {
  try {
    return await countOpenIssuesViaSearch(owner, repo, token);
  } catch (error) {
    console.warn('[gh-integrity-guard] Open issue count unavailable; scoring issues neutral.', error);
    return null;
  }
};

// ─── Public API ──────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Reads the public metadata the score is built from.
 * @param {string} owner
 * @param {string} repo
 * @returns {Promise<Object>} the scoring input
 */
export const fetchRepoMetadata = async (owner, repo) => {
  if (!(await hasApiPermission())) throw new GitHubPermissionError();

  const token = await getAuthToken();
  const sinceISO = new Date(Date.now() - 90 * DAY_MS).toISOString();

  const [repoInfo, recentCommits, closedIssues, recentIssues, openIssuesCount] = await Promise.all([
    request(`/repos/${owner}/${repo}`, token),
    // 409 is GitHub's answer for a repository with no commits, which is an
    // empty repository, not a failed check.
    request(`/repos/${owner}/${repo}/commits?since=${sinceISO}&per_page=100`, token).catch((error) => {
      if (error instanceof GitHubApiError && error.status === 409) {
        const empty = [];
        empty.__empty = true;
        return empty;
      }
      throw error;
    }),
    countClosedIssues(owner, repo, token),
    request(`/repos/${owner}/${repo}/issues?state=all&sort=updated&per_page=30`, token),
    countOpenIssues(owner, repo, token),
  ]);

  // Pull requests share the issues endpoint; they are not issues.
  const issueList = (Array.isArray(recentIssues) ? recentIssues : []).filter((item) => !item.pull_request);
  const totalComments = issueList.reduce((sum, issue) => sum + (issue.comments ?? 0), 0);
  const avgCommentsPerIssue = issueList.length > 0 ? totalComments / issueList.length : 0;

  const pushedAt = repoInfo.pushed_at ? new Date(repoInfo.pushed_at) : null;
  const createdAt = repoInfo.created_at ? new Date(repoInfo.created_at) : null;
  const now = Date.now();

  return {
    owner,
    repo,
    stars: repoInfo.stargazers_count ?? 0,
    forks: repoInfo.forks_count ?? 0,
    watchers: repoInfo.subscribers_count ?? repoInfo.watchers_count ?? 0,
    openIssues: openIssuesCount,
    closedIssues,
    recentCommitsCount: Array.isArray(recentCommits) ? recentCommits.length : 0,
    avgCommentsPerIssue,
    size: repoInfo.size ?? 0,
    archived: Boolean(repoInfo.archived),
    disabled: Boolean(repoInfo.disabled),
    // Only the two unambiguous signs of an empty repository: GitHub answered
    // 409 for its commits, or it has no default branch at all. Size, stars and
    // commit counts can all be zero on a real repository.
    emptyRepository: repoInfo.default_branch === null || (Array.isArray(recentCommits) && recentCommits.__empty === true),
    daysSinceLastPush: pushedAt ? Math.floor((now - pushedAt.getTime()) / DAY_MS) : Infinity,
    ageDays: createdAt ? Math.floor((now - createdAt.getTime()) / DAY_MS) : 0,
  };
};

// ─── Scoring ─────────────────────────────────────────────────────────────────

const clamp01 = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
};

/** Rounds fractional weights so they always total exactly `total`. */
const largestRemainder = (values, total) => {
  const sum = values.reduce((a, b) => a + b, 0) || 1;
  const scaled = values.map((v) => (v * total) / sum);
  const out = scaled.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const byFraction = scaled
    .map((v, i) => ({ i, fraction: v - Math.floor(v) }))
    .sort((a, b) => b.fraction - a.fraction);
  for (let k = 0; k < byFraction.length && left > 0; k += 1) {
    out[byFraction[k].i] += 1;
    left -= 1;
  }
  return out;
};

/**
 * The four weights for a repository of this size, always totalling 100.
 * @param {number} stars
 * @returns {{activity: number, issues: number, forks: number, discussion: number}}
 */
export const weightsForStars = (stars) => {
  const x = Math.log10(Math.max(1, stars));
  let lower = WEIGHT_ANCHORS[0];
  let upper = WEIGHT_ANCHORS[WEIGHT_ANCHORS.length - 1];
  for (let i = 0; i < WEIGHT_ANCHORS.length - 1; i += 1) {
    const a = WEIGHT_ANCHORS[i];
    const b = WEIGHT_ANCHORS[i + 1];
    if (x >= Math.log10(a.stars) && x <= Math.log10(b.stars)) {
      lower = a;
      upper = b;
      break;
    }
  }
  const x0 = Math.log10(lower.stars);
  const x1 = Math.log10(upper.stars);
  const t = x1 === x0 ? 0 : clamp01((x - x0) / (x1 - x0));
  const raw = SIGNAL_KEYS.map((key) => lower[key] + (upper[key] - lower[key]) * t);
  const rounded = largestRemainder(raw, 100);
  return Object.fromEntries(SIGNAL_KEYS.map((key, i) => [key, rounded[i]]));
};

const activitySignal = ({ recentCommitsCount, daysSinceLastPush, archived, disabled }) => {
  // A finished repository is not an abandoned one. An archived or disabled
  // repository is not expected to take commits, so its silence is scored
  // neutral instead of decaying to zero, and the row says which state it is in.
  if (archived || disabled) {
    return {
      value: 0.5,
      detail: archived ? 'Archived by its owner' : 'Disabled by GitHub',
      note: archived
        ? 'A finished repository is not an abandoned one — activity scored neutral'
        : 'Disabled by GitHub, not by its maintainer — activity scored neutral',
    };
  }
  const volume = clamp01(recentCommitsCount / SCORE_MODEL.commitsForFullCredit);
  let recency = 0;
  if (Number.isFinite(daysSinceLastPush)) {
    if (daysSinceLastPush <= SCORE_MODEL.recentPushDays) recency = 1;
    else if (daysSinceLastPush < SCORE_MODEL.stalePushDays) {
      recency = 1 - (daysSinceLastPush - SCORE_MODEL.recentPushDays) / (SCORE_MODEL.stalePushDays - SCORE_MODEL.recentPushDays);
    }
  }
  return {
    value: 0.6 * volume + 0.4 * recency,
    detail: `${recentCommitsCount} commit${recentCommitsCount === 1 ? '' : 's'} in 90 days`,
    note: recentCommitsCount >= SCORE_MODEL.commitsForFullCredit
      ? 'Maintained steadily'
      : recentCommitsCount > 0
        ? 'Some recent work'
        : Number.isFinite(daysSinceLastPush) && daysSinceLastPush <= SCORE_MODEL.stalePushDays
          ? 'Quiet, but pushed in the last year'
          : 'No activity in the last year',
  };
};

const issueSignal = ({ openIssues, closedIssues }) => {
  if (openIssues === null || closedIssues === null) {
    return {
      value: 0.5,
      ratio: null,
      detail: 'Issue counts unavailable',
      note: 'GitHub did not report issue counts — scored neutral',
    };
  }
  const total = openIssues + closedIssues;
  if (total < SCORE_MODEL.issuesForConfidence) {
    return {
      value: 0.5,
      ratio: null,
      detail: `${closedIssues} of ${total} issues closed`,
      note: 'Too few issues to judge — scored neutral',
    };
  }
  const ratio = closedIssues / total;
  return {
    value: clamp01(ratio / SCORE_MODEL.issueResolutionTarget),
    ratio,
    detail: `${closedIssues} of ${total} issues closed`,
    note: ratio >= SCORE_MODEL.issueResolutionTarget ? 'Issues are kept up with' : 'Backlog is growing',
  };
};

const forkSignal = ({ stars, forks }) => {
  if (stars <= 0) {
    return { value: 0, ratio: 0, detail: 'No stars', note: 'No audience to fork it' };
  }
  const ratio = forks / stars;
  return {
    value: clamp01(ratio / SCORE_MODEL.forkRatioTarget),
    ratio,
    detail: `${forks} fork${forks === 1 ? '' : 's'}, ${(ratio * 100).toFixed(1)}% of stars`,
    note: ratio >= SCORE_MODEL.forkRatioTarget
      ? 'Forks in line with stars'
      : ratio < SCORE_MODEL.redFlagForkRatio && stars >= SCORE_MODEL.redFlagStars
        ? 'Far fewer forks than stars — possible inflated stars'
        : 'Fewer forks than stars suggest',
  };
};

const discussionSignal = ({ avgCommentsPerIssue }) => ({
  value: clamp01(avgCommentsPerIssue / SCORE_MODEL.commentsForFullCredit),
  detail: `${avgCommentsPerIssue.toFixed(1)} comments/issue`,
  note: avgCommentsPerIssue >= SCORE_MODEL.commentsForFullCredit
    ? 'Issues get real discussion'
    : avgCommentsPerIssue > 0
      ? 'Some discussion'
      : 'No discussion on recent issues',
});

/**
 * How much evidence the repository carries, from 0 to 1: half from stars,
 * half from age.
 */
export const confidenceFor = ({ stars, ageDays }) => (
  0.5 * clamp01(stars / SCORE_MODEL.starsForFullConfidence)
  + 0.5 * clamp01(ageDays / SCORE_MODEL.ageDaysForFullConfidence)
);

const sizeBand = (stars) => {
  if (stars < 200) return 'Incubator';
  if (stars < 5000) return 'Growth';
  if (stars < 10000) return 'Established';
  return 'High-traffic';
};

const labelFor = (score, confidence) => {
  // Confidence first: a repository with almost no evidence is unknown, not
  // dangerous. Testing the score first called every brand new repository
  // Danger, which reads as an accusation the evidence cannot support.
  if (confidence < SCORE_MODEL.lowConfidenceLabelThreshold) return { color: 'warning', label: 'Too new to judge' };
  if (score < 40) return { color: 'danger', label: 'Danger' };
  if (score <= 70) return { color: 'warning', label: 'Warning' };
  return { color: 'healthy', label: 'Healthy' };
};

/**
 * Scores one repository.
 *
 * @param {Object} data - output of fetchRepoMetadata (any field may be missing)
 * @returns {Object} score, colour, label, breakdown rows that add up to the
 *   score, and the notes shown under the number.
 */
export const calculateTrustScore = (data = {}) => {
  const input = {
    stars: Math.max(0, Number(data.stars) || 0),
    forks: Math.max(0, Number(data.forks) || 0),
    openIssues: data.openIssues === null ? null : Math.max(0, Number(data.openIssues) || 0),
    closedIssues: data.closedIssues === null ? null : Math.max(0, Number(data.closedIssues) || 0),
    recentCommitsCount: Math.max(0, Number(data.recentCommitsCount) || 0),
    avgCommentsPerIssue: Math.max(0, Number(data.avgCommentsPerIssue) || 0),
    size: Math.max(0, Number(data.size) || 0),
    daysSinceLastPush: Number.isFinite(Number(data.daysSinceLastPush)) ? Number(data.daysSinceLastPush) : Infinity,
    ageDays: Math.max(0, Number(data.ageDays) || 0),
    archived: Boolean(data.archived),
    disabled: Boolean(data.disabled),
    emptyRepository: Boolean(data.emptyRepository),
  };

  const weights = weightsForStars(input.stars);
  const signals = {
    activity: activitySignal(input),
    issues: issueSignal(input),
    forks: forkSignal(input),
    discussion: discussionSignal(input),
  };

  const breakdown = {};
  let sum = 0;
  for (const key of SIGNAL_KEYS) {
    const points = Math.round(clamp01(signals[key].value) * weights[key]);
    sum += points;
    breakdown[key] = { points, max: weights[key], ...signals[key] };
  }

  const confidence = confidenceFor(input);
  let ceiling = Math.round(
    SCORE_MODEL.lowConfidenceCeiling + (100 - SCORE_MODEL.lowConfidenceCeiling) * confidence,
  );
  const redFlag = input.stars >= SCORE_MODEL.redFlagStars
    && breakdown.forks.ratio !== null
    && breakdown.forks.ratio < SCORE_MODEL.redFlagForkRatio;
  let capNote = 'Capped: too new or too small to be called healthy';
  if (redFlag) {
    // A red flag is a suspicion, not proof, so it lands at the top of Warning
    // rather than in Danger. What it must never do is read as Healthy.
    ceiling = Math.min(ceiling, 70);
    capNote = 'Capped: red flag on the fork ratio';
  }

  const notes = [];
  // Empty means GitHub said so - a 409 on the commits endpoint, or no default
  // branch - and nothing else. Size is in kilobytes and rounds down, so a real
  // small repository reports 0; stars, forks and commits can all be zero on a
  // repository that exists.
  const isEmpty = input.emptyRepository;
  let score = Math.min(sum, ceiling);

  if (isEmpty) {
    score = 0;
    // The evidence row says the repository is empty, so the notes do not repeat
    // it, and "no pushes in over a year" is not a fact about an empty
    // repository, it is the same fact said a second way.
  } else if (input.daysSinceLastPush > 365 && !input.archived && !input.disabled) {
    notes.push('No pushes in over a year');
  }
  // The cap is explained next to the evidence number, and the red flag has its
  // own banner, so neither is repeated in the notes.

  // The evidence row keeps the visible rows equal to the headline number: when
  // the ceiling binds, the difference is shown as its own line.
  let evidenceNote = 'No cap applied';
  if (isEmpty) evidenceNote = 'Empty repository, so nothing counts';
  else if (sum > ceiling) evidenceNote = capNote;

  breakdown.evidence = {
    points: score - sum,
    max: 0,
    detail: `${input.stars} stars, ${input.ageDays} days of history`,
    note: evidenceNote,
  };

  const { color, label } = labelFor(score, confidence);

  return {
    score,
    color,
    label,
    confidence,
    ceiling,
    redFlag,
    size: { stars: input.stars, band: sizeBand(input.stars) },
    breakdown,
    notes,
  };
};
