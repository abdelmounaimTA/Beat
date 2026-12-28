import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/bricolage-grotesque';
import './style.css';
import { api } from './api.js';
import Auth from './Auth.jsx';
import Home from './Home.jsx';

function App() {
  const [session, setSession] = useState(); // undefined while checking, null when signed out
  const [problem, setProblem] = useState('');

  useEffect(() => {
    api('session').then(setSession, (error) => setProblem(error.message));
    const signedOut = () => setSession(null);
    // Another tab may have switched accounts, and the sign-in cookie is shared between tabs.
    const recheck = () => api('session').then(setSession, () => {});
    window.addEventListener('signed-out', signedOut);
    window.addEventListener('focus', recheck);
    return () => {
      window.removeEventListener('signed-out', signedOut);
      window.removeEventListener('focus', recheck);
    };
  }, []);

  if (problem) return <p className="quiet" role="alert">{problem}</p>;
  if (session === undefined) return null;
  return session ? <Home key={session.email} email={session.email} onSignedOut={() => setSession(null)} /> : <Auth onSignedIn={setSession} />;
}

createRoot(document.getElementById('root')).render(<App />);
