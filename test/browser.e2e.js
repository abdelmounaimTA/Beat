// Runs the whole page in Chromium. Set CHROMIUM if yours is not at /usr/bin/chromium.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { openStore } from '../src/store.js';
import { createApp } from '../src/server.js';

const feeds = ['tech', 'world'].map((subject) => ({ url: `https://a.com/${subject}`, name: subject, subject }));
const article = (n, title, age = 0) =>
  ({ url: `https://a.com/${n}`, title, summary: '', source: `Outlet ${n}`, published: Date.now() - age * 60_000 });

async function open(t, articles) {
  const store = openStore(':memory:');
  store.saveArticles(feeds[1], articles, Date.now(), null);
  const { server, announce } = createApp({ store, feeds });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/Content Security Policy|React/.test(m.text())) errors.push(m.text()); });
  const button = (name, options) => page.getByRole('button', { name, ...options });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await button('Create an account').click();
  await page.getByLabel('Email').fill('me@example.com');
  await page.getByLabel('Password').fill('correct horse');
  await button('Create account').click();
  await page.locator('dialog.taste').waitFor();
  return { store, announce, page, button, errors };
}
const pickWorld = async ({ page, button }) => {
  await page.getByLabel('World and politics').check();
  await button('Show my feed').click();
  await page.locator('dialog.taste').waitFor({ state: 'detached' });
};
const headlines = (page) => page.locator('.story h2').allTextContents();

test('sign up, pick subjects, like, hide, undo, live news, log out and in', { concurrency: true }, async (t) => {
  const ctx = await open(t, [
    article(1, '<img src=x onerror=alert(1)> Parliament passes budget', 1), article(2, 'Volcano erupts in southern Iceland', 200),
  ]);
  const { store, announce, page, button, errors } = ctx;
  await button('Show my feed').click();
  await page.getByText('Pick at least one subject.').waitFor();
  await pickWorld(ctx);
  assert.match((await headlines(page))[0], /^<img.*Parliament/); // feed markup is shown as text, never run

  await button('Like: Volcano').click();
  await button('Like: Volcano', { pressed: true }).waitFor();
  await page.reload();
  await page.locator('.story').first().waitFor();
  assert.match((await headlines(page))[0], /Volcano/); // still signed in, and the like moved it to the top

  await button('Hide: Volcano').click();
  await button('Undo').click();
  await button('Hide: Volcano').waitFor();

  await button('Latest').click();
  await page.locator('.story').first().waitFor();
  store.saveArticles(feeds[1], [article(3, 'Rescue teams reach stranded climbers')], Date.now(), 60_000);
  announce({ subject: 'world', count: 1 });
  await button('Show 1 new story').click();
  await page.locator('.story.new', { hasText: 'Rescue teams' }).waitFor();
  assert.equal(await page.locator('.story.new').count(), 1);

  await page.route('**/api/feed*', (route) => route.abort());
  await button('For you').click();
  await button('Try again').waitFor();
  await page.unroute('**/api/feed*');
  await button('Try again').click();
  await page.waitForFunction(() => document.activeElement.matches('.story a'));

  await button('Feed health').click();
  await page.locator('dialog tbody tr').nth(1).waitFor();
  await button('Close').click();
  await button('Log out').click();
  await page.getByLabel('Email').fill('me@example.com');
  await page.getByLabel('Password').fill('wrong password');
  await button('Log in').click();
  await page.getByText('Wrong email or password').waitFor();
  await page.getByLabel('Password').fill('correct horse');
  await button('Log in').click();
  await page.locator('.story').first().waitFor();
  assert.deepEqual(errors, []);
});

test('follow a keyword, then sort stories by swiping, buttons and keys', { concurrency: true }, async (t) => {
  const ctx = await open(t, [
    article(1, 'Parliament passes sweeping budget', 1), article(2, 'Volcano erupts in southern Iceland', 5),
    article(3, 'Nvidia opens research campus', 300), article(4, 'Rescue teams reach stranded climbers', 9),
  ]);
  const { store, page, button, errors } = ctx;
  await page.getByLabel('Keywords', { exact: true }).fill('nvidia');
  await button('Add').click();
  await button('Remove nvidia').waitFor();
  await pickWorld(ctx);
  assert.match((await headlines(page))[0], /Nvidia/); // five hours old, but followed
  await page.getByText('You follow nvidia').first().waitFor();

  await button('Swipe').click();
  const top = page.locator('.stack-card[data-top]');
  await top.waitFor();
  await page.waitForTimeout(500); // let the deck settle before dragging
  const box = await top.boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 200, y, { steps: 8 });
  await page.mouse.up();
  const me = store.forUser(1);
  const state = (id) => me.stories({ since: 0 }).find((s) => s.title.startsWith(id));
  await page.getByText('1 sorted').first().waitFor();
  assert.equal(state('Nvidia').liked, 1);

  const second = await top.locator('h2').textContent();
  await button('Less like this').click();
  await page.getByText('2 sorted').first().waitFor();
  assert.equal(state(second), undefined); // hidden from the feed
  await button('Undo last').click();
  await top.locator('h2', { hasText: second }).waitFor();
  assert.equal(state(second).hidden ?? 0, 0);

  await page.waitForTimeout(500);
  await page.getByRole('group', { name: /Story to sort/ }).focus();
  await page.keyboard.press('Control+ArrowLeft'); // browser shortcuts must not sort a story
  await page.keyboard.press('ArrowRight');
  await page.getByText('2 sorted').first().waitFor();
  assert.equal(state(second).liked, 1);
  await page.waitForTimeout(500);
  await page.keyboard.press('ArrowUp'); // focus is still on the deck
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.stack-card').filter({ has: page.locator('.sorted') }).locator('visible=true').count(), 0);
  await page.keyboard.press('ArrowUp');
  await page.getByText("You're all caught up").waitFor();
  await page.waitForFunction(() => document.activeElement.textContent === 'Check for more');
  assert.deepEqual(errors, []);
});
