import { chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { loadFeeds } from './feed.js';
import { openStore } from './store.js';
import { keywordFeed } from './keywords.js';
import { createCrawler } from './crawler.js';
import { createApp } from './server.js';

const PORT = Number(process.env.PORT ?? 4300);
const root = new URL('../', import.meta.url);
const dataDir = new URL('data/', root);
mkdirSync(dataDir, { recursive: true });
chmodSync(dataDir, 0o700); // accounts and taste are only for the person running Beat

const feeds = loadFeeds(JSON.parse(readFileSync(new URL('feeds.json', root), 'utf8')));
const store = openStore(process.env.BEAT_DB ?? new URL('beat.db', dataDir));
const { server, announce } = createApp({
  store, feeds,
  follow: (feed, options) => crawler.follow(feed, options),
  unfollow: (url) => crawler.unfollow(url),
});
const crawler = createCrawler({ feeds: [...feeds, ...store.allKeywords().map(keywordFeed)], store, onNew: announce });

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is busy. Try: PORT=${PORT + 1} npm start` : error);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Beat is following ${feeds.length} feeds at http://localhost:${PORT}`);
  crawler.start();
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    crawler.stop();
    server.closeAllConnections();
    server.close(() => { store.close(); process.exit(0); });
  });
}
