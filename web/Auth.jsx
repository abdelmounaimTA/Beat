import { useState } from 'react';
import { api } from './api.js';
import BlurText from './reactbits/BlurText.jsx';

const MODES = {
  login: { title: 'Log in', action: 'Log in', other: 'signup', prompt: 'New to Beat?', switchTo: 'Create an account' },
  signup: { title: 'Create your account', action: 'Create account', other: 'login', prompt: 'Already have an account?', switchTo: 'Log in' },
};

export default function Auth({ onSignedIn }) {
  const [mode, setMode] = useState('login');
  const [problem, setProblem] = useState('');
  const [isBusy, setBusy] = useState(false);
  const { title, action, other, prompt, switchTo } = MODES[mode];

  async function submit(event) {
    event.preventDefault();
    const { email, password } = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setProblem('');
    try {
      onSignedIn(await api(mode, { email, password }));
    } catch (error) {
      setProblem(error.message);
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <div className="motto">
        <h1 className="brand">Beat</h1>
        <BlurText text="Never miss a Beat." delay={110} distance={24} />
      </div>
      <form onSubmit={submit}>
        <h2>{title}</h2>
        <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required autoFocus /></label>
        <label>Password
          <input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            minLength={mode === 'signup' ? 8 : undefined} maxLength={200} aria-describedby={mode === 'signup' ? 'password-hint' : undefined} required />
        </label>
        {mode === 'signup' && <p id="password-hint" className="quiet">At least 8 characters. Beat cannot reset it for you yet, so keep it safe.</p>}
        <p className="error" role="alert">{problem}</p>
        <button className="primary" disabled={isBusy}>{action}</button>
        <p className="quiet">{prompt} <button type="button" className="link" onClick={() => { setMode(other); setProblem(''); }}>{switchTo}</button></p>
      </form>
    </main>
  );
}
