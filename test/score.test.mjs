import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateTrustScore, weightsForStars, confidenceFor, SCORE_MODEL } from '../src/github-service.js';

const base = {
  stars: 0, forks: 0, openIssues: 0, closedIssues: 0, recentCommitsCount: 0,
  avgCommentsPerIssue: 0, size: 0, daysSinceLastPush: 0, ageDays: 0,
};

const score = (overrides) => calculateTrustScore({ ...base, ...overrides });

const sumRows = (result) => Object.values(result.breakdown).reduce((total, row) => total + row.points, 0);

test('weights always total 100 and never go negative', () => {
  for (const stars of [0, 1, 50, 199, 200, 999, 5000, 9999, 10000, 250000]) {
    const w = weightsForStars(stars);
    const total = w.activity + w.issues + w.forks + w.discussion;
    assert.equal(total, 100, `weights at ${stars} stars total ${total}`);
    for (const value of Object.values(w)) assert.ok(value >= 0);
  }
});

test('the breakdown adds up to the headline score', () => {
  const cases = [
    { stars: 0, size: 0 },
    { stars: 30, size: 200, recentCommitsCount: 4, daysSinceLastPush: 2, ageDays: 10 },
    { stars: 250, forks: 25, size: 500, recentCommitsCount: 20, daysSinceLastPush: 5, ageDays: 600, openIssues: 4, closedIssues: 16, avgCommentsPerIssue: 2 },
    { stars: 60000, forks: 120, size: 900, recentCommitsCount: 40, daysSinceLastPush: 1, ageDays: 3000, openIssues: 90, closedIssues: 900, avgCommentsPerIssue: 4 },
  ];
  for (const input of cases) {
    const result = score(input);
    assert.equal(sumRows(result), result.score, `rows must equal score for ${JSON.stringify(input)}`);
  }
});

test('there is no cliff at the 200 star boundary', () => {
  const shared = { size: 600, recentCommitsCount: 14, daysSinceLastPush: 12, ageDays: 500, openIssues: 3, closedIssues: 17, avgCommentsPerIssue: 1 };
  let previous = null;
  for (let stars = 150; stars <= 250; stars += 1) {
    const result = score({ ...shared, stars, forks: Math.round(stars * 0.08) });
    if (previous !== null) {
      assert.ok(Math.abs(result.score - previous) <= 3, `score jumped ${previous} -> ${result.score} at ${stars} stars`);
    }
    previous = result.score;
  }
});

test('a small, unknown repository is never called healthy', () => {
  const brandNew = score({ stars: 0, size: 40, recentCommitsCount: 6, daysSinceLastPush: 1, ageDays: 4 });
  assert.ok(brandNew.score <= SCORE_MODEL.lowConfidenceCeiling + 5, `new repo scored ${brandNew.score}`);
  assert.equal(brandNew.label, 'Too new to judge');
  assert.notEqual(brandNew.color, 'healthy');

  const unstarred = score({ stars: 0, size: 400, recentCommitsCount: 30, daysSinceLastPush: 1, ageDays: 1200, openIssues: 1, closedIssues: 9, avgCommentsPerIssue: 2 });
  assert.ok(unstarred.score <= 70, `unstarred repo scored ${unstarred.score}`);
  assert.notEqual(unstarred.label, 'Healthy');
});

test('a repository with no evidence is unknown, not dangerous', () => {
  const empty = score({});
  assert.equal(empty.label, 'Too new to judge');
  assert.notEqual(empty.color, 'danger');
});

test('a dead but established repository lands in Danger', () => {

  const abandoned = score({ stars: 0, size: 900, daysSinceLastPush: 900, ageDays: 1500 });
  assert.equal(abandoned.color, 'danger');
  assert.ok(abandoned.notes.some((note) => /empty|no pushes/i.test(note)));
});

test('a repository that reports 0 KB is not treated as empty', () => {
  const result = score({
    size: 0, stars: 300, forks: 30, recentCommitsCount: 20,
    daysSinceLastPush: 2, ageDays: 400, openIssues: 2, closedIssues: 18, avgCommentsPerIssue: 2,
  });
  assert.ok(result.score > 0, `0 KB repository scored ${result.score}`);
  assert.ok(!result.notes.some((note) => /empty/i.test(note)));
});

