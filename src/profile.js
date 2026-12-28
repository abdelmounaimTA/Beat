const MAX_WEIGHT = 3;
const LEARN = { subject: 0.05, source: 0.15, word: 0.25 };
const ACTIONS = {
  open: { column: 'opened', value: 1, signal: 1 },
  like: { column: 'liked', value: 1, signal: 3 },
  unlike: { column: 'liked', value: 0 },
  hide: { column: 'hidden', value: 1, signal: -3 },
  unhide: { column: 'hidden', value: 0 },
};
export const isAction = (name) => Object.hasOwn(ACTIONS, name);
const clamp = (value) => Math.max(-MAX_WEIGHT, Math.min(MAX_WEIGHT, value));

// Everything that belongs to one account: subjects, keywords, taste and reactions to stories.
export function createProfiles(db, transaction) {
  const VISIBLE = 'FROM stories s LEFT JOIN reactions r ON r.story_id = s.id AND r.user_id = ? WHERE s.arrived > ? AND coalesce(r.hidden, 0) = 0';
  const sql = {
    stories: db.prepare(`SELECT s.*, coalesce(r.opened, 0) AS opened, coalesce(r.liked, 0) AS liked,
      (SELECT group_concat(subject) FROM story_subjects WHERE story_id = s.id) AS subjects ${VISIBLE} ORDER BY s.arrived DESC, s.published DESC`),
    articles: db.prepare(`SELECT a.story_id, a.url, a.source, a.title FROM articles a WHERE a.story_id IN (SELECT s.id ${VISIBLE}) ORDER BY a.first_seen, a.rowid`),
    story: db.prepare('SELECT id, tokens FROM stories WHERE id = ?'),
    subjectsOf: db.prepare('SELECT subject FROM story_subjects WHERE story_id = ?'),
    sources: db.prepare('SELECT DISTINCT source FROM articles WHERE story_id = ?'),
    reaction: db.prepare('SELECT * FROM reactions WHERE user_id = ? AND story_id = ?'),
    addReaction: db.prepare('INSERT OR IGNORE INTO reactions (user_id, story_id) VALUES (?, ?)'),
    taste: db.prepare('SELECT key, value FROM taste WHERE user_id = ?'),
    weight: db.prepare('SELECT value FROM taste WHERE user_id = ? AND key = ?'),
    setWeight: db.prepare('INSERT INTO taste VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value'),
    keywords: db.prepare('SELECT word FROM follows WHERE user_id = ? ORDER BY rowid'),
    addKeyword: db.prepare('INSERT OR IGNORE INTO follows VALUES (?, ?)'),
    removeKeyword: db.prepare('DELETE FROM follows WHERE user_id = ? AND word = ? RETURNING word'),
  };

  return function forUser(userId) {
    const weight = (key) => sql.weight.get(userId, key)?.value;

    function stories({ since }) {
      const articles = Map.groupBy(sql.articles.all(userId, since), (a) => a.story_id);
      return sql.stories.all(userId, since).map((s) => ({
        ...s, tokens: JSON.parse(s.tokens), subjects: s.subjects.split(','),
        articles: (articles.get(s.id) ?? []).map(({ url, source, title }) => ({ url, source, title })),
      }));
    }

    function applyWeights(changes) {
      return Object.fromEntries(Object.entries(changes).map(([key, change]) => {
        const before = weight(key) ?? 0;
        const after = clamp(before + change);
        sql.setWeight.run(userId, key, after);
        return [key, after - before];
      }));
    }

    function lessonsFrom(story, signal) {
      return Object.fromEntries([
        ...sql.subjectsOf.all(story.id).map((s) => [`subject:${s.subject}`, LEARN.subject * signal]),
        ...sql.sources.all(story.id).map((a) => [`source:${a.source}`, LEARN.source * signal]),
        ...JSON.parse(story.tokens).map((word) => [`word:${word}`, LEARN.word * signal]),
      ]);
    }

    function act(id, name) {
      const { column, value, signal } = ACTIONS[name];
      const story = sql.story.get(id);
      if (!story) return false;
      const reaction = sql.reaction.get(userId, id);
      if ((reaction?.[column] ?? 0) === value) return true;
      const effects = JSON.parse(reaction?.effects ?? '{}');
      transaction(() => {
        const changes = value
          ? lessonsFrom(story, signal)
          : Object.fromEntries(Object.entries(effects[column] ?? {}).map(([key, change]) => [key, -change]));
        const applied = applyWeights(changes);
        sql.addReaction.run(userId, id);
        db.prepare(`UPDATE reactions SET ${column} = ?, effects = ? WHERE user_id = ? AND story_id = ?`)
          .run(value, JSON.stringify({ ...effects, [column]: value ? applied : {} }), userId, id);
      });
      return true;
    }

    function setSubjects(chosen, all) {
      transaction(() => {
        for (const subject of all) {
          const isChosen = chosen.includes(subject);
          if (weight(`picked:${subject}`) === Number(isChosen)) continue; // keep what was learned
          sql.setWeight.run(userId, `picked:${subject}`, Number(isChosen));
          sql.setWeight.run(userId, `subject:${subject}`, isChosen ? 1 : -1);
        }
      });
    }

    function subjects() {
      const rows = sql.taste.all(userId).filter((w) => w.key.startsWith('picked:'));
      return rows.length ? rows.filter((w) => w.value).map((w) => w.key.slice('picked:'.length)) : null;
    }

    return {
      stories, act, setSubjects, subjects,
      weights: () => new Map(sql.taste.all(userId).map((w) => [w.key, w.value])),
      keywords: () => sql.keywords.all(userId).map((k) => k.word),
      addKeyword: (word) => sql.addKeyword.run(userId, word).changes > 0,
      removeKeyword: (word) => sql.removeKeyword.get(userId, word)?.word ?? null,
    };
  };
}
