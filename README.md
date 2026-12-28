# Beat

Never miss a Beat: a local news reader that follows RSS feeds and ranks new stories by your taste.

Needs Node 26 or newer.

```sh
npm install
npm start          # builds the page, then open http://localhost:4300
npm test           # unit and server tests, with coverage
npm run test:e2e   # full page test, needs Chromium
```

- Create an account with an email and a password. Each account has its own subjects, keywords and taste. There is no password reset yet.
- **Swipe** sorts stories: right for more like this, left for less.
- **Your taste** holds subjects and up to 10 keywords. Each keyword gets its own Google News search.
- Add or remove sources in `feeds.json`, then restart. Use `url` for a feed or `google` for a Google News search.
- Everything is stored in `data/beat.db`. Deleting that file removes all accounts and stories.
- Set `PORT` to use another port.
- Google News RSS is licensed for personal, non-commercial use only. Remove those feeds and the keyword searches before sharing Beat publicly.
- Animated components in `web/reactbits` come from [React Bits](https://reactbits.dev) (MIT + Commons Clause, see the licence there).
