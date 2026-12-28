import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api } from './api.js';
import Dialog from './Dialog.jsx';
import { SUBJECT_NAMES } from './format.js';

export default function Taste({ data, onClose, onChanged }) {
  const [keywords, setKeywords] = useState(data.keywords);
  const [word, setWord] = useState('');
  const [keywordProblem, setKeywordProblem] = useState('');
  const [subjectProblem, setSubjectProblem] = useState('');
  const hasChanged = useRef(false);
  const isBusy = useRef(false);
  const input = useRef(null);

  async function change(path, keyword) {
    if (isBusy.current) return false;
    isBusy.current = true;
    setKeywordProblem('');
    try {
      setKeywords(await api(path, { keyword }));
      hasChanged.current = true;
      input.current.focus();
      return true;
    } catch (error) {
      setKeywordProblem(error.message);
      return false;
    } finally {
      isBusy.current = false;
    }
  }

  async function add(event) {
    event.preventDefault();
    if (await change('keywords', word)) setWord('');
  }

  async function saveSubjects(event) {
    event.preventDefault();
    const dialog = event.currentTarget.closest('dialog');
    const subjects = new FormData(event.currentTarget).getAll('subject');
    if (!subjects.length) {
      setSubjectProblem('Pick at least one subject.');
      return;
    }
    try {
      await api('subjects', { subjects });
      hasChanged.current = true;
      dialog.close(); // also returns focus to where it was
    } catch (error) {
      setSubjectProblem(error.message);
    }
  }

  return (
    <Dialog title="Your taste" className="taste" onClose={() => { onClose(); if (hasChanged.current) onChanged(); }}>
      <form onSubmit={add}>
        <h3><label htmlFor="keyword">Keywords</label></h3>
        <p className="quiet">Teams, companies, people or places. Beat searches for each one and puts it near the top.</p>
        <div className="keyword-row">
          <input ref={input} id="keyword" value={word} onChange={(event) => setWord(event.target.value)} maxLength={40} placeholder="Real Madrid" autoComplete="off" />
          <button>Add</button>
        </div>
        <p className="error" role="alert">{keywordProblem}</p>
        <ul className="chips" aria-label="Keywords you follow">
          <AnimatePresence initial={false}>
            {keywords.map((k) => (
              <motion.li key={k} layout initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.7, opacity: 0 }}>
                {k}<button type="button" aria-label={`Remove ${k}`} onClick={() => change('keywords/remove', k)}>×</button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
        <p className="quiet">{keywords.length} of {data.maxKeywords} used</p>
      </form>
      <form onSubmit={saveSubjects}>
        <fieldset>
          <legend>Subjects</legend>
          {data.allSubjects.map((id) => (
            <label key={id}><input type="checkbox" name="subject" value={id} defaultChecked={data.subjects?.includes(id)} />{SUBJECT_NAMES[id] ?? id}</label>
          ))}
        </fieldset>
        <p className="error" role="alert">{subjectProblem}</p>
        <button className="primary">Show my feed</button>
      </form>
    </Dialog>
  );
}
