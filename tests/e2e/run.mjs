/**
 * Browser tests of the main journeys, against a running build.
 *
 * Needs: the Firebase Auth emulator, a disposable database whose name ends in `_e2e`, the app
 * built with VITE_FIREBASE_AUTH_EMULATOR_URL, and Playwright (`npm i --no-save playwright`).
 * See ENVIRONMENT_SETUP.md, "Browser tests".
 *
 *   E2E_BASE_URL=http://localhost:3100 DATABASE_URL=postgres://…/hope_e2e node tests/e2e/run.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import pg from 'pg';

const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3100';
const AUTH = process.env.VITE_FIREBASE_AUTH_EMULATOR_URL ?? 'http://127.0.0.1:9099';
const SHOTS = process.env.E2E_SCREENSHOTS;
assert.match(process.env.DATABASE_URL ?? '', /_e2e(\?|$)/, 'DATABASE_URL must name a database ending in _e2e');
assert.match(AUTH, /127\.0\.0\.1|localhost/, 'Use the local Auth emulator');

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const run = Date.now().toString(36);
const PASSWORD = 'E2e-Passw0rd!';
const phone = `+2567${String(Date.now()).slice(-8)}`;
const identity = (path, body) =>
  fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:${path}?key=e2e`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer owner' },
    body: JSON.stringify(body),
  }).then((r) => r.json());

async function makeStaff(name, slug, role) {
  const email = `${name}-${run}@e2e.test`;
  const made = await identity('signUp', { email, password: PASSWORD, displayName: `${name} tester`, returnSecureToken: true });
  await identity('update', { localId: made.localId, emailVerified: true });
  const { idToken } = await identity('signInWithPassword', { email, password: PASSWORD, returnSecureToken: true });
  const headers = { authorization: `Bearer ${idToken}`, 'content-type': 'application/json' };
  assert.equal((await fetch(`${BASE}/api/auth/me`, { headers })).status, 200);
  await db.query('update users set role_slug = $1, role = $2 where email = $3', [slug, role, email]);
  return { email, headers };
}

const browser = await chromium.launch();
const results = [];
async function test(name, body) {
  const started = Date.now();
  try {
    await body();
    results.push([name, true]);
    console.log(`ok    ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    results.push([name, false]);
    console.log(`FAIL  ${name}\n      ${String(error.message).split('\n').slice(0, 6).join('\n      ')}`);
  }
}

async function open(options = {}) {
  // The policy rightly blocks the local Auth emulator, so it is bypassed except where it is tested.
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, bypassCSP: true, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return { context, page, errors };
}
const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/e2e-${name}.png`, fullPage: true });
const noSideScroll = async (page, where) =>
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `${where} scrolls sideways`);

async function signInStaff(page, email) {
  await page.goto(`${BASE}/portal`);
  await page.fill('#login-email', email);
  await page.fill('#login-pass', PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('#portal-content').waitFor();
}

const [admin, vet, cashier] = await Promise.all([
  makeStaff('admin', 'admin', 'admin'),
  makeStaff('vet', 'veterinarian', 'veterinarian'),
  makeStaff('cashier', 'cashier', 'receptionist'),
]);

async function publicSite() {
  const pages = ['/', '/services', '/services/cattle-healthcare', '/veterinarian', '/shop', '/blog', '/about', '/contact', '/book', '/on-call', '/privacy', '/terms', '/login', '/register'];
  for (const width of [360, 1280]) {
    await test(`public pages load cleanly at ${width}px`, async () => {
      const { context, page, errors } = await open({ viewport: { width, height: 800 }, bypassCSP: false, serviceWorkers: 'block' });
      for (const path of pages) {
        await page.goto(BASE + path);
        await page.locator('h1').first().waitFor();
        assert.equal(await page.locator('h1').count(), 1, `${path} has one h1`);
        await noSideScroll(page, path);
        const unnamed = await page.evaluate(() =>
          [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea')]
            .filter((el) => !(el.textContent?.trim() || el.getAttribute('aria-label') || el.labels?.length || el.querySelector('img[alt]:not([alt=""])')))
            .map((el) => el.outerHTML.slice(0, 120)));
        assert.deepEqual(unnamed, [], `${path} has controls without a name`);
      }
      // This context blocks the service worker so that every page is loaded from the server.
      assert.deepEqual(errors.filter((e) => !e.startsWith('Service worker registration')), []);
      await context.close();
    });
  }
  await test('unknown address shows the not-found page', async () => {
    const { context, page } = await open();
    await page.goto(`${BASE}/no-such-page`);
    await page.getByRole('heading', { name: 'We can’t find that page' }).waitFor();
    await context.close();
  });
  await test('links change page without a reload, and Back works', async () => {
    const { context, page } = await open();
    await page.goto(BASE);
    await page.evaluate(() => (window.stayed = true));
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Services' }).click();
    await page.waitForURL('**/services');
    await page.getByRole('heading', { name: 'Our services' }).waitFor();
    await page.goBack();
    await page.getByRole('heading', { name: /Good care/ }).waitFor();
    assert.equal(await page.evaluate(() => window.stayed), true);
    await context.close();
  });
  await test('a visitor books a visit and the clinic receives it', async () => {
    const { context, page } = await open();
    await page.goto(`${BASE}/book`);
    const date = new Date(Date.now() + (20 + (Date.now() % 300)) * 86_400_000).toISOString().slice(0, 10);
    for (const [id, value] of Object.entries({ name: 'Visitor Tester', phone: '+256700111222', location: 'Abaita Ababiri', 'animal-name': 'Simba', date, desc: 'Limping since yesterday morning' }))
      await page.fill(`#bk-${id}`, value);
    await page.locator('form button[aria-pressed], form button.tabular-nums').first().click();
    await page.locator('form button[type=submit]').first().click();
    const text = await page.getByText(/HVS-[A-Z0-9-]+/).first().innerText();
    const ref = text.match(/HVS-[A-Z0-9-]+/)[0];
    const { rows } = await db.query('select status from appointments where booking_ref = $1', [ref]);
    assert.equal(rows[0]?.status, 'pending');
    await shot(page, 'booked');
    await context.close();
  });
}

