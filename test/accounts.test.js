import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/store.js';
import { createApp } from '../src/server.js';
import { signIn } from './helpers.js';

const FEED = { url: 'https://a.com/feed', name: 'A', subject: 'world' };

async function setup(t) {
  const store = openStore(':memory:');
  store.saveArticles(FEED, [{ url: 'https://a.com/1', title: 'Volcano erupts in southern Iceland', summary: '', source: 'A', published: Date.now() }], Date.now(), null);
  const app = createApp({ store, feeds: [FEED] });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.server.closeAllConnections(); app.server.close(); });
  const api = `http://127.0.0.1:${app.server.address().port}/api`;
  const get = async (path, cookie) => { const r = await fetch(api + path, { headers: { cookie } }); return { status: r.status, ...(await r.json()) }; };
  const post = (path, cookie, body = {}) => fetch(api + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { store, app, api, get, post };
}

test('sign up, stay signed in, log out, log back in', async (t) => {
  const { api, get, post } = await setup(t);
  const first = await signIn(api, ' Me@Example.com ');
  assert.equal(first.status, 200);
  assert.match(first.header, /HttpOnly; SameSite=Strict/);
  assert.deepEqual((await get('/session', first.cookie)).data, { email: 'me@example.com' });
  assert.equal((await post('/logout', first.cookie)).status, 200);
  assert.equal((await get('/session', first.cookie)).data, null);
  assert.equal((await get('/feed', first.cookie)).status, 401);
  const again = await signIn(api, 'me@example.com', 'login');
  assert.equal((await get('/feed', again.cookie)).status, 200);
});

test('nothing private is served without an account', async (t) => {
  const { get, post } = await setup(t);
  for (const path of ['/feed', '/health', '/events']) assert.equal((await get(path, '')).status, 401, path);
  for (const path of ['/subjects', '/keywords', '/stories/1/like', '/logout']) assert.equal((await post(path, 'beat_session=' + '0'.repeat(64))).status, 401, path);
});

test('bad sign-ups and wrong passwords are refused, and guessing is limited', async (t) => {
  const { api } = await setup(t);
  assert.equal((await signIn(api, 'not-an-email')).status, 400);
  assert.equal((await signIn(api, 'a@b.co', 'signup', 'short')).status, 400);
  assert.equal((await signIn(api, 'a@b.co', 'signup', 'x'.repeat(201))).status, 400);
  assert.equal((await signIn(api, 'a@b.co')).status, 200);
  assert.equal((await signIn(api, 'A@b.co')).status, 409);
  const wrong = await signIn(api, 'a@b.co', 'login', 'wrong password');
  const unknown = await signIn(api, 'nobody@b.co', 'login');
  assert.deepEqual([wrong.status, unknown.status], [401, 401]);
  assert.equal(wrong.body.error, unknown.body.error); // does not reveal which emails exist
  for (let i = 0; i < 9; i++) assert.equal((await signIn(api, 'a@b.co', 'login', 'wrong password')).status, 401);
  assert.equal((await signIn(api, 'a@b.co', 'login')).status, 429);
});

