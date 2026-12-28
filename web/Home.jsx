import { useEffect, useRef, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import { api } from './api.js';
import CountUp from './reactbits/CountUp.jsx';
import Feed from './Feed.jsx';
import Health from './Health.jsx';
import Swipe from './Swipe.jsx';
import Taste from './Taste.jsx';

const VIEWS = { foryou: 'For you', latest: 'Latest', swipe: 'Swipe' };

export default function Home({ email, onSignedOut }) {
  const [view, setView] = useState('foryou');
  const [data, setData] = useState(null);
  const [waiting, setWaiting] = useState(0);
  const [hasReconnected, setReconnected] = useState(false);
  const [newSince, setNewSince] = useState(Infinity); // stories that arrived after this are marked as new
  const [problem, setProblem] = useState('');
  const [hasFailed, setFailed] = useState(false);
  const [dialog, setDialog] = useState(null);
  const loadedAt = useRef(null);
  const sortedIds = useRef(new Set()); // sorted or skipped in Swipe since this account signed in
  const latestLoad = useRef(0);
  const shouldFocus = useRef(false); // move focus into the list once the next load is on screen
  const current = useRef({});
  current.current = { data, view };

  async function load(nextView = view, { markNew = false } = {}) {
    const thisLoad = ++latestLoad.current;
    const startedAt = Date.now();
    setWaiting(0); // reset before asking, so stories arriving meanwhile are still announced
    setReconnected(false);
    setFailed(false);
    try {
      const result = await api(`feed?view=${nextView}`);
      if (thisLoad !== latestLoad.current) return; // a newer request took over
      if (markNew && loadedAt.current) setNewSince(loadedAt.current);
      loadedAt.current = startedAt;
      setData({ ...result, view: nextView, loadId: thisLoad });
      setProblem('');
      if (!result.subjects) setDialog('taste');
    } catch (error) {
      if (thisLoad !== latestLoad.current) return;
      shouldFocus.current = false;
      setFailed(true);
      setProblem(error.message);
    }
  }

  useEffect(() => {
    const events = new EventSource('/api/events');
    let hasDropped = false;
    events.onerror = () => { hasDropped = true; };
    events.onopen = () => {
      if (hasDropped) setReconnected(true);
      hasDropped = false;
    };
    events.onmessage = ({ data: message }) => {
      const news = JSON.parse(message);
      const { data: shown, view: openView } = current.current;
      const isFollowed = news.subject.startsWith('keyword:') || !shown?.subjects || shown.subjects.includes(news.subject);
      if (!isFollowed) return;
      if (shown && !shown.stories.length) load(openView);
      else setWaiting((count) => count + news.count);
    };
    load();
    return () => events.close();
  }, []);

  useEffect(() => {
    if (!shouldFocus.current) return;
    shouldFocus.current = false;
    scrollTo({ top: 0 });
    document.querySelector('.story a, .stack, .swipe-done button')?.focus({ preventScroll: true });
  }, [data?.loadId]);

  function open(nextView) {
    if (nextView !== view) setData(null); // the old response no longer matches what was liked or hidden
    setView(nextView);
    load(nextView);
  }

  function loadAndFocus(options) {
    shouldFocus.current = true;
    load(view, options);
  }
  const showNew = () => loadAndFocus({ markNew: true });

  async function logOut() {
    try {
      await api('logout', {});
      onSignedOut();
    } catch (error) {
      setProblem(error.message);
    }
  }

  const isReady = data?.view === view;
  return (
    <MotionConfig reducedMotion="user">
      <header>
        <h1 className="brand">Beat</h1>
        <nav aria-label="Feed">
          {Object.entries(VIEWS).map(([id, name]) => (
            <button key={id} type="button" aria-pressed={view === id} onClick={() => open(id)}>
              {view === id && <motion.span className="marker" layoutId="marker" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
              <span>{name}</span>
            </button>
          ))}
        </nav>
        <div className="tools">
          <button type="button" onClick={() => setDialog('taste')}>Your taste</button>
          <button type="button" onClick={() => setDialog('health')}>Feed health</button>
          <button type="button" onClick={logOut} title={`Signed in as ${email}`}>Log out</button>
        </div>
      </header>

      <main>
        {!isReady && hasFailed && <button type="button" className="primary" onClick={() => loadAndFocus()}>Try again</button>}
        {!isReady && !hasFailed && <p className="quiet" role="status">Loading stories…</p>}
        {isReady && view === 'swipe' && <Swipe key={data.loadId} stories={data.stories} seen={sortedIds.current} onProblem={setProblem} onRefill={() => loadAndFocus()} />}
        {isReady && view !== 'swipe' && <Feed key={data.loadId} stories={data.stories} newSince={newSince} onProblem={setProblem} />}
      </main>

      <div className="notices" role="status">
        {problem && <p className="problem">{problem} <button type="button" className="link" onClick={() => setProblem('')}>Dismiss</button></p>}
        {view !== 'swipe' && waiting > 0 && (
          <motion.button type="button" className="primary" onClick={showNew} initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
            aria-label={`Show ${waiting} new ${waiting === 1 ? 'story' : 'stories'}`}>
            Show <CountUp to={waiting} duration={0.6} /> new {waiting === 1 ? 'story' : 'stories'}
          </motion.button>
        )}
        {view !== 'swipe' && !waiting && hasReconnected && <button type="button" className="primary" onClick={showNew}>Reconnected. Check for new stories</button>}
      </div>

      {dialog === 'taste' && data && <Taste data={data} onClose={() => setDialog(null)} onChanged={() => load(view)} />}
      {dialog === 'health' && <Health onClose={() => setDialog(null)} />}
    </MotionConfig>
  );
}
