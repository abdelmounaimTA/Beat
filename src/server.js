import { createServer } from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickDeck } from './deck.js';
import { cleanKeyword, keywordFeed, keywordSubject, MAX_KEYWORDS, tagKeywords } from './keywords.js';
import { rankForYou } from './rank.js';
import { SESSION_LENGTH } from './accounts.js';
import { HttpError } from './errors.js';
import { isAction } from './profile.js';

const FEED_WINDOW = 3 * 24 * 3_600_000;
const MAX_STORIES = 300;
const MAX_BODY = 10_000;
const HEARTBEAT = 25_000;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
};
const DIST = fileURLToPath(new URL('../dist', import.meta.url));
// Only files built by "npm run build" can be served, because each one is listed here at startup.
const PAGES = Object.fromEntries(readdirSync(DIST, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && TYPES[extname(entry.name)])
  .map((entry) => join(entry.parentPath, entry.name))
  .map((path) => [`/${relative(DIST, path)}`.replace(/^\/index\.html$/, '/'), { type: TYPES[extname(path)], body: readFileSync(path) }]));

const COOKIE = 'beat_session';
const readToken = (req) => req.headers.cookie?.match(/(?:^|;\s*)beat_session=([0-9a-f]{64})(?:;|$)/)?.[1];
// shortcut: no "Secure" flag because Beat runs on plain http://localhost; add it if Beat is ever served over HTTPS
const cookie = (token, age) => `${COOKIE}=${token}; Path=/; Max-Age=${age / 1000}; HttpOnly; SameSite=Strict`;

