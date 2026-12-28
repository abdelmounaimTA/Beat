import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from './errors.js';
import { NO_ACCOUNT } from './schema.js';

export const SESSION_LENGTH = 30 * 24 * 3_600_000;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 200;
const MAX_EMAIL = 254;
const MAX_FAILURES = 10;
const FAILURE_WINDOW = 15 * 60_000;
const MAX_HASHING = 3; // each hash is slow and shares Node's worker threads with feed lookups
const KEY_LENGTH = 64;
const SCRYPT = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const hash = promisify(scrypt);
const digest = (token) => createHash('sha256').update(token).digest('hex');

async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await hash(password, salt, KEY_LENGTH, SCRYPT)).toString('hex')}`;
}

async function isPassword(password, stored) {
  const [salt, key] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(await hash(password, salt, KEY_LENGTH, SCRYPT), key);
}

function readCredentials(body) {
  const { email, password } = body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string') throw new HttpError(400, 'Enter an email and a password');
  const address = email.trim().toLowerCase();
  if (address.length > MAX_EMAIL || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new HttpError(400, 'Enter a valid email address');
  if (password.length > MAX_PASSWORD) throw new HttpError(400, `Use at most ${MAX_PASSWORD} characters for the password`);
  return { email: address, password };
}

export function createAccounts(db, transaction) {
  const sql = {
    byEmail: db.prepare('SELECT id, email, password FROM users WHERE email = ?'),
    add: db.prepare('INSERT OR IGNORE INTO users (email, password, created) VALUES (?, ?, ?)'),
    claimTaste: db.prepare('UPDATE taste SET user_id = ? WHERE user_id = ?'),
    claimReactions: db.prepare('UPDATE reactions SET user_id = ? WHERE user_id = ?'),
    addSession: db.prepare('INSERT INTO sessions VALUES (?, ?, ?)'),
    session: db.prepare('SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ?'),
    endSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    dropExpired: db.prepare('DELETE FROM sessions WHERE expires <= ?'),
  };
  const failures = new Map(); // email -> recent failed attempts
  const decoy = hashPassword(randomBytes(16).toString('hex')); // unknown emails take as long as wrong passwords

  let hashing = 0;
  async function limited(work) {
    if (hashing >= MAX_HASHING) throw new HttpError(429, 'Beat is busy. Try again in a moment');
    hashing++;
    try {
      return await work();
    } finally {
      hashing--;
    }
  }

  function startSession(userId) {
    const token = randomBytes(32).toString('hex');
    sql.dropExpired.run(Date.now());
    sql.addSession.run(digest(token), userId, Date.now() + SESSION_LENGTH);
    return token;
  }

  function countAttempt(email) {
    const now = Date.now();
    for (const [key, entry] of failures) if (entry.until <= now) failures.delete(key);
    const entry = failures.get(email) ?? { count: 0, until: now + FAILURE_WINDOW };
    if (entry.count >= MAX_FAILURES) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes');
    failures.set(email, { ...entry, count: entry.count + 1 });
  }

  async function signUp(body) {
    const { email, password } = readCredentials(body);
    if (password.length < MIN_PASSWORD) throw new HttpError(400, `Use at least ${MIN_PASSWORD} characters for the password`);
    const stored = await limited(() => hashPassword(password));
    const userId = transaction(() => {
      const added = sql.add.run(email, stored, Date.now());
      if (!added.changes) throw new HttpError(409, 'That email already has an account. Log in instead');
      const id = Number(added.lastInsertRowid);
      sql.claimTaste.run(id, NO_ACCOUNT);
      sql.claimReactions.run(id, NO_ACCOUNT);
      return id;
    });
    return { email, token: startSession(userId) };
  }

  async function logIn(body) {
    const { email, password } = readCredentials(body);
    const user = sql.byEmail.get(email);
    const isRight = await limited(async () => {
      countAttempt(email); // counted before the slow check, so parallel guesses cannot slip through
      return isPassword(password, user?.password ?? await decoy);
    });
    if (!user || !isRight) throw new HttpError(401, 'Wrong email or password');
    failures.delete(email);
    return { email, token: startSession(user.id) };
  }

  return {
    signUp, logIn,
    logOut: (token) => sql.endSession.run(digest(token)),
    userFor: (token) => (token ? sql.session.get(digest(token), Date.now()) : undefined),
  };
}
