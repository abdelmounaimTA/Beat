import { useEffect, useState } from 'react';
import { api } from './api.js';
import Dialog from './Dialog.jsx';
import { ago, duration, SUBJECT_NAMES } from './format.js';

const subjectName = (subject) => (subject.startsWith('keyword:') ? 'Your keyword' : SUBJECT_NAMES[subject] ?? subject);

export default function Health({ onClose }) {
  const [feeds, setFeeds] = useState(null);
  const [problem, setProblem] = useState('');
  useEffect(() => { api('health').then(setFeeds, (error) => setProblem(error.message)); }, []);

  const failing = feeds?.filter((f) => f.failing).length;
  const summary = failing ? `${failing} of ${feeds.length} feeds failed their last check. Beat keeps retrying them.` : `All ${feeds?.length} feeds are working.`;
  return (
    <Dialog title="Feed health" onClose={onClose}>
      <p role="status">{problem || (feeds ? summary : 'Checking…')}</p>
      {feeds && (
        <div className="scroll" tabIndex={0} role="region" aria-label="Feeds">
          <table>
            <thead><tr><th scope="col">Feed</th><th scope="col">Last checked</th><th scope="col">Typical delay</th><th scope="col">Last error</th></tr></thead>
            <tbody>
              {feeds.toSorted((a, b) => b.failing - a.failing).map((f) => (
                <tr key={`${f.subject} ${f.name}`} className={f.failing ? 'failing' : ''}>
                  <th scope="row">{f.name}<span>{subjectName(f.subject)}</span></th>
                  <td>{f.lastSuccess ? ago(f.lastSuccess) : 'Not yet'}</td>
                  <td>{f.typicalDelay === null ? 'No new stories yet' : duration(f.typicalDelay)}</td>
                  <td>{f.lastError ? `${f.failing ? 'Failing now: ' : ''}${f.lastError}, ${ago(f.lastErrorAt)}` : 'None'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="quiet">Typical delay runs from the outlet's own publish time to Beat finding the story, so it includes the outlet's wait before updating its feed.</p>
    </Dialog>
  );
}