async function readJson(req) {
  // A JSON content type makes browsers ask first, which stops other websites posting here.
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Send JSON');
  let body = '';
  for await (const chunk of req.setEncoding('utf8')) {
    body += chunk;
    if (body.length > MAX_BODY) throw new HttpError(413, 'Request is too large');
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

export function createApp({ store, feeds, follow = () => {}, unfollow = () => {} }) {
  const allSubjects = [...new Set(feeds.map((f) => f.subject))];
  const listeners = new Map(); // open page -> its session

  function readFeed(me, view) {
    const now = Date.now();
    const subjects = me.subjects();
    const keywords = me.keywords();
    const stories = tagKeywords(me.stories({ since: now - FEED_WINDOW }), keywords);
    const ranked = () => rankForYou(stories, me.weights(), now);
    const views = {
      latest: () => stories.filter((s) => !subjects || s.keywords.length || s.subjects.some((subject) => subjects.includes(subject))),
      swipe: () => pickDeck(ranked()),
    };
    const list = Object.hasOwn(views, view) ? views[view]() : ranked();
    // A story's own subjects can name other accounts' keywords, so they stay here.
    return { subjects, allSubjects, keywords, maxKeywords: MAX_KEYWORDS, stories: list.slice(0, MAX_STORIES).map(({ tokens, subjects: privateSubjects, ...s }) => s) };
  }

  function chooseSubjects(me, body) {
    const chosen = body?.subjects;
    if (!Array.isArray(chosen) || !chosen.length || !chosen.every((s) => allSubjects.includes(s))) {
      throw new HttpError(400, 'Pick at least one known subject');
    }
    me.setSubjects(chosen, allSubjects);
  }

  function addKeyword(me, body) {
    const word = cleanKeyword(body?.keyword);
    if (!word) throw new HttpError(400, 'Use 2 to 40 letters or numbers, without quotes, commas or colons');
    if (me.keywords().length >= MAX_KEYWORDS) throw new HttpError(400, `You can follow up to ${MAX_KEYWORDS} keywords. Remove one first`);
    if (!me.addKeyword(word)) throw new HttpError(409, `You already follow ${word}`);
    follow(keywordFeed(word), { backfill: true });
    return me.keywords();
  }

  function removeKeyword(me, body) {
    const word = me.removeKeyword(cleanKeyword(body?.keyword) ?? '');
    if (!word) throw new HttpError(404, 'You do not follow that keyword');
    if (!store.isFollowed(word)) unfollow(keywordFeed(word).url);
    return me.keywords();
  }

  function subscribe(token, res) {
    res.writeHead(200, { ...HEADERS, 'content-type': 'text/event-stream' });
    res.write(': connected\n\n');
    const heartbeat = setInterval(() => res.write(': still here\n\n'), HEARTBEAT);
    listeners.set(res, token);
    res.on('close', () => { clearInterval(heartbeat); listeners.delete(res); });
  }

  async function openSession(res, credentials, method) {
    const { email, token } = await store.accounts[method](credentials);
    res.setHeader('set-cookie', cookie(token, SESSION_LENGTH));
    return { email };
  }

  async function api(req, res, url) {
    if (!url.pathname.startsWith('/api/')) throw new HttpError(404, 'Not found');
    const route = `${req.method} ${url.pathname}`;
    const token = readToken(req);
    const user = store.accounts.userFor(token);
    if (route === 'GET /api/session') return user ? { email: user.email } : null;
    if (route === 'POST /api/signup') return openSession(res, await readJson(req), 'signUp');
    if (route === 'POST /api/login') return openSession(res, await readJson(req), 'logIn');
    if (!user) throw new HttpError(401, 'Log in first');
    const me = store.forUser(user.id);
    if (route === 'POST /api/logout') {
      await readJson(req);
      store.accounts.logOut(token);
      res.setHeader('set-cookie', cookie('', 0));
      return null;
    }
    if (route === 'GET /api/events') return subscribe(token, res);
    if (route === 'GET /api/feed') return readFeed(me, url.searchParams.get('view'));
    if (route === 'GET /api/health') return store.health([...feeds, ...me.keywords().map(keywordFeed)]);
    if (route === 'POST /api/keywords') return addKeyword(me, await readJson(req));
    if (route === 'POST /api/keywords/remove') return removeKeyword(me, await readJson(req));
    if (route === 'POST /api/subjects') return chooseSubjects(me, await readJson(req));
    const [, id, action] = route.match(/^POST \/api\/stories\/(\d{1,15})\/([a-z]+)$/) ?? [];
    if (id && isAction(action)) {
      await readJson(req);
      if (me.act(Number(id), action)) return null;
    }
    throw new HttpError(404, 'Not found');
  }

  async function handle(req, res) {
    const send = (status, type, body) => res.writeHead(status, { ...HEADERS, 'content-type': type }).end(body);
    const sendJson = (status, value) => send(status, 'application/json', JSON.stringify(value));
    try {
      // Refusing other host names stops a website that points its own domain at this computer.
      // Checked apart from the path, because "//localhost/api/feed" would override the host.
      const host = URL.parse(`http://${req.headers.host}`);
      if (!LOCAL_HOSTS.has(host?.hostname)) throw new HttpError(403, 'Open Beat at localhost');
      const url = URL.parse(req.url, host);
      if (!url) throw new HttpError(404, 'Not found');
      const page = req.method === 'GET' && Object.hasOwn(PAGES, url.pathname) && PAGES[url.pathname];
      if (page) return send(200, page.type, page.body);
      const data = await api(req, res, url);
      if (!res.headersSent) sendJson(200, { success: true, data: data ?? null, error: null });
    } catch (error) {
      if (!error.status) console.error(error);
      sendJson(error.status ?? 500, { success: false, data: null, error: error.status ? error.message : 'Something went wrong' });
    }
  }

  return {
    server: createServer(handle),
    announce(news) {
      for (const [res, token] of listeners) {
        const user = store.accounts.userFor(token);
        if (!user) {
          res.end();
          continue;
        }
        // Another account's keywords stay private to it.
        const isMine = !news.subject.startsWith('keyword:') || store.forUser(user.id).keywords().some((word) => keywordSubject(word) === news.subject);
        if (isMine) res.write(`data: ${JSON.stringify(news)}\n\n`);
      }
    },
  };
}