async function customerJourney() {
  const customer = await open({ viewport: { width: 390, height: 844 } });
  const clinic = await open();
  const email = `client-${run}@e2e.test`;
  await test('a client registers and must wait for approval', async () => {
    const { page } = customer;
    await page.goto(`${BASE}/register`);
    for (const [id, value] of Object.entries({ fullname: 'Namu Tester', phone, email, location: 'Kitooro', password: PASSWORD, confirm: PASSWORD }))
      await page.fill(`#reg-${id}`, value);
    for (const box of await page.locator('form input[type=checkbox]').all()) await box.check();
    await page.locator('form button[type=submit]').click();
    await page.waitForTimeout(1500);
    await shot(page, 'pending');
    await page.getByText('Waiting for approval').first().waitFor();
    await page.goto(`${BASE}/customer/animals`);
    await page.getByText('Waiting for approval').waitFor();
  });
  await test('the vet approves the account from the portal', async () => {
    const { page } = clinic;
    await signInStaff(page, vet.email);
    await page.getByRole('link', { name: /New accounts/ }).first().click();
    await page.waitForURL('**/portal/customer-approvals');
    await page.getByText('Namu Tester').first().click();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByRole('button', { name: 'Approve account' }).click();
    await assertEventually(async () =>
      (await db.query('select approval_status from customers where email = $1', [email])).rows[0]?.approval_status === 'approved');
  });
  await test('the approved client adds an animal on a phone', async () => {
    const { page } = customer;
    await page.goto(`${BASE}/customer`);
    await page.getByRole('heading', { name: 'Hello, Namu' }).waitFor();
    await shot(page, 'client-home');
    await noSideScroll(page, 'client home');
    await page.getByRole('navigation', { name: 'Client account' }).getByRole('link', { name: 'Animals' }).click();
    await page.getByRole('button', { name: 'Register Animal' }).first().click();
    await page.fill('#ca-name', 'Bingo');
    await page.locator('form button[type=submit]').click();
    await assertEventually(async () =>
      (await db.query("select count(*)::int n from animals a join customers c on c.id = a.customer_id where c.email = $1 and a.tag_or_name = 'Bingo'", [email])).rows[0].n === 1);
    for (const tab of ['appointments', 'finance', 'shop', 'feedback', 'notifications']) {
      await page.goto(`${BASE}/customer/${tab}`);
      await page.locator('main h1, main h2').first().waitFor();
      await noSideScroll(page, `client ${tab}`);
    }
  });
  await test('a pop-up takes the keyboard focus and closes with Escape', async () => {
    const { page } = customer;
    await page.goto(`${BASE}/customer`);
    const opener = page.getByRole('button', { name: 'My details' });
    await opener.click();
    const dialog = page.getByRole('dialog', { name: 'My details' });
    assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement)));
    for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
    assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement)));
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.ok(await opener.evaluate((el) => el === document.activeElement));
  });
  await test('search finds the animal and opens its record', async () => {
    const { page } = clinic;
    await page.getByRole('searchbox', { name: /Search clients/ }).fill('Bingo');
    await page.getByRole('link', { name: /Bingo/ }).first().click();
    await page.waitForURL('**/portal/patients**');
    await page.getByText('Bingo').first().waitFor();
    await shot(page, 'animal');
  });
  await test('a client cannot open the staff portal', async () => {
    await customer.page.goto(`${BASE}/portal/finance`);
    await customer.page.getByRole('heading', { name: 'This area is for clinic staff' }).waitFor();
  });
  await test('no script errors in the client or vet screens', async () => {
    assert.deepEqual([...customer.errors, ...clinic.errors], []);
  });
  await customer.context.close();
  await clinic.context.close();
}

