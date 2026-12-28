import { googleUrl } from './feed.js';

export const MAX_KEYWORDS = 10; // each one is a Google search every two minutes
const SUBJECT_PREFIX = 'keyword:';
// No quotes, commas, colons or leading minus: those would change the Google search or the stored subject list.
const ALLOWED = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&'’+#-]{1,39}$/u;

export function cleanKeyword(raw) {
  if (typeof raw !== 'string') return null;
  const word = raw.trim().replace(/\s+/g, ' ').normalize('NFC');
  return ALLOWED.test(word) ? word : null;
}

export const keywordSubject = (word) => SUBJECT_PREFIX + word.toLowerCase();

// Built from the lower-case word, so accounts following "Nvidia" and "NVIDIA" share one search.
export function keywordFeed(word) {
  const query = `"${word.toLowerCase()}"`;
  return { name: word, google: query, subject: keywordSubject(word), url: googleUrl(query), backfillUrl: googleUrl(query, '1d') };
}

// Adds the followed keywords each story matches, and drops stories found only by keywords this account does not follow.
export function tagKeywords(stories, words) {
  const patterns = words.map((word) => ({ word, pattern: new RegExp(`(?<![\\p{L}\\p{N}])${RegExp.escape(word)}(?![\\p{L}\\p{N}])`, 'iu') }));
  return stories
    .map((story) => {
      const text = [story.summary, story.title, ...story.articles.map((a) => a.title)].join('\n');
      const keywords = patterns
        .filter(({ word, pattern }) => story.subjects.includes(keywordSubject(word)) || pattern.test(text))
        .map(({ word }) => word);
      return { ...story, keywords };
    })
    .filter((story) => story.keywords.length || story.subjects.some((s) => !s.startsWith(SUBJECT_PREFIX)));
}
