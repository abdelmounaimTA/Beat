import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/store.js';
import { nextDelay, pollFeed, createCrawler } from '../src/crawler.js';

const FEED = { url: 'https://a.com/feed', name: 'A', subject: 'world' };
const xml = (...titles) => `<rss version="2.0"><channel><title>T</title>${titles.map((t) =>
  `<item><title>${t}</title><link>https://a.com/${encodeURIComponent(t)}</link></item>`).join('')}</channel></rss>`;
const reply = (body, init) => async () => new Response(body, init);

test('nextDelay speeds up on news, slows when quiet, backs off on errors', () => {
  const min = 60_000;
  assert.equal(nextDelay({ ok: true, isActive: true, previous: 600_000, min }), 60_000);
  assert.equal(nextDelay({ ok: true, isActive: false, previous: 60_000, min }), 90_000);
  assert.equal(nextDelay({ ok: true, isActive: false, previous: 590_000, min }), 600_000);
  assert.equal(nextDelay({ ok: false, failures: 1, min }), 120_000);
  assert.equal(nextDelay({ ok: false, failures: 20, min }), 3_600_000);
  assert.equal(nextDelay({ ok: false, failures: 1, retryAfter: 900_000, min }), 900_000);
});

test('pollFeed saves stories and sends the ETag back next time', async () => {
  const store = openStore(':memory:');
  const r = await pollFeed(FEED, { store, fetchFn: reply(xml('One small step'), { headers: { etag: 'v1' } }) });
  assert.equal(r.stories, 1);
  let sent;
  const again = await pollFeed(FEED, { store, fetchFn: async (_, o) => { sent = o.headers; return new Response(null, { status: 304 }); } });
  assert.equal(sent['if-none-match'], 'v1');
  assert.deepEqual([again.ok, again.stories], [true, 0]);
});

test('pollFeed records failures without throwing', async () => {
  const store = openStore(':memory:');
  const limited = await pollFeed(FEED, { store, fetchFn: reply('', { status: 429, headers: { 'retry-after': '120' } }) });
  assert.deepEqual([limited.ok, limited.retryAfter], [false, 120_000]);
  assert.equal(store.health([FEED])[0].lastError, 'HTTP 429');
  assert.equal((await pollFeed(FEED, { store, fetchFn: reply('<html>') })).ok, false);
  assert.equal((await pollFeed(FEED, { store, fetchFn: async () => { throw new Error('offline'); } })).ok, false);
  assert.equal((await pollFeed(FEED, { store, maxBytes: 10, fetchFn: reply(xml('Too large to accept')) })).ok, false);
  assert.match(store.health([FEED])[0].lastError, /larger/);
});

test('the crawler announces new stories on every pass, and stops', async () => {
  const store = openStore(':memory:');
  const titles = ['First headline of today'];
  const news = [];
  const found = Promise.withResolvers();
  const crawler = createCrawler({
    feeds: [FEED], store, minDelay: 5, onNew: (n) => { news.push(n); if (news.length === 2) found.resolve(); },
    fetchFn: async () => new Response(xml(...titles)),
  });
  crawler.start();
  setTimeout(() => titles.push('Completely separate breaking event'), 30);
  await found.promise;
  assert.deepEqual(news, [{ subject: 'world', count: 1 }, { subject: 'world', count: 1 }]);
  crawler.stop();
});

test('a database failure is logged and the feed is polled again', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const store = openStore(':memory:');
  const recovered = Promise.withResolvers();
  let broken = true;
  const flaky = {
    ...store,
    prune() { throw new Error('database is locked'); },
    recordPoll(...args) {
      if (broken) { broken = false; throw new Error('database is locked'); }
      store.recordPoll(...args);
      recovered.resolve();
    },
    saveArticles(...args) { if (broken) throw new Error('database is locked'); return store.saveArticles(...args); },
  };
  const crawler = createCrawler({ feeds: [FEED], store: flaky, minDelay: 5, onNew() {}, fetchFn: async () => new Response(xml('Some headline')) });
  crawler.start();
  await recovered.promise;
  crawler.stop();
  assert.equal(logged.mock.callCount(), 2);
});
