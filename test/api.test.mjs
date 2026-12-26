import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchRepoMetadata, GitHubApiError } from '../src/github-service.js';

const repoBody = { stargazers_count: 10, forks_count: 1, size: 10, pushed_at: new Date().toISOString(), created_at: new Date(Date.now() - 400 * 86400000).toISOString(), archived: false, disabled: false };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const stub = (t, handler) => {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  t.after(() => { globalThis.fetch = original; });
};

const route = (overrides = {}) => (url) => {
  const u = String(url);
  for (const [fragment, handler] of Object.entries(overrides)) {
    if (u.includes(fragment)) return handler(u);
  }
  if (u.includes('/commits')) return json([]);
  if (u.includes('state:closed')) return json({ total_count: 3 });
  if (u.includes('state:open')) return json({ total_count: 1 });
  if (u.includes('/issues')) return json([]);
  return json(repoBody);
};

test('a 5xx is retried once and then succeeds', async (t) => {
  let repoCalls = 0;
  stub(t, async (url) => {
    if (String(url).endsWith('/repos/o/r')) {
      repoCalls += 1;
      if (repoCalls === 1) return new Response('server error', { status: 500 });
    }
    return route()(url);
  });
  const data = await fetchRepoMetadata('o', 'r');
  assert.equal(repoCalls, 2);
  assert.equal(data.stars, 10);
});

test('a 404 is not retried', async (t) => {
  let calls = 0;
  stub(t, async (url) => {
    if (String(url).endsWith('/repos/o/r')) calls += 1;
    return new Response('not found', { status: 404 });
  });
  await assert.rejects(fetchRepoMetadata('o', 'r'), (error) => error instanceof GitHubApiError && error.status === 404);
  assert.equal(calls, 1);
});

test('a body that is not JSON fails cleanly instead of throwing a SyntaxError', async (t) => {
  stub(t, async (url) => {
    if (String(url).endsWith('/repos/o/r')) return new Response('<html>captive portal</html>', { status: 200 });
    return route()(url);
  });
  await assert.rejects(fetchRepoMetadata('o', 'r'), (error) => {
    assert.ok(error instanceof GitHubApiError, `got ${error.name}`);
    assert.match(error.message, /not JSON/);
    return true;
  });
});

test('a timeout is reported as a timeout, after one retry', async (t) => {
  let calls = 0;
  stub(t, async (url) => {
    if (String(url).endsWith('/repos/o/r')) calls += 1;
    const error = new Error('aborted');
    error.name = 'AbortError';
    throw error;
  });
  await assert.rejects(fetchRepoMetadata('o', 'r'), (error) => error instanceof GitHubApiError && error.status === 408);
  assert.equal(calls, 2);
});
