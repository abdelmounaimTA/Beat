const HALF_LIFE = 8 * 3_600_000;
const KEYWORD_PULL = 2.5;
const MAX_WORD_PULL = 2;
const COVERAGE_PULL = 0.4;
const OPENED_PENALTY = 0.03; // must outweigh what opening the story itself just taught
const EXPLORE_EVERY = 10;

function taste(story, weights) {
  const weight = (key) => weights.get(key) ?? 0;
  const words = story.tokens.reduce((sum, word) => sum + weight(`word:${word}`), 0);
  const source = story.articles.reduce((best, a) => Math.max(best, weight(`source:${a.source}`)), -Infinity);
  const subject = Math.max(...story.subjects.map((s) => weight(`subject:${s}`)));
  const followed = story.keywords?.length ? KEYWORD_PULL : 0;
  return followed + subject + source + Math.max(-MAX_WORD_PULL, Math.min(MAX_WORD_PULL, words));
}

export function rankForYou(stories, weights, now) {
  const scored = stories.map((story) => {
    const pull = taste(story, weights);
    const news = 0.5 ** ((now - story.published) / HALF_LIFE)
      * (1 + COVERAGE_PULL * Math.log2(story.articles.length))
      * (story.opened ? OPENED_PENALTY : 1);
    return { story, pull, news, score: Math.exp(pull) * news };
  });
  const usual = scored.toSorted((a, b) => b.score - a.score);
  const middle = scored.map((s) => s.pull).toSorted((a, b) => a - b)[Math.floor(scored.length / 2)];
  const unusual = scored.filter((s) => s.pull < middle).sort((a, b) => b.news - a.news);

  const used = new Set();
  const takeFrom = (queue) => {
    while (queue.length && used.has(queue[0])) queue.shift();
    return queue.shift();
  };
  const result = [];
  while (result.length < scored.length) {
    const isExploreSlot = result.length % EXPLORE_EVERY === EXPLORE_EVERY - 1;
    const explored = isExploreSlot ? takeFrom(unusual) : undefined;
    const next = explored ?? takeFrom(usual);
    used.add(next);
    result.push({ ...next.story, explore: Boolean(explored) });
  }
  return result;
}
