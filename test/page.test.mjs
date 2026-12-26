import test from 'node:test';
import assert from 'node:assert/strict';
import { readRepoNwo, parseRepoPath, repoCacheKey, splitNwo, REPO_NWO_SELECTOR } from '../src/page.js';

const fakeDoc = (content) => ({
  querySelector(selector) {
    assert.equal(selector, REPO_NWO_SELECTOR);
    return content === null ? null : { getAttribute: () => content };
  },
});

test('reads the repository identity from the meta tag', () => {
  assert.equal(readRepoNwo(fakeDoc('ahmedthebest31/gh-integrity-guard')), 'ahmedthebest31/gh-integrity-guard');
  assert.equal(readRepoNwo(fakeDoc('  vercel/next.js  ')), 'vercel/next.js');
});

test('a page without the meta tag is not a repository page', () => {
  assert.equal(readRepoNwo(fakeDoc(null)), null);
  assert.equal(readRepoNwo(fakeDoc('')), null);
  assert.equal(readRepoNwo(fakeDoc('not-a-repo')), null);
  assert.equal(readRepoNwo(fakeDoc('a/b/c')), null);
});

test('non-repository github.com paths are rejected by the URL fallback', () => {
  for (const path of ['/topics/ai', '/settings/profile', '/sponsors/explore', '/orgs/vercel', '/users/torvalds', '/apps/dependabot', '/', '/notifications']) {
    assert.equal(parseRepoPath(path), null, `${path} should not be treated as a repository`);
  }
});

test('repository URLs still parse', () => {
  assert.equal(parseRepoPath('/ahmedthebest31/gh-integrity-guard'), 'ahmedthebest31/gh-integrity-guard');
  assert.equal(parseRepoPath('/ahmedthebest31/gh-integrity-guard/tree/main/src'), 'ahmedthebest31/gh-integrity-guard');
});

test('cache keys and splitting are stable', () => {
  assert.equal(repoCacheKey('a/b'), 'repo_score_a/b');
  assert.deepEqual(splitNwo('a/b'), { owner: 'a', repo: 'b' });
});