test('a repository GitHub reports as empty scores zero and says so once', () => {
  const result = score({ size: 0, emptyRepository: true });
  assert.equal(result.score, 0);
  assert.match(result.breakdown.evidence.note, /empty repository/i);
  assert.ok(!result.notes.some((note) => /empty/i.test(note)), 'the notes must not repeat it');
  assert.ok(!result.notes.some((note) => /no pushes/i.test(note)), 'an empty repository has no pushes to report');

  // Zero size, zero stars, zero forks, no issues and no commits is not proof
  // of an empty repository, and must not be treated as one.
  const quiet = score({ size: 0, stars: 0, forks: 0, openIssues: 0, closedIssues: 0, recentCommitsCount: 0, ageDays: 900 });
  assert.ok(!quiet.notes.some((note) => /empty/i.test(note)));
});

test('an established, maintained repository can reach Healthy', () => {
  const result = score({
    stars: 12000, forks: 1800, size: 900, recentCommitsCount: 40,
    daysSinceLastPush: 1, ageDays: 2500, openIssues: 40, closedIssues: 260, avgCommentsPerIssue: 3,
  });
  assert.equal(result.label, 'Healthy');
  assert.ok(result.score >= 85, `healthy repo scored ${result.score}`);
  assert.equal(result.redFlag, false);
});

test('an archived repository is not scored as abandoned', () => {
  const shared = { stars: 8000, forks: 900, size: 900, recentCommitsCount: 0, daysSinceLastPush: 900, ageDays: 3000, openIssues: 10, closedIssues: 200, avgCommentsPerIssue: 3 };
  const live = score(shared);
  const archived = score({ ...shared, archived: true });
  const disabled = score({ ...shared, disabled: true });
  assert.ok(archived.score > live.score, `archived ${archived.score} against live ${live.score}`);
  assert.equal(archived.breakdown.activity.points, Math.round(0.5 * weightsForStars(8000).activity));
  assert.equal(disabled.breakdown.activity.points, archived.breakdown.activity.points);
  assert.ok(!archived.notes.some((note) => /no pushes/i.test(note)));
  assert.match(archived.breakdown.activity.note, /finished|archived/i);
});

test('a red flag never reads as Healthy', () => {
  const farmed = score({
    stars: 50000, forks: 100, size: 900, recentCommitsCount: 50,
    daysSinceLastPush: 1, ageDays: 2000, openIssues: 100, closedIssues: 900, avgCommentsPerIssue: 5,
  });
  assert.equal(farmed.redFlag, true);
  assert.notEqual(farmed.label, 'Healthy');
  assert.ok(farmed.score <= 70);
});

test('missing and non-numeric fields do not throw', () => {
  const result = calculateTrustScore({ stars: undefined, forks: null, daysSinceLastPush: undefined });
  assert.ok(Number.isFinite(result.score));
  assert.ok(result.breakdown.activity);
});

test('unreadable issue counts score neutral instead of a PR-inflated guess', () => {
  const shared = { stars: 500, forks: 50, size: 800, recentCommitsCount: 30, daysSinceLastPush: 1, ageDays: 800, avgCommentsPerIssue: 3 };
  const known = score({ ...shared, openIssues: 10, closedIssues: 90 });
  const unknown = score({ ...shared, openIssues: null, closedIssues: null });
  const weight = weightsForStars(500).issues;
  assert.equal(unknown.breakdown.issues.points, Math.round(0.5 * weight));
  assert.equal(unknown.breakdown.issues.ratio, null);
  assert.match(unknown.breakdown.issues.note, /neutral/i);
  assert.ok(Math.abs(unknown.score - known.score) <= 15, `neutral ${unknown.score} against ${known.score}`);
  assert.equal(sumRows(unknown), unknown.score);
});

test('more commits never lowers the score for the same repository', () => {
  const shared = { stars: 800, forks: 80, size: 700, daysSinceLastPush: 10, ageDays: 900, openIssues: 5, closedIssues: 25, avgCommentsPerIssue: 1 };
  let previous = -1;
  for (const commits of [0, 5, 15, 30, 60]) {
    const result = score({ ...shared, recentCommitsCount: commits });
    assert.ok(result.score >= previous, `score fell from ${previous} to ${result.score} at ${commits} commits`);
    previous = result.score;
  }
});

test('confidence is continuous and bounded', () => {
  assert.equal(confidenceFor({ stars: 0, ageDays: 0 }), 0);
  assert.equal(confidenceFor({ stars: 500, ageDays: 400 }), 1);
  const mid = confidenceFor({ stars: 100, ageDays: 90 });
  assert.ok(mid > 0 && mid < 1);
});
