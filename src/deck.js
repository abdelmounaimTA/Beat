const DECK_SIZE = 60;
const MAX_PER_OUTLET = 2;

// Stories to swipe: ranked ones you have not judged yet, without one outlet filling the deck.
export function pickDeck(ranked) {
  const perOutlet = new Map();
  return ranked.filter((story) => {
    if (story.liked || story.opened) return false;
    const outlet = story.articles[0].source;
    const count = (perOutlet.get(outlet) ?? 0) + 1;
    perOutlet.set(outlet, count);
    return count <= MAX_PER_OUTLET;
  }).slice(0, DECK_SIZE);
}
