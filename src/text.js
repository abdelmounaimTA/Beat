const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…',
  mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
};
const STOPWORDS = new Set(`a about after again all also amid an and are as at be been before but by can could day did do does
  down during for from get gets had has have he her here his how if in into is it its just may more most new no not now of off
  on one or our out over own say says said she should so some than that the their them then there these they this to today
  up us was we were what when where which while who why will with would year you your`.split(/\s+/));
const SAME_STORY_SIMILARITY = 0.5;
const SAME_STORY_MIN_SHARED = 3;
const MAX_MARKUP = 5000; // the tag patterns below get slow on huge broken input
const MAX_CODE_POINT = 0x10ffff;

function decodeEntity(match, code) {
  if (code[0] !== '#') return Object.hasOwn(ENTITIES, code.toLowerCase()) ? ENTITIES[code.toLowerCase()] : match;
  const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
  return point > 0 && point <= MAX_CODE_POINT ? String.fromCodePoint(point) : match;
}

const tidy = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, decodeEntity).replace(/\s+/g, ' ').trim();

export function cleanText(html) {
  return tidy((html ?? '').slice(0, MAX_MARKUP)
    .replace(/<(script|style)\b[^<>]*>[\s\S]*?(?:<\/\1>|$)/gi, ' ')
    .replace(/<!--[\s\S]*?(?:-->|$)|<\/?[a-z][^<>]*>/gi, ' '));
}

// Headlines may be about markup ("the <dialog> element"), so only formatting tags are removed.
export function cleanTitle(html) {
  return tidy((html ?? '').slice(0, MAX_MARKUP).replace(/<\/?(b|i|u|em|strong|span|sup|sub|cite|br)(\s[^<>]*)?\/?>/gi, ''));
}

export function cleanUrl(raw) {
  const url = URL.parse(raw ?? '');
  if (!url || !['http:', 'https:'].includes(url.protocol)) return null;
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm|at)_/.test(key)) url.searchParams.delete(key);
  }
  url.hash = '';
  return url.href;
}

export function tokenize(title) {
  const words = title.toLowerCase().replace(/[’']s\b/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
  const kept = words
    .filter((w) => !STOPWORDS.has(w) && (w.length > 2 || /^\d+$/.test(w) || w === 'ai'))
    .map((w) => (w.length > 3 ? w.replace(/(?<!s)s$/, '') : w));
  return [...new Set(kept)];
}

export function sameStory(a, b) {
  const shared = a.intersection(b).size;
  return shared >= SAME_STORY_MIN_SHARED && shared / (a.size + b.size - shared) >= SAME_STORY_SIMILARITY;
}