async function assertEventually(check, message = 'condition not reached') {
  for (let i = 0; i < 40; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.fail(message);
}

async function everyModule() {
  const { context, page } = await open({ viewport: { width: 390, height: 844 } });
  let links = [];
  await test('the phone menu lists every screen for an administrator', async () => {
    await signInStaff(page, admin.email);
    await page.getByRole('button', { name: 'Open the menu' }).click();
    links = await page.getByRole('dialog', { name: 'Menu' }).getByRole('navigation').getByRole('link').evaluateAll((all) => all.map((a) => a.getAttribute('href')));
    assert.ok(links.length > 20);
  });
  // Separate tabs of one signed-in browser, so the screens are checked side by side.
  const groups = [0, 1, 2].map((n) => links.filter((_, i) => i % 3 === n));
  await Promise.all(groups.map((group, n) =>
    test(`staff screens open cleanly on a phone (part ${n + 1}, ${group.length} screens)`, async () => {
      const tab = await context.newPage();
      const errors = [];
      tab.on('pageerror', (e) => errors.push(e.message));
      tab.on('console', (m) => m.type() === 'error' && errors.push(`${tab.url()}: ${m.text()}`));
      for (const link of group) {
        await tab.goto(BASE + link);
        await tab.locator('#portal-content h1').first().waitFor();
        await tab.waitForLoadState('networkidle');
        await noSideScroll(tab, link);
        await shot(tab, `m${link.replace(/\W+/g, '-')}`);
      }
      assert.deepEqual(errors, []);
    })));
  await test('a clinic list can be exported', async () => {
    await page.goto(`${BASE}/portal/reports?tab=clinic`);
    await page.selectOption('#rr-type', 'appointments');
    await page.fill('#rr-to', `${new Date().getUTCFullYear() + 2}-12-31`);
    await page.getByText('Visitor Tester').first().waitFor();
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export' }).click()]);
    const text = fs.readFileSync(await file.path(), 'utf8');
    assert.match(text, /Date,Time,Reference,Client/);
    assert.match(text, /Visitor Tester/);
    await shot(page, 'report');
  });
  await context.close();
}

async function selling() {
  const made = await fetch(`${BASE}/api/pharmacy/products`, {
    method: 'POST',
    headers: admin.headers,
    body: JSON.stringify({ name: `Dewormer ${run}`, sku: `E2E-${run}`, category: 'Dewormers', unit: 'bottle', costPriceUgx: 5000, sellPriceUgx: 8000, stockQty: 10, reorderLevel: 2, priceApproved: true }),
  });
  assert.equal(made.status, 201, await made.clone().text());
  const stock = async () => (await db.query('select stock_qty from products where lower(sku) = $1', [`e2e-${run}`])).rows[0].stock_qty;
  const sales = async () => (await db.query('select count(*)::int n from invoice_items where description like $1', [`%${run}%`])).rows[0].n;
  const { context, page, errors } = await open();
  const card = page.getByRole('button', { name: new RegExp(`Dewormer ${run}`) }).first();

  await test('a cashier sells an item and stock goes down', async () => {
    await signInStaff(page, cashier.email);
    await page.goto(`${BASE}/portal/pos`);
    await card.click();
    await page.getByRole('button', { name: 'Complete sale' }).click();
    await page.getByText('Sales receipt').waitFor();
    await shot(page, 'receipt');
    assert.equal(await stock(), 9);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
  });
  await test('a cashier cannot open finance', async () => {
    await page.goto(`${BASE}/portal/employees`);
    await page.getByRole('heading', { name: 'You cannot open this page' }).waitFor();
  });
  await test('the app reopens offline and saves a sale on the device', async () => {
    await page.goto(`${BASE}/portal/pos`);
    await card.waitFor();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await assertEventually(() => page.evaluate(async () => (await caches.keys()).some((k) => k.includes('precache'))));
    await page.reload();
    await card.waitFor();
    await context.setOffline(true);
    await page.goto(`${BASE}/portal/pos`);
    await card.click();
    await page.getByRole('button', { name: 'Save sale on this device' }).click();
    await page.getByText(/has not received it yet/).waitFor();
    await shot(page, 'offline-sale');
    assert.equal(await sales(), 1, 'nothing reached the server');
  });
  await test('the offline sale is sent once after reconnecting', async () => {
    await page.reload();
    await context.setOffline(false);
    await assertEventually(async () => (await sales()) === 2, 'sale did not arrive');
    await page.waitForTimeout(2500);
    assert.equal(await sales(), 2);
    assert.equal(await stock(), 8);
  });
  await test('a public page reopens offline', async () => {
    await context.setOffline(true);
    await page.goto(`${BASE}/services`);
    await page.getByRole('heading', { name: 'Our services' }).waitFor();
    await context.setOffline(false);
  });
  await test('no script errors while selling', async () => {
    assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|ERR_FAILED|Failed to fetch|network/i.test(e)), []);
  });
  await context.close();
}

if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
await Promise.all([publicSite(), customerJourney(), everyModule(), selling()]);
await browser.close();
await db.end();
const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
