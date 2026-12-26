import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchRepoMetadata, GitHubApiError, REQUEST_TIMEOUTS } from '../src/github-service.js';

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

test('a 5xx is not retried, so one failure does not double the cost', async (t) => {
  let repoCalls = 0;
  stub(t, async (url) => {
    if (String(url).endsWith('/repos/o/r')) {
      repoCalls += 1;
      return new Response('server error', { status: 500 });
    }
    return route()(url);
  });
  await assert.rejects(fetchRepoMetadata('o', 'r'), (error) => error instanceof GitHubApiError && error.status === 500);
  assert.equal(repoCalls, 1);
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

test('a request that never answers times out and the card can recover', async (t) => {
  const original = REQUEST_TIMEOUTS.request;
  REQUEST_TIMEOUTS.request = 50;
  let repoCalls = 0;
  stub(t, (url, options) => new Promise((resolve, reject) => {
    if (String(url).endsWith('/repos/o/r')) repoCalls += 1;
    options.signal.addEventListener('abort', () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      reject(error);
    });
  }));
  t.after(() => { REQUEST_TIMEOUTS.request = original; });
  const started = Date.now();
  await assert.rejects(fetchRepoMetadata('o', 'r'), (error) => error instanceof GitHubApiError && error.status === 408);
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 5000, `took ${elapsed}ms, so the timeout did not fire`);
  assert.equal(repoCalls, 2, 'one attempt and one retry');
});

test('a response without a default branch field is not called empty', async (t) => {
  stub(t, route({ '/repos/o/r': () => json({ stargazers_count: 4, forks_count: 0, size: 0, pushed_at: new Date().toISOString(), created_at: new Date(Date.now() - 900 * 86400000).toISOString() }) }));
  const data = await fetchRepoMetadata('o', 'r');
  assert.equal(data.emptyRepository, false);
});

test('a null default branch is an empty repository', async (t) => {
  stub(t, route({ '/repos/o/r': () => json({ stargazers_count: 0, forks_count: 0, size: 0, default_branch: null, created_at: new Date().toISOString() }) }));
  const data = await fetchRepoMetadata('o', 'r');
  assert.equal(data.emptyRepository, true);
});

test('a 409 on the commits endpoint means an empty repository, not a failed check', async (t) => {
  stub(t, async (url) => {
    if (String(url).includes('/commits')) return new Response('{"message":"Git Repository is empty."}', { status: 409 });
    return route()(url);
  });
  const data = await fetchRepoMetadata('o', 'r');
  assert.equal(data.emptyRepository, true);
  assert.equal(data.recentCommitsCount, 0);
  assert.equal(data.stars, 10);
});
