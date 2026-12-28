import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/store.js';

const NOW = Date.parse('2026-12-26T12:00:00Z');
const HOUR = 3_600_000;
const FEED = { url: 'https://a.com/feed', name: 'A', subject: 'world' };
const art = (n, title, source = 'A', published = NOW - HOUR) =>
  ({ url: `https://a.com/${n}`, title, summary: '', source, published });

test('repeated links are ignored', () => {
  const store = openStore(':memory:');
  const me = store.forUser(1);
  assert.equal(store.saveArticles(FEED, [art(1, 'Volcano erupts in southern Iceland')], NOW, 60_000).stories, 1);
  const again = store.saveArticles(FEED, [art(1, 'Volcano erupts in southern Iceland, updated')], NOW, 60_000);
  assert.deepEqual(again, { articles: 0, stories: 0 });
});

test('near-identical headlines from different outlets become one story', () => {
  const store = openStore(':memory:');
  const me = store.forUser(1);
  store.saveArticles(FEED, [art(1, 'Volcano erupts in southern Iceland')], NOW, null);
  const r = store.saveArticles(FEED, [art(2, 'Volcano erupts in southern Iceland again', 'B')], NOW, null);
  assert.deepEqual(r, { articles: 1, stories: 0 });
  const [story] = me.stories({ since: 0 });
  assert.deepEqual(story.articles.map((a) => a.source), ['A', 'B']);
});

test('one outlet\'s recurring headlines stay separate', () => {
  const store = openStore(':memory:');
  const me = store.forUser(1);
  store.saveArticles(FEED, [art(1, 'Wordle hints answer puzzle December 25'), art(2, 'Wordle hints answer puzzle December 26')], NOW, null);
  assert.equal(me.stories({ since: 0 }).length, 2);
});

test('likes and hides adjust weights once, and can be undone', () => {
  const store = openStore(':memory:');
  const me = store.forUser(1);
  me.setSubjects(['world'], ['world', 'tech']);
  store.saveArticles(FEED, [art(1, 'Volcano erupts in southern Iceland')], NOW, null);
  const { id } = me.stories({ since: 0 })[0];
  const before = me.weights();
  me.act(id, 'like'); me.act(id, 'like');
  const liked = me.weights();
  assert.ok(liked.get('word:volcano') > 0);
  assert.ok(liked.get('source:A') > 0);
  me.act(id, 'unlike');
  assert.equal(me.weights().get('word:volcano'), 0);
  assert.ok(Math.abs(me.weights().get('subject:world') - before.get('subject:world')) < 1e-9);
  me.act(id, 'hide');
  assert.equal(me.stories({ since: 0 }).length, 0);
  assert.ok(me.weights().get('word:volcano') < 0);
  me.act(id, 'unhide');
  assert.equal(me.stories({ since: 0 }).length, 1);
  assert.equal(me.act(9999, 'like'), false);
});

test('subjects are remembered; none before the first pick', () => {
  const store = openStore(':memory:');
  const me = store.forUser(1);
  assert.equal(me.subjects(), null);
  me.setSubjects(['tech'], ['tech', 'world']);
  assert.deepEqual(me.subjects(), ['tech']);
});

test('old stories are pruned but liked ones are kept', () => {
  const store = openStore(':memory:');
  const me = store.forUser(1);
  store.saveArticles(FEED, [art(1, 'Volcano erupts in southern Iceland'), art(2, 'Parliament passes sweeping budget reform')], NOW, null);
  me.act(me.stories({ since: 0 }).find((s) => s.title.startsWith('Volcano')).id, 'like');
  store.prune(NOW + 30 * 24 * HOUR);
  assert.deepEqual(me.stories({ since: 0 }).map((s) => s.title), ['Volcano erupts in southern Iceland']);
});

test('health reports successes, errors and typical delay', () => {
  const store = openStore(':memory:');
  const me = store.forUser(1);
  store.recordPoll(FEED.url, { ok: true, at: NOW, etag: 'e1', lastModified: null });
  store.saveArticles(FEED, [art(1, 'Volcano erupts in southern Iceland', 'A', NOW - 90_000)], NOW, 60_000);
  store.recordPoll(FEED.url, { ok: false, at: NOW + 1, error: 'HTTP 500' });
  const [h] = store.health([FEED]);
  assert.equal(h.lastSuccess, NOW);
  assert.equal(h.lastError, 'HTTP 500');
  assert.equal(h.failing, true);
  assert.equal(h.typicalDelay, 90_000);
  assert.equal(store.feedState(FEED.url).etag, 'e1');
});

test('undo gives back exactly what was applied, even at the limit or after another outlet joins', () => {
  const store = openStore(':memory:');
  const me = store.forUser(1);
  const titles = ['Volcano ash closes airports', 'Volcano tourism booms worldwide', 'Volcano sensors installed offshore',
    'Volcano museum opens doors', 'Volcano researchers win prize'];
  store.saveArticles(FEED, titles.map((t, i) => art(i, t)), NOW, null);
  const all = me.stories({ since: 0 });
  all.slice(0, 4).forEach((s) => me.act(s.id, 'like'));
  store.saveArticles(FEED, [art(20, `${all[4].title}`, 'A')], NOW, null);
  const before = me.weights().get('word:volcano');
  me.act(all[4].id, 'like');
  assert.equal(me.weights().get('word:volcano'), 3);
  store.saveArticles(FEED, [art(21, all[4].title, 'B')], NOW, null);
  me.act(all[4].id, 'unlike');
  assert.equal(me.weights().get('word:volcano'), before);
  assert.equal(me.weights().get('source:B'), undefined);
});

test('a story carried by two subjects belongs to both, by headline or by link', () => {
  const store = openStore(':memory:');
  const me = store.forUser(1);
  const business = { url: 'https://a.com/biz', name: 'B', subject: 'business' };
  store.saveArticles(FEED, [art(1, 'Oil prices surge after pipeline blast'), art(2, 'Central bank surprises markets')], NOW, null);
  store.saveArticles(business, [art(3, 'Oil prices surge after pipeline blast', 'B'), art(2, 'Central bank surprises markets')], NOW, null);
  assert.deepEqual(me.stories({ since: 0 }).map((s) => s.subjects.toSorted()), [['business', 'world'], ['business', 'world']]);
});
