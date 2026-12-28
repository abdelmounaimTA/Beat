import { parseArticles } from './feed.js';

const MINUTE = 60_000;
const MAX_QUIET_DELAY = 10 * MINUTE;
const MAX_ERROR_DELAY = 60 * MINUTE;
const GOOGLE_MIN_DELAY = 2 * MINUTE; // Google blocks eager clients, and one block would hit every Google feed
const ACTIVE_WINDOW = 60 * MINUTE;
const PRUNE_EVERY = 6 * 60 * MINUTE;
const CATCH_UP_EVERY = 10 * MINUTE;
const TIMEOUT = 15_000;
const MAX_BYTES = 2 * 1024 * 1024; // the largest feed in feeds.json is about 0.3 MB
const STAGGER = 200;

export function nextDelay({ ok, isActive, previous, failures = 0, retryAfter = 0, min }) {
  if (!ok) return Math.max(retryAfter, Math.min(min * 2 ** failures, MAX_ERROR_DELAY));
  return isActive ? min : Math.min(previous * 1.5, Math.max(min, MAX_QUIET_DELAY));
}

function parseRetryAfter(value, now) {
  if (!value) return 0;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Math.min(Math.max(ms || 0, 0), 24 * MAX_ERROR_DELAY);
}

// shortcut: assumes UTF-8, which every feed in feeds.json uses; read the declared charset if one is added that does not
async function readLimited(response, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > maxBytes) throw new Error(`Feed is larger than ${maxBytes} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function pollFeed(feed, { store, fetchFn = fetch, since = null, maxBytes = MAX_BYTES, signal }) {
  const known = store.feedState(feed.url);
  const headers = { 'user-agent': 'BeatReader/0.1 (personal feed reader)' };
  if (known?.etag) headers['if-none-match'] = known.etag;
  if (known?.last_modified) headers['if-modified-since'] = known.last_modified;
  let retryAfter = 0;
  try {
    const timeout = AbortSignal.timeout(TIMEOUT);
    const response = await fetchFn(feed.url, { headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (response.status === 304) {
      store.recordPoll(feed.url, { ok: true, at: Date.now(), etag: known?.etag, lastModified: known?.last_modified });
      return { ok: true, articles: 0, stories: 0 };
    }
    if (!response.ok) {
      retryAfter = parseRetryAfter(response.headers.get('retry-after'), Date.now());
      await response.body?.cancel();
      throw new Error(`HTTP ${response.status}`);
    }
    const xml = await readLimited(response, maxBytes);
    const now = Date.now();
    const saved = store.saveArticles(feed, parseArticles(xml, feed, now), now, since === null ? null : now - since);
    store.recordPoll(feed.url, {
      ok: true, at: now, etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified'),
    });
    return { ok: true, ...saved };
  } catch (error) {
    if (signal?.aborted) return { ok: false, retryAfter, stories: 0, articles: 0 };
    const message = error.cause?.code ? `${error.message} (${error.cause.code})` : error.message;
    store.recordPoll(feed.url, { ok: false, at: Date.now(), error: message });
    return { ok: false, retryAfter, articles: 0, stories: 0 };
  }
}

export function createCrawler({ feeds, store, onNew, fetchFn, minDelay = MINUTE, googleMinDelay = Math.max(minDelay, GOOGLE_MIN_DELAY) }) {
  const stopping = new AbortController();
  const chains = new Map(); // feed url -> its polling loop
  const caughtUp = new Map(); // feed url -> when its last day of news was fetched
  let pruning;

  function follow(feed, { index = 0, backfill = false } = {}) {
    if (chains.has(feed.url)) return;
    const chain = {};
    chains.set(feed.url, chain);
    const min = feed.google ? googleMinDelay : minDelay;
    let lastGood = null;
    let lastNews = Date.now();
    let failures = 0;
    let delay = min;
    async function poll() {
      const started = Date.now();
      const result = await pollFeed(feed, { store, fetchFn, since: lastGood, signal: stopping.signal });
      if (stopping.signal.aborted) return;
      if (result.articles) lastNews = started;
      if (result.stories) onNew({ subject: feed.subject, count: result.stories });
      if (result.ok) lastGood = started;
      failures = result.ok ? 0 : failures + 1;
      delay = nextDelay({
        ok: result.ok, isActive: started - lastNews < ACTIVE_WINDOW, previous: delay, failures, retryAfter: result.retryAfter, min,
      });
    }
    async function run() {
      try {
        await poll();
      } catch (error) {
        console.error(`${feed.name}: ${error.message}`); // e.g. the database is locked or the disk is full
      }
      // A removed and re-added feed has a new loop, so an old one must not carry on.
      if (!stopping.signal.aborted && chains.get(feed.url) === chain) chain.timer = setTimeout(run, delay);
    }
    chain.timer = setTimeout(run, index * Math.min(STAGGER, minDelay));
    if (backfill && !(Date.now() - caughtUp.get(feed.url) < CATCH_UP_EVERY)) catchUp(feed);
  }

  // The hourly search is often empty for a new keyword, so its last day of news is fetched once.
  async function catchUp(feed) {
    caughtUp.set(feed.url, Date.now());
    try {
      const { stories } = await pollFeed({ ...feed, url: feed.backfillUrl }, { store, fetchFn, signal: stopping.signal });
      if (stories) onNew({ subject: feed.subject, count: stories });
    } catch (error) {
      console.error(`${feed.name}: ${error.message}`);
    }
  }

  function unfollow(url) {
    clearTimeout(chains.get(url)?.timer);
    chains.delete(url);
  }

  function prune() {
    try {
      store.prune(Date.now());
    } catch (error) {
      console.error(`Could not remove old stories: ${error.message}`);
    }
  }

  return {
    follow,
    unfollow,
    start() {
      prune();
      pruning = setInterval(prune, PRUNE_EVERY);
      feeds.forEach((feed, index) => follow(feed, { index }));
    },
    stop() {
      stopping.abort();
      clearInterval(pruning);
      chains.forEach((chain) => clearTimeout(chain.timer));
    },
  };
}
