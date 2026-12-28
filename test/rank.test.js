import test from 'node:test';
import assert from 'node:assert/strict';
import { rankForYou } from '../src/rank.js';

const NOW = 1_000_000_000_000;
const story = (id, over = {}) => ({
  id, subjects: ['tech'], tokens: ['t' + id], published: NOW, opened: 0, liked: 0,
  articles: [{ source: 'A' }], ...over,
});
const ids = (list) => list.map((s) => s.id);

test('fresher stories rank higher when taste is equal', () => {
  assert.deepEqual(ids(rankForYou([story(1, { published: NOW - 9e6 }), story(2)], new Map(), NOW)), [2, 1]);
});

test('liked words, sources and subjects lift a story; hidden ones sink it', () => {
  const list = [story(1), story(2, { tokens: ['volcano'] }), story(3, { articles: [{ source: 'Bad' }] })];
  assert.deepEqual(ids(rankForYou(list, new Map([['word:volcano', 1], ['source:Bad', -1]]), NOW)), [2, 1, 3]);
});

test('wider coverage lifts a story and an opened one drops', () => {
  const list = [story(1, { opened: 1 }), story(2), story(3, { articles: [{ source: 'A' }, { source: 'B' }] })];
  assert.deepEqual(ids(rankForYou(list, new Map(), NOW)), [3, 2, 1]);
});

test('one slot in ten goes outside the usual taste, with nothing lost or repeated', () => {
  const list = [...Array(30)].map((_, i) => story(i, { subjects: [i < 20 ? 'tech' : 'world'] }));
  const ranked = rankForYou(list, new Map([['subject:tech', 1], ['subject:world', -1]]), NOW);
  assert.equal(ranked[9].subjects[0], 'world');
  assert.equal(ranked[9].explore, true);
  assert.equal(ranked.slice(0, 20).filter((s) => s.explore).length, 2);
  assert.equal(new Set(ids(ranked)).size, 30);
});

test('a story repeated a huge number of times does not break ranking', () => {
  assert.equal(rankForYou([story(1, { articles: Array(200_000).fill({ source: 'A' }) })], new Map(), NOW).length, 1);
});

test('an opened story drops below unread ones even though opening it taught Beat its words', () => {
  const list = [story(1, { opened: 1, tokens: ['nvidia', 'chip', 'bill', 'export', 'china', 'risk', 'asml', 'trade'] }), story(2, { published: NOW - 4 * 3_600_000 })];
  const learned = new Map(list[0].tokens.map((word) => [`word:${word}`, 0.25]));
  assert.deepEqual(ids(rankForYou(list, learned, NOW)), [2, 1]);
});
