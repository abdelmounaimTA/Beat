import { DatabaseSync } from 'node:sqlite';
import { createAccounts } from './accounts.js';
import { createProfiles } from './profile.js';
import { prepareDatabase } from './schema.js';
import { sameStory, tokenize } from './text.js';

const HOUR = 3_600_000;
const GROUP_WINDOW = 48 * HOUR;
const KEEP_FOR = 7 * 24 * HOUR; // must stay above feed.js MAX_AGE, or pruned items would come back
const DELAY_SAMPLE = 50;

const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? null;

export function openStore(path) {
  const db = new DatabaseSync(path);
  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  prepareDatabase(db, transaction);
  const sql = {
    article: db.prepare('SELECT story_id FROM articles WHERE url = ?'),
    addSubject: db.prepare('INSERT OR IGNORE INTO story_subjects VALUES (?, ?)'),
    recent: db.prepare('SELECT s.id, s.tokens, group_concat(a.source, char(10)) AS sources FROM stories s JOIN articles a ON a.story_id = s.id WHERE s.arrived > ? GROUP BY s.id'),
    addStory: db.prepare('INSERT INTO stories (title, summary, tokens, published, arrived) VALUES (?, ?, ?, ?, ?)'),
    addArticle: db.prepare('INSERT INTO articles VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    allKeywords: db.prepare('SELECT min(word) AS word FROM follows GROUP BY word'),
    prune: db.prepare('DELETE FROM stories WHERE arrived < ? AND NOT EXISTS (SELECT 1 FROM reactions WHERE story_id = stories.id AND liked = 1)'),
    poll: db.prepare('SELECT * FROM polls WHERE url = ?'),
    pollOk: db.prepare('INSERT INTO polls (url, etag, last_modified, last_success) VALUES (?, ?, ?, ?) ON CONFLICT (url) DO UPDATE SET etag = excluded.etag, last_modified = excluded.last_modified, last_success = excluded.last_success'),
    pollFail: db.prepare('INSERT INTO polls (url, last_error, last_error_at) VALUES (?, ?, ?) ON CONFLICT (url) DO UPDATE SET last_error = excluded.last_error, last_error_at = excluded.last_error_at'),
    delays: db.prepare('SELECT first_seen - published AS delay, poll_gap FROM articles WHERE feed_url = ? AND poll_gap IS NOT NULL ORDER BY first_seen DESC LIMIT ?'),
  };

  // pollGap is the time since the previous good poll, or null when catching up after a start.
  function saveArticles(feed, articles, now, pollGap) {
    const hasFresh = articles.some((a) => !sql.article.get(a.url));
    const known = !hasFresh ? [] : sql.recent.all(now - GROUP_WINDOW).map((s) => ({
      id: s.id, tokens: new Set(JSON.parse(s.tokens)), sources: new Set(s.sources.split('\n')),
    }));
    let added = 0;
    let created = 0;
    transaction(() => {
      for (const a of articles) {
        const existing = sql.article.get(a.url);
        if (existing) {
          sql.addSubject.run(existing.story_id, feed.subject);
          continue;
        }
        const tokens = new Set(tokenize(a.title));
        // One outlet's recurring headlines ("Hints for December 25/26") are separate stories unless identical.
        const match = known.find((s) => sameStory(s.tokens, tokens)
          && (!s.sources.has(a.source) || s.tokens.symmetricDifference(tokens).size === 0));
        let id = match?.id;
        if (match) {
          match.sources.add(a.source);
        } else {
          const arrived = pollGap === null ? a.published : now;
          id = Number(sql.addStory.run(a.title, a.summary, JSON.stringify([...tokens]), a.published, arrived).lastInsertRowid);
          known.push({ id, tokens, sources: new Set([a.source]) });
          created++;
        }
        sql.addSubject.run(id, feed.subject);
        sql.addArticle.run(a.url, id, feed.url, a.source, a.title, a.published, now, pollGap);
        added++;
      }
    });
    return { articles: added, stories: created };
  }

  function recordPoll(url, { ok, at, etag = null, lastModified = null, error }) {
    if (ok) sql.pollOk.run(url, etag, lastModified, at);
    else sql.pollFail.run(url, error, at);
  }

  function health(feeds) {
    return feeds.map((feed) => {
      const poll = sql.poll.get(feed.url);
      const samples = sql.delays.all(feed.url, DELAY_SAMPLE);
      return {
        name: feed.name, subject: feed.subject,
        lastSuccess: poll?.last_success ?? null,
        lastError: poll?.last_error ?? null,
        lastErrorAt: poll?.last_error_at ?? null,
        failing: (poll?.last_error_at ?? 0) > (poll?.last_success ?? 0),
        typicalDelay: median(samples.map((s) => s.delay)),
        pollGap: median(samples.map((s) => s.poll_gap)),
      };
    });
  }

  return {
    saveArticles, recordPoll, health,
    accounts: createAccounts(db, transaction),
    forUser: createProfiles(db, transaction),
    allKeywords: () => sql.allKeywords.all().map((k) => k.word),
    isFollowed: (word) => sql.allKeywords.all().some((k) => k.word.toLowerCase() === word.toLowerCase()), // SQLite only folds plain letters
    prune: (now) => sql.prune.run(now - KEEP_FOR),
    feedState: (url) => sql.poll.get(url),
    close: () => db.close(),
  };
}
