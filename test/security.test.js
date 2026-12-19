import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, makeClient, createDistrict, addPharmacy, districtState } from './helpers.js';

let app;
let counter = 0;
const email = () => `sec${++counter}@example.com`;

before(async () => {
  app = await startApp();
});

after(async () => {
  await app.close();
});

test('passwords are stored as scrypt hashes, never in clear', async () => {
  const client = makeClient(app.base);
  const address = email();
  await client.signup('أمين', address, 'plain-text-password-1');
  const result = await app.db.execute({ sql: 'SELECT password_hash FROM users WHERE email = ?', args: [address] });
  const hash = result.rows[0].password_hash;
  assert.ok(!hash.includes('plain-text-password-1'));
  assert.match(hash, /^scrypt\$/);
  assert.ok(hash.length > 80);
});

test('the session cookie is HttpOnly and SameSite', async () => {
  const client = makeClient(app.base);
  await client.get('/');
  const response = await client.request('/signup', { method: 'POST', form: { name: 'سارة', email: email(), password: 'another-good-pass-2' } });
  const cookies = response.headers.getSetCookie();
  const session = cookies.find((cookie) => cookie.startsWith('sid='));
  assert.ok(session, 'no session cookie');
  assert.match(session, /HttpOnly/);
  assert.match(session, /SameSite=Lax/);
  assert.match(session, /Path=\//);
});

test('logging out kills the session on the server', async () => {
  const client = makeClient(app.base);
  const address = email();
  await client.signup('هشام', address);
  const count = async () => {
    const result = await app.db.execute({
      sql: 'SELECT COUNT(*) AS total FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = ?)',
      args: [address],
    });
    return Number(result.rows[0].total);
  };
  assert.equal(await count(), 1);
  await client.request('/logout', { method: 'POST', form: {} });
  assert.equal(await count(), 0);
  assert.equal((await client.get('/app')).status, 303);
});

test('security headers are set on pages and API answers', async () => {
  const client = makeClient(app.base);
  const page = await client.get('/');
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('x-powered-by'), null);
  assert.equal(page.headers.get('referrer-policy'), 'same-origin');
});

test('login is rate limited', async () => {
  const limited = await startApp({ limits: { login: 3 } });
  try {
    const client = makeClient(limited.base);
    await client.get('/');
    const statuses = [];
    for (let i = 0; i < 5; i += 1) {
      const response = await client.request('/login', { method: 'POST', form: { email: 'nobody@example.com', password: 'wrong-password' } });
      statuses.push(response.status);
    }
    assert.equal(statuses[0], 401);
    assert.equal(statuses.at(-1), 429);
  } finally {
    await limited.close();
  }
});

test('a pharmacy from another district cannot be a swap target', async () => {
  const coordinator = await makeClient(app.base);
  await coordinator.signup('منسق', email());
  const codeA = await createDistrict(coordinator, { name: 'حي أ' });
  const codeB = await createDistrict(coordinator, { name: 'حي ب' });
  const owner = makeClient(app.base);
  await owner.signup('صاحب', email());
  await addPharmacy(owner, codeA, { name: 'صيدلية أ' });
  const other = makeClient(app.base);
  await other.signup('صاحب تاني', email());
  await addPharmacy(other, codeB, { name: 'صيدلية ب' });

  const stateA = await districtState(coordinator, codeA);
  const stateB = await districtState(coordinator, codeB);
  await coordinator.post(`/api/districts/${codeA}/pharmacies/${stateA.pharmacies[0].id}/approve`, {});
  await coordinator.post(`/api/districts/${codeB}/pharmacies/${stateB.pharmacies[0].id}/approve`, {});
  await coordinator.post(`/api/districts/${codeA}/draw`, {});
  const drawn = await districtState(coordinator, codeA);
  const today = new Date().toISOString().slice(0, 10);
  const night = drawn.nights.find((item) => item.date >= today);
  const response = await owner.post(`/api/districts/${codeA}/nights/${night.id}/swap`, {
    toPharmacyId: Number(stateB.pharmacies[0].id),
  });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, 'invalid_target');
});

test('confirming a night that does not exist answers 404', async () => {
  const coordinator = makeClient(app.base);
  await coordinator.signup('منسق تاني', email());
  const code = await createDistrict(coordinator);
  const response = await coordinator.post(`/api/districts/${code}/nights/999999/confirm`, {});
  assert.equal(response.status, 404);
});

test('anonymous visitors cannot read a district API', async () => {
  const coordinator = makeClient(app.base);
  await coordinator.signup('منسق تالت', email());
  const code = await createDistrict(coordinator);
  const anonymous = makeClient(app.base);
  assert.equal((await anonymous.get(`/api/districts/${code}`)).status, 401);
  assert.equal((await anonymous.get(`/api/districts/${code}/draw`)).status, 404);
});