test('each account has its own taste, and keyword news stays private to its followers', async (t) => {
  const { store, app, api, get, post } = await setup(t);
  const [a, b] = [await signIn(api, 'a@b.co'), await signIn(api, 'b@b.co')];
  const { id } = (await get('/feed', a.cookie)).data.stories[0];
  await post(`/stories/${id}/hide`, a.cookie);
  await post('/keywords', a.cookie, { keyword: 'Nvidia' });
  assert.equal((await get('/feed', a.cookie)).data.stories.length, 0);
  const other = (await get('/feed', b.cookie)).data;
  assert.deepEqual([other.stories.length, other.keywords], [1, []]);
  assert.equal(store.forUser(2).weights().size, 0);
  store.saveArticles({ ...FEED, subject: 'keyword:nvidia' }, [{ url: 'https://a.com/1', title: 'x', summary: '', source: 'A', published: Date.now() }], Date.now(), null);
  assert.doesNotMatch(JSON.stringify(await get('/feed', b.cookie)), /nvidia/i);

  const readers = await Promise.all([a, b].map(async ({ cookie }) => (await fetch(`${api}/events`, { headers: { cookie } })).body.getReader()));
  await Promise.all(readers.map((r) => r.read()));
  app.announce({ subject: 'keyword:nvidia', count: 1 });
  app.announce({ subject: 'world', count: 2 });
  assert.match(Buffer.from((await readers[0].read()).value).toString(), /nvidia/);
  assert.doesNotMatch(Buffer.from((await readers[1].read()).value).toString(), /nvidia/);
  await readers[0].read();
  await post('/logout', a.cookie);
  app.announce({ subject: 'world', count: 1 });
  assert.equal((await readers[0].read()).done, true); // logging out also ends the live updates
});

test('a flood of sign-ups is turned away instead of stalling Beat', async (t) => {
  const { api } = await setup(t);
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => signIn(api, `u${i}@b.co`)));
  assert.deepEqual([...new Set(results.map((r) => r.status))].toSorted(), [200, 429]);
  assert.equal((await signIn(api, 'later@b.co')).status, 200);
});

test('a keyword stays followed while another account uses it with different accented capitals', () => {
  const store = openStore(':memory:');
  store.forUser(1).addKeyword('Émile');
  store.forUser(2).addKeyword('émile');
  store.forUser(1).removeKeyword('Émile');
  assert.equal(store.isFollowed('Émile'), true);
});

test('passwords and session tokens are not stored in readable form', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'beat-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const store = openStore(join(dir, 'b.db'));
  const { token } = await store.accounts.signUp({ email: 'a@b.co', password: 'correct horse' });
  const db = new DatabaseSync(join(dir, 'b.db'));
  const saved = JSON.stringify([db.prepare('SELECT * FROM users').all(), db.prepare('SELECT * FROM sessions').all()]);
  assert.ok(!saved.includes('correct horse') && !saved.includes(token));
  db.close(); store.close();
});

test('taste from before accounts moves to the first account only', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'beat-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, 'old.db');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE stories (id INTEGER PRIMARY KEY, title TEXT NOT NULL, summary TEXT NOT NULL, tokens TEXT NOT NULL, published INTEGER NOT NULL, arrived INTEGER NOT NULL,
      opened INTEGER NOT NULL DEFAULT 0, liked INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0, effects TEXT NOT NULL DEFAULT '{}');
    CREATE TABLE story_subjects (story_id INTEGER NOT NULL REFERENCES stories ON DELETE CASCADE, subject TEXT NOT NULL, PRIMARY KEY (story_id, subject));
    CREATE TABLE weights (key TEXT PRIMARY KEY, value REAL NOT NULL);
    INSERT INTO stories VALUES (1, 'Volcano', '', '["volcano"]', 5, 5, 0, 1, 0, '{"liked":{"word:volcano":0.75}}'), (2, 'Plain', '', '[]', 5, 5, 0, 0, 0, '{}');
    INSERT INTO story_subjects VALUES (1, 'tech'), (2, 'tech');
    INSERT INTO weights VALUES ('picked:tech', 1), ('picked:world', 0), ('word:volcano', 0.75);`);
  old.close();
  openStore(path).close();
  const store = openStore(path); // opening twice must not migrate twice
  await store.accounts.signUp({ email: 'a@b.co', password: 'correct horse' });
  await store.accounts.signUp({ email: 'b@b.co', password: 'correct horse' });
  const me = store.forUser(1);
  assert.deepEqual(me.subjects(), ['tech']);
  assert.deepEqual(me.stories({ since: 0 }).map((s) => s.liked).toSorted(), [0, 1]);
  me.act(1, 'unlike');
  assert.equal(me.weights().get('word:volcano'), 0);
  assert.equal(store.forUser(2).subjects(), null);
  store.close();
});
