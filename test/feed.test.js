import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanText, cleanUrl, tokenize, sameStory } from '../src/text.js';
import { parseArticles, loadFeeds } from '../src/feed.js';

const NOW = Date.parse('2026-12-26T12:00:00Z');
const rss = (items) => `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>${items}</channel></rss>`;
const item = (title, link, date = 'Sat, 26 Dec 2026 11:00:00 GMT', desc = '') =>
  `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate><description>${desc}</description></item>`;

test('cleanText removes markup and decodes entities once', () => {
  assert.equal(cleanText('<p>Fish &amp; chips&#8217;s</p><p>two</p>'), 'Fish & chips’s two');
  assert.equal(cleanText('a<script>alert(1)</script>b'), 'a b');
  assert.equal(cleanText('&amp;lt;b&amp;gt;'), '&lt;b&gt;');
  assert.equal(cleanText('&#99999999;x'), '&#99999999;x');
  assert.equal(cleanText(null), '');
});

test('cleanUrl accepts only http(s) and drops tracking parameters', () => {
  assert.equal(cleanUrl('javascript:alert(1)'), null);
  assert.equal(cleanUrl('nonsense'), null);
  assert.equal(cleanUrl('https://a.com/x?utm_source=rss&id=2&at_medium=RSS#top'), 'https://a.com/x?id=2');
});

test('sameStory groups near-identical headlines and keeps different ones apart', () => {
  const same = (a, b) => sameStory(new Set(tokenize(a)), new Set(tokenize(b)));
  assert.ok(same('Boko Haram kills 56 Chadian soldiers in attack', 'Boko Haram attack kills 56 Chadian soldiers, army says'));
  assert.ok(!same('Apple unveils new iPhone', 'Apple faces new lawsuit over App Store'));
  assert.ok(!same('Fed cuts rates', 'Fed cuts'));
});

test('parseArticles reads RSS, skips unusable items and clamps future dates', () => {
  const xml = rss(
    item('Good', 'https://a.com/1', undefined, '&lt;p&gt;A summary that is long enough.&lt;/p&gt;') +
    item('Bad link', 'javascript:alert(1)') +
    item('Too old', 'https://a.com/2', 'Sat, 05 Dec 2026 11:00:00 GMT') +
    item('Future', 'https://a.com/3', 'Sun, 27 Dec 2026 11:00:00 GMT'));
  const articles = parseArticles(xml, { name: 'A' }, NOW);
  assert.deepEqual(articles.map((a) => a.title), ['Good', 'Future']);
  assert.equal(articles[0].summary, 'A summary that is long enough.');
  assert.equal(articles[0].source, 'A');
  assert.equal(articles[1].published, NOW);
});

test('parseArticles reads Atom', () => {
  const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><entry><title>Hi</title>
    <link href="https://a.com/atom"/><updated>2026-12-26T10:00:00Z</updated></entry></feed>`;
  assert.equal(parseArticles(xml, { name: 'A' }, NOW)[0].url, 'https://a.com/atom');
});

test('Google News items take the outlet name from the headline', () => {
  const [a] = parseArticles(rss(item('Big - bold move - Reuters', 'https://news.google.com/rss/articles/x')), { name: 'G', google: 'q' }, NOW);
  assert.equal(a.title, 'Big - bold move');
  assert.equal(a.source, 'Reuters');
  assert.equal(a.summary, '');
});

test('loadFeeds builds Google search URLs and tags every feed with its subject', () => {
  const [f] = loadFeeds({ tech: [{ name: 'G', google: 'a b' }] });
  assert.equal(f.subject, 'tech');
  assert.match(f.url, /^https:\/\/news\.google\.com\/rss\/search\?q=a\+b\+when%3A1h&/);
  assert.throws(() => loadFeeds({ tech: [{ name: 'x', url: 'file:///etc/passwd' }] }), /x/);
});

test('promo codes and pirate streams from Google News are dropped, real headlines are not', () => {
  const titles = [
    'Polymarket Invite Code SBWIRE: $70 Bonus for NFL - Golfweek',
    'LIVE/FREE: Sunderland vs Everton LIVE On FREE - Steady',
    'TV.UPDATES! Fulham vs Brighton Live Stream Free - Steady',
    'Hostages freed after live talks - Reuters',
    'City ban on free parking goes live - Reuters',
  ];
  const xml = rss(titles.map((t, i) => item(t, `https://news.google.com/${i}`)).join(''));
  assert.deepEqual(parseArticles(xml, { name: 'G', google: 'q' }, NOW).map((a) => a.title),
    ['Hostages freed after live talks', 'City ban on free parking goes live']);
  assert.equal(parseArticles(xml, { name: 'Publisher' }, NOW).length, 5);
});

test('titles keep tags they talk about, and hostile markup is handled quickly', () => {
  const [a, b] = parseArticles(rss(item('The HTML &amp;lt;dialog&amp;gt; element is &lt;em&gt;here&lt;/em&gt;', 'https://a.com/1')
    + item('x', 'https://a.com/2', undefined, '&lt;a'.repeat(200_000))), { name: 'A' }, NOW);
  assert.equal(a.title, 'The HTML <dialog> element is here');
  assert.equal(b.title, 'x');
});

test('hostile feeds are refused or handled in well under a second', () => {
  const started = performance.now();
  assert.throws(() => parseArticles(rss('<item/>'.repeat(90_000)), { name: 'A' }, NOW), /more than/);
  const junk = '&lt;a'.repeat(1200);
  parseArticles(rss(item(junk, 'https://a.com/1', undefined, junk).repeat(150)), { name: 'A' }, NOW);
  assert.ok(performance.now() - started < 1000);
  assert.equal(cleanText('&constructor; text <!-- unclosed'), '&constructor; text');
});
