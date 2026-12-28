import { useEffect, useRef, useState } from 'react';
import { react } from './api.js';
import { ago } from './format.js';
import CountUp from './reactbits/CountUp.jsx';
import Magnet from './reactbits/Magnet.jsx';
import Stack from './reactbits/Stack.jsx';

const DECK_SIZE = 12;
const FLIGHT = 350; // lets the last card leave before the next deck appears
const ACTIONS = { right: { does: 'like', undoes: 'unlike' }, left: { does: 'hide', undoes: 'unhide' }, skip: {} };

const deal = (stories, seen) => stories.filter((s) => !seen.has(s.id)).slice(0, DECK_SIZE);

function Card({ story, isSorted }) {
  return (
    <article className={isSorted ? 'card sorted' : 'card'}>
      <span className="stamp more-like" aria-hidden="true">More</span>
      <span className="stamp less-like" aria-hidden="true">Less</span>
      <p className="quiet">{story.articles[0].source}{story.articles.length > 1 && ` and ${story.articles.length - 1} more`}, {ago(story.published)}</p>
      <h2>{story.title}</h2>
      {story.summary && <p className="summary">{story.summary}</p>}
      {story.keywords.length > 0 && <p className="followed">You follow {story.keywords.join(', ')}</p>}
    </article>
  );
}

export default function Swipe({ stories, seen, onProblem, onRefill }) {
  const [deck, setDeck] = useState(() => ({ id: 0, cards: deal(stories, seen), at: 0 }));
  const [last, setLast] = useState(null);
  const [sorted, setSorted] = useState(0);
  const stack = useRef(null);
  const timer = useRef(0);
  const section = useRef(null);
  const hadFocus = useRef(false);
  const noteFocus = () => { hadFocus.current = section.current.contains(document.activeElement); };
  // A new deck replaces the focused element, so keyboard users are put back on it.
  useEffect(() => {
    const active = document.activeElement;
    if (hadFocus.current && (active === document.body || active.disabled)) section.current.querySelector('.stack, .swipe-done button')?.focus();
    hadFocus.current = false;
  }, [deck.id]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const top = deck.cards[deck.at];

  function putBack(story) {
    clearTimeout(timer.current);
    timer.current = 0;
    seen.delete(story.id);
    setLast((now) => (now?.story.id === story.id ? null : now));
    setDeck((now) => ({ id: now.id + 1, cards: [story, ...now.cards.slice(now.at).filter((s) => s.id !== story.id)], at: 0 }));
  }

  function nextDeck() {
    timer.current = 0;
    setDeck((now) => ({ id: now.id + 1, cards: deal(stories, seen), at: 0 }));
  }

  async function judge(index, direction) {
    const story = deck.cards[index];
    if (!story || seen.has(story.id)) return;
    noteFocus();
    seen.add(story.id);
    setLast({ story, direction });
    setDeck((now) => ({ ...now, at: now.at + 1 }));
    if (deck.at + 1 >= deck.cards.length) timer.current = setTimeout(nextDeck, FLIGHT);
    const { does } = ACTIONS[direction];
    if (!does) return;
    try {
      await react(story, does);
      setSorted((n) => n + 1);
    } catch (error) {
      onProblem(error.message);
      putBack(story);
    }
  }

  async function undo() {
    const { story, direction } = last;
    const { undoes } = ACTIONS[direction];
    noteFocus();
    setLast(null); // cleared first, so a double click cannot undo twice
    try {
      if (undoes) {
        await react(story, undoes);
        setSorted((n) => Math.max(0, n - 1));
      }
      putBack(story);
    } catch (error) {
      setLast((now) => now ?? { story, direction });
      onProblem(error.message);
    }
  }

  return (
    <section ref={section} className="swipe" aria-label="Sort stories by taste">
      {top || timer.current ? (
        <>
          <p className="swipe-help">Swipe right for more like this, left for less. Left also hides the story.</p>
          <div className="deck">
            {deck.cards.length > 0 && (
              <Stack key={deck.id} ref={stack} label="Story to sort. Right arrow for more, left arrow for less, up arrow to skip"
                cards={deck.cards.map((story, index) => <Card key={story.id} story={story} isSorted={index < deck.at} />)}
                layout="deck" visible={3} spread={0.45} depth={0.5} radius={24} tilt={14} threshold={110} onSwipe={judge} />
            )}
          </div>
          <p className="sr-only" aria-live="polite">{top?.title}</p>
          <div className="swipe-actions">
            <Magnet padding={40}><button type="button" className="big" disabled={!top} onClick={() => stack.current?.swipe('left')}>Less like this</button></Magnet>
            <button type="button" disabled={!top} onClick={() => stack.current?.swipe('skip')}>Skip</button>
            <Magnet padding={40}><button type="button" className="big primary" disabled={!top} onClick={() => stack.current?.swipe('right')}>More like this</button></Magnet>
          </div>
        </>
      ) : (
        <div className="swipe-done">
          <h2>You're all caught up</h2>
          <p className="quiet">There is nothing left to sort right now.</p>
          <button type="button" className="primary" onClick={onRefill}>Check for more</button>
        </div>
      )}
      <div className="swipe-foot">
        <p><CountUp to={sorted} duration={0.5} /> sorted this visit</p>
        {last && <button type="button" className="link" onClick={undo}>Undo last</button>}
        {top && <a href={top.articles[0].url} target="_blank" rel="noopener noreferrer" onClick={() => react(top, 'open').catch((e) => onProblem(e.message))}>Read this story</a>}
      </div>
    </section>
  );
}
