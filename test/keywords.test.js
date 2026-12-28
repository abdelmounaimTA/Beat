import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/store.js';
import { cleanKeyword, keywordFeed, tagKeywords, MAX_KEYWORDS } from '../src/keywords.js';
import { rankForYou } from '../src/rank.js';
import { pickDeck } from '../src/deck.js';
import { createCrawler } from '../src/crawler.js';
import { createApp } from '../src/server.js';
import { signIn } from './helpers.js';

const NOW = Date.now();
const story = (id, title, over = {}) => ({
  id, title, summary: '', subjects: ['world'], tokens: [], published: NOW, opened: 0, liked: 0,
  articles: [{ source: `S${id}`, title }], ...over,
});

test('cleanKeyword tidies names and refuses anything that could alter the search', () => {
  assert.equal(cleanKeyword('  Real   Madrid '), 'Real Madrid');
  assert.equal(cleanKeyword('AT&T'), 'AT&T');
  assert.equal(cleanKeyword('Pokémon'), 'Pokémon');
  for (const bad of ['', 'x', 'a"b', 'a,b', 'site:x.com', '-nvidia', 'y'.repeat(41), 5, null]) assert.equal(cleanKeyword(bad), null, String(bad));
});

test('tagKeywords matches whole words in any outlet headline or the summary, ignoring case', () => {
  const [a, b, c, d] = tagKeywords([
    story(1, 'NVIDIA beats forecasts'), story(2, 'Said Benrahma scores'), story(3, 'Chip deal', { summary: 'A win for Nvidia.' }),
    story(4, 'Chipmaker soars', { subjects: ['keyword:nvidia'] }),
  ], ['Nvidia', 'AI']);
  assert.deepEqual([a, b, c, d].map((s) => s.keywords), [['Nvidia'], [], ['Nvidia'], ['Nvidia']]);
});

test('stories found only by a removed keyword disappear', () => {
  assert.deepEqual(tagKeywords([story(1, 'Chipmaker soars', { subjects: ['keyword:nvidia'] })], []), []);
});

test('a followed keyword outranks an unpicked subject and wider coverage', () => {
  const list = tagKeywords([
    story(1, 'Big summit', { articles: [{ source: 'A', title: '' }, { source: 'B', title: '' }] }), story(2, 'Nvidia ships chip', { subjects: ['tech'] }),
  ], ['Nvidia']);
  assert.equal(rankForYou(list, new Map([['subject:tech', -1], ['subject:world', 1]]), NOW)[0].id, 2);
});

test('the deck leaves out judged stories and limits each outlet', () => {
  const list = [story(1, 'a', { liked: 1 }), story(2, 'b', { opened: 1 }), ...[3, 4, 5, 6].map((id) => story(id, 'c', { articles: [{ source: 'Same', title: '' }] })), story(7, 'd')];
  assert.deepEqual(pickDeck(list).map((s) => s.id), [3, 4, 7]);
});

test('keywords are kept once, whatever the capitals, and can be removed', () => {
  const store = openStore(':memory:');
  assert.equal(store.forUser(1).addKeyword('Nvidia'), true);
  assert.equal(store.forUser(1).addKeyword('NVIDIA'), false);
  assert.deepEqual(store.forUser(1).keywords(), ['Nvidia']);
  assert.equal(store.forUser(1).removeKeyword('nvidia'), 'Nvidia');
  assert.equal(store.forUser(1).removeKeyword('nvidia'), null);
});

test('the crawler starts and stops keyword searches while running, fetching a day of news first', async () => {
  const store = openStore(':memory:');
  const asked = [];
  const both = Promise.withResolvers();
  const crawler = createCrawler({
    feeds: [], store, minDelay: 5, onNew() {},
    fetchFn: async (url) => {
      asked.push(new URL(url).searchParams.get('q'));
      if (asked.length === 2) both.resolve();
      return new Response('<rss version="2.0"><channel><title>T</title></channel></rss>');
    },
  });
  crawler.start();
  const feed = keywordFeed('Nvidia');
  crawler.follow(feed, { backfill: true });
  await both.promise;
  assert.deepEqual(asked.toSorted(), ['"nvidia" when:1d', '"nvidia" when:1h']);
  crawler.unfollow(feed.url);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(asked.length, 2);
  crawler.stop();
});

test('quickly removing and re-adding a keyword keeps one search going and one catch-up', async () => {
  const asked = [];
  const crawler = createCrawler({
    feeds: [], store: openStore(':memory:'), onNew() {},
    fetchFn: async (url) => {
      asked.push(new URL(url).searchParams.get('q').slice(-2));
      await new Promise((r) => setTimeout(r, 20));
      return new Response('<rss version="2.0"><channel><title>T</title></channel></rss>');
    },
    minDelay: 30, googleMinDelay: 30,
  });
  const feed = keywordFeed('Nvidia');
  for (let i = 0; i < 5; i++) {
    crawler.follow(feed, { backfill: true });
    await new Promise((r) => setTimeout(r, 5));
    if (i < 4) crawler.unfollow(feed.url);
  }
  await new Promise((r) => setTimeout(r, 50));
  asked.length = 0;
  await new Promise((r) => setTimeout(r, 500));
  crawler.stop();
  assert.ok(asked.length > 3 && asked.length <= 11, `one chain polls about every 50 ms, saw ${asked.length}`);
  assert.ok(!asked.includes('1d'));
});

test('keywords over the API: add, refuse, limit, show, remove', async (t) => {
  const store = openStore(':memory:');
  const calls = [];
  const feeds = [{ url: 'https://a.com/f', name: 'A', subject: 'world' }, { url: 'https://a.com/t', name: 'T', subject: 'tech' }];
  store.saveArticles(feeds[1], [{ url: 'https://a.com/1', title: 'Nvidia ships chip', summary: '', source: 'T', published: NOW }], NOW, null);
  const { server } = createApp({ store, feeds, follow: (f) => calls.push(['follow', f.name]), unfollow: (url) => calls.push(['unfollow', url]) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const { cookie } = await signIn(base);
  const send = (path, body) => fetch(base + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const get = async (path) => (await (await fetch(base + path, { headers: { cookie } })).json()).data;
  const read = (view) => get(`/feed?view=${view}`);

  await send('/subjects', { subjects: ['world'] });
  assert.equal((await read('latest')).stories.length, 0);
  assert.equal((await send('/keywords', { keyword: 'a"b' })).status, 400);
  assert.equal((await send('/keywords', { keyword: 'Nvidia' })).status, 200);
  assert.equal((await send('/keywords', { keyword: 'nvidia' })).status, 409);
  const latest = await read('latest'); // followed names show even outside the picked subjects
  assert.deepEqual(latest.stories[0].keywords, ['Nvidia']);
  assert.deepEqual(latest.keywords, ['Nvidia']);
  assert.equal((await read('swipe')).stories.length, 1);
  assert.equal((await get('/health')).length, 3);
  for (let i = 1; i < MAX_KEYWORDS; i++) await send('/keywords', { keyword: `Topic ${i}` });
  assert.equal((await send('/keywords', { keyword: 'One more' })).status, 400);
  assert.equal((await send('/keywords/remove', { keyword: 'Nvidia' })).status, 200);
  assert.equal((await send('/keywords/remove', { keyword: 'Nvidia' })).status, 404);
  assert.deepEqual([calls[0], calls.at(-1)], [['follow', 'Nvidia'], ['unfollow', keywordFeed('Nvidia').url]]);
});
