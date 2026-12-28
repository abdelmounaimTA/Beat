import { parseFeed } from '@rowanmanning/feed-parser';
import { cleanText, cleanTitle, cleanUrl } from './text.js';

const MAX_ITEMS = 150;
const MAX_LISTED = 2000; // the parser slows sharply on longer feeds
export const MAX_AGE = 3 * 24 * 3_600_000;
const SUMMARY_LENGTH = 280;
const MIN_SUMMARY_LENGTH = 20; // drops filler such as Hacker News' "Comments"

export const googleUrl = (query, window = '1h') =>
  `https://news.google.com/rss/search?${new URLSearchParams({ q: `${query} when:${window}`, hl: 'en-US', gl: 'US', ceid: 'US:en' })}`;

export function loadFeeds(config) {
  return Object.entries(config).flatMap(([subject, feeds]) => feeds.map((feed) => {
    const url = feed.google ? googleUrl(feed.google) : cleanUrl(feed.url);
    if (!url) throw new Error(`feeds.json: "${feed.name}" needs an http(s) url`);
    return { ...feed, url, subject };
  }));
}

function shorten(text) {
  if (text.length < MIN_SUMMARY_LENGTH) return '';
  return text.length > SUMMARY_LENGTH ? `${text.slice(0, SUMMARY_LENGTH).replace(/\s+\S*$/, '')}…` : text;
}

// Google headlines read "Headline - Outlet", and their descriptions are only link lists.
function describe(item, feed) {
  const title = cleanTitle(item.title);
  if (!feed.google) return { title, source: feed.name, summary: shorten(cleanText(item.description)) };
  const cut = title.lastIndexOf(' - ');
  return cut > 0
    ? { title: title.slice(0, cut), source: title.slice(cut + 3), summary: '' }
    : { title, source: 'Google News', summary: '' };
}

// Google News searches surface betting promos and pirate streams, often repeated by many outlets.
const isSpam = (title) => /\b(promo|invite|referral|bonus) codes?\b|\blive ?streams?\b/i.test(title)
  || /\bLIVE\b.*\bFREE\b|\bFREE\b.*\bLIVE\b/.test(title); // capitals only: "free parking goes live" is news

// shortcut: an item with no date counts as new, so it returns once if its feed still lists it after a week;
// remember pruned links if a feed without dates is added
export function parseArticles(xml, feed, now) {
  if ((xml.match(/<(item|entry)\b/gi)?.length ?? 0) > MAX_LISTED) throw new Error(`Feed lists more than ${MAX_LISTED} items`);
  return parseFeed(xml).items.slice(0, MAX_ITEMS)
    .map((item) => ({
      ...describe(item, feed),
      url: cleanUrl(item.url),
      published: Math.min((item.published ?? item.updated)?.getTime() || now, now),
    }))
    .filter((a) => a.url && a.title && a.published > now - MAX_AGE && !(feed.google && isSpam(a.title)));
}
