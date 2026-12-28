import { useEffect, useRef, useState } from 'react';
import { react } from './api.js';
import { ago } from './format.js';
import AnimatedContent from './reactbits/AnimatedContent.jsx';
import ClickSpark from './reactbits/ClickSpark.jsx';
import SpotlightCard from './reactbits/SpotlightCard.jsx';

const PAGE_SIZE = 40;
const isDark = () => matchMedia('(prefers-color-scheme: dark)').matches;

function StoryLink({ story, article, children, onOpen }) {
  return (
    <a href={article.url} target="_blank" rel="noopener noreferrer" onClick={onOpen} onAuxClick={(event) => event.button === 1 && onOpen()}>
      {children}
    </a>
  );
}

function Outlets({ story, onOpen }) {
  const [first, ...others] = story.articles;
  if (!others.length) return <span>{first.source}</span>;
  return (
    <details>
      <summary>{first.source} and {others.length} more</summary>
      <ul>{story.articles.map((a) => <li key={a.url}><StoryLink story={story} article={a} onOpen={onOpen}>{a.source}</StoryLink> {a.title}</li>)}</ul>
    </details>
  );
}

function StoryRow({ story, isLead, isNew, onProblem }) {
  const [isLiked, setLiked] = useState(Boolean(story.liked));
  const [isHidden, setHidden] = useState(false);
  const [isOpened, setOpened] = useState(Boolean(story.opened));
  const undo = useRef(null);
  const hide = useRef(null);
  const hasToggled = useRef(false);

  useEffect(() => {
    if (hasToggled.current) (isHidden ? undo : hide).current?.focus();
  }, [isHidden]);

  async function send(action, apply) {
    try {
      await react(story, action);
      apply();
    } catch (error) {
      onProblem(error.message);
    }
  }
  const toggleHidden = (next) => send(next ? 'hide' : 'unhide', () => { hasToggled.current = true; setHidden(next); });
  const markOpened = () => send('open', () => setOpened(true));

  if (isHidden) {
    return <p className="hidden-note">Hidden. Beat will show fewer like this. <button ref={undo} type="button" className="link" onClick={() => toggleHidden(false)}>Undo</button></p>;
  }

  const body = (
    <article className={`story${isNew ? ' new' : ''}${isOpened ? ' opened' : ''}`}>
      <p className="when">{isNew && 'New, '}<time dateTime={new Date(story.published).toISOString()}>{ago(story.published)}</time></p>
      <div>
        <h2><StoryLink story={story} article={story.articles[0]} onOpen={markOpened}>{story.title}</StoryLink></h2>
        {story.summary && <p className="summary">{story.summary}</p>}
        <div className="meta">
          <Outlets story={story} onOpen={markOpened} />
          {story.keywords.length > 0 && <span className="followed">You follow {story.keywords.join(', ')}</span>}
          {story.explore && <span>Outside your usual</span>}
          <div className="actions">
            <ClickSpark sparkColor="#e8482c" sparkCount={10} disabled={isLiked} className="spark">
              <button type="button" aria-pressed={isLiked} aria-label={`Like: ${story.title}`}
                onClick={() => send(isLiked ? 'unlike' : 'like', () => setLiked(!isLiked))}>{isLiked ? 'Liked' : 'Like'}</button>
            </ClickSpark>
            <button ref={hide} type="button" aria-label={`Hide: ${story.title}`} onClick={() => toggleHidden(true)}>Hide</button>
          </div>
        </div>
      </div>
    </article>
  );
  return isLead
    ? <SpotlightCard className="lead" theme={isDark() ? 'dark' : 'light'} spotlightColor="var(--beat)" spotlightSize={340} intensity={0.3}>{body}</SpotlightCard>
    : body;
}

export default function Feed({ stories, newSince, onProblem }) {
  const [shown, setShown] = useState(PAGE_SIZE);
  const [, refreshTimes] = useState(0);
  const list = useRef(null);
  const focusFrom = useRef(null);

  useEffect(() => {
    const timer = setInterval(() => refreshTimes((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (focusFrom.current !== null) list.current.children[focusFrom.current]?.querySelector('a')?.focus();
  }, [shown]);

  if (!stories.length) return <p className="quiet" role="status">No stories yet. They will appear here as soon as Beat finds them.</p>;
  return (
    <>
      <ol className="stories" ref={list}>
        {stories.slice(0, shown).map((story, index) => (
          <li key={story.id}>
            <AnimatedContent distance={28} duration={0.55} threshold={0}>
              <StoryRow story={story} isLead={index === 0} isNew={story.arrived >= newSince} onProblem={onProblem} />
            </AnimatedContent>
          </li>
        ))}
      </ol>
      {shown < stories.length && (
        <button type="button" className="more" onClick={() => { focusFrom.current = shown; setShown(shown + PAGE_SIZE); }}>Show more stories</button>
      )}
    </>
  );
}
