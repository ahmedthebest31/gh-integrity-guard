import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBreakdown } from '../src/format.js';
import { calculateTrustScore } from '../src/github-service.js';

const labels = { activity: 'Commits (90d)', issues: 'Issue Health', forks: 'Forks / Stars', discussion: 'Discussion' };

const result = calculateTrustScore({
  stars: 900, forks: 58, size: 2100, recentCommitsCount: 11, daysSinceLastPush: 40,
  ageDays: 700, openIssues: 24, closedIssues: 26, avgCommentsPerIssue: 1,
});

test('the clipboard text carries the headline and every row with its numbers', () => {
  const text = formatBreakdown(result, { nwo: 'ahmedthebest31/gh-integrity-guard', labels });
  assert.match(text, /ahmedthebest31\/gh-integrity-guard/);
  assert.match(text, new RegExp(`Integrity Score: ${result.score}\/100 \\(${result.label}\\)`));
  for (const label of Object.values(labels)) assert.ok(text.includes(`${label}: `), `missing ${label}`);
  assert.match(text, /Commits \(90d\): \d+\/\d+ · 11 commits in 90 days/);
  assert.match(text, /Forks \/ Stars: \d+\/\d+ · 58 forks, 6\.4% of stars/);
  assert.ok(text.split('\n').length >= 6);
});

test('the clipboard text shows the evidence row only when the cap applies', () => {
  const uncapped = formatBreakdown(result, { labels });
  assert.ok(!/^Evidence: /m.test(uncapped));

  const capped = calculateTrustScore({
    stars: 40, forks: 1, size: 300, recentCommitsCount: 40, daysSinceLastPush: 1,
    ageDays: 20, openIssues: 0, closedIssues: 6, avgCommentsPerIssue: 3,
  });
  const text = formatBreakdown(capped, { labels });
  assert.match(text, /^Evidence: -\d+( \(.*\))?$/m);
  assert.ok(!/—/.test(text), 'no em dash in the copied text');
});

test('nothing to copy returns an empty string', () => {
  assert.equal(formatBreakdown(null), '');
  assert.equal(formatBreakdown({ score: 1 }), '');
});

test('copying twice gives the same complete text both times', () => {
  const checked = calculateTrustScore({
    stars: 900, forks: 58, size: 2100, recentCommitsCount: 11, daysSinceLastPush: 40,
    ageDays: 700, openIssues: 24, closedIssues: 26, avgCommentsPerIssue: 1,
  });
  checked.checkedAt = Date.parse('2026-12-26T15:00:00Z');
  const first = formatBreakdown(checked, { nwo: 'owner/repo', labels });
  const second = formatBreakdown(checked, { nwo: 'owner/repo', labels });
  assert.equal(first, second);
  assert.ok(first.length > 100);
  assert.match(first, /Integrity Score: \d+\/100 \(\w+\)/);
  assert.match(first, /Checked: 12\/26\/2026/);
  for (const label of Object.values(labels)) assert.ok(second.includes(label));
});
