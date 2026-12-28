import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { openStore } from '../src/store.js';
import { createApp } from '../src/server.js';
import { signIn } from './helpers.js';

const FEED = { url: 'https://a.com/feed', name: 'A', subject: 'world' };

async function setup(t) {
  const store = openStore(':memory:');
  store.saveArticles(FEED, [
    { url: 'https://a.com/1', title: 'Volcano erupts in southern Iceland', summary: '', source: 'A', published: Date.now() },
    { url: 'https://a.com/2', title: 'Parliament passes sweeping budget reform', summary: '', source: 'A', published: Date.now() - 1000 },
  ], Date.now(), null);
  const app = createApp({ store, feeds: [FEED] });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.server.closeAllConnections(); app.server.close(); });
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  const { cookie } = await signIn(`${base}/api`);
  const get = (path) => fetch(base + path, { headers: { cookie } });
  const post = (path, body, headers = { 'content-type': 'application/json' }) =>
    fetch(base + path, { method: 'POST', headers: { cookie, ...headers }, body: JSON.stringify(body) });
  return { app, store, base, port, post, get, cookie };
}

test('pick subjects, read the feed, then like and hide', async (t) => {
  const { get, post } = await setup(t);
  const feed = async (view) => (await (await get(`/api/feed?view=${view}`)).json()).data;
  assert.equal((await feed('foryou')).subjects, null);
  assert.equal((await post('/api/subjects', { subjects: ['world'] })).status, 200);
  const { stories, subjects } = await feed('latest');
  assert.deepEqual(subjects, ['world']);
  assert.equal(stories.length, 2);
  assert.equal((await post(`/api/stories/${stories[1].id}/like`, {})).status, 200);
  assert.equal((await feed('foryou')).stories[0].id, stories[1].id);
  await post(`/api/stories/${stories[0].id}/hide`, {});
  assert.equal((await feed('latest')).stories.length, 1);
  assert.equal((await (await get('/api/health')).json()).data.length, 1);
});

test('bad input is refused', async (t) => {
  const { base, post, cookie } = await setup(t);
  assert.equal((await post('/api/subjects', { subjects: ['nope'] })).status, 400);
  assert.equal((await post('/api/subjects', { subjects: [] })).status, 400);
  assert.equal((await post('/api/stories/1/explode', {})).status, 404);
  assert.equal((await post('/api/stories/999/like', {})).status, 404);
  assert.equal((await post('/api/subjects', { x: 'y'.repeat(20_000) })).status, 413);
  assert.equal((await fetch(`${base}/api/subjects`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{' })).status, 400);
  assert.equal((await fetch(`${base}/../package.json`)).status, 404);
});

test('other websites cannot drive the server', async (t) => {
  const { port, post } = await setup(t);
  assert.equal((await post('/api/subjects', { subjects: ['world'] }, { 'content-type': 'text/plain' })).status, 415);
  for (const path of ['/api/feed', '//localhost/api/feed', 'http://localhost/api/feed']) {
    const status = await new Promise((resolve) =>
      request({ port, host: '127.0.0.1', path, headers: { host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); }).end());
    assert.equal(status, 403, path);
  }
});

test('serves the page with a strict content policy', async (t) => {
  const { base } = await setup(t);
  const res = await fetch(base);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
});

test('new stories are pushed to the open page', async (t) => {
  const { app, get } = await setup(t);
  const reader = (await get('/api/events')).body.getReader();
  await reader.read();
  app.announce({ subject: 'world', count: 2 });
  assert.match(Buffer.from((await reader.read()).value).toString(), /data: {"subject":"world","count":2}/);
});
