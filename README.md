# Beat

Never miss a Beat: a local news reader that follows RSS feeds and ranks new stories by your taste.

Needs Node 26 or newer.

```sh
npm install
npm start          # then open http://localhost:4300
npm test           # unit and server tests, with coverage
npm run test:e2e   # full page test, needs Chromium
```

- Add or remove sources in `feeds.json`, then restart. Use `url` for a feed or `google` for a Google News search.
- Your stories and taste are stored in `data/beat.db`. Delete that file to start over.
- Set `PORT` to use another port.
- Google News RSS is licensed for personal, non-commercial use only. Remove those feeds before sharing Beat publicly.
# Beat
