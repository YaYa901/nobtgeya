import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, makeClient, createDistrict, addPharmacy, districtState } from './helpers.js';

let app;
let counter = 0;
const email = () => `user${++counter}@example.com`;

before(async () => {
  app = await startApp();
});

after(async () => {
  await app.close();
});

async function newUser(name = 'يحيى') {
  const client = makeClient(app.base);
  const address = email();
  const response = await client.signup(name, address);
  assert.equal(response.status, 303);
  return { client, email: address };
}

async function approveAll(client, code) {
  const state = await districtState(client, code);
  for (const pharmacy of state.pharmacies) {
    if (pharmacy.status !== 'approved') {
      await client.post(`/api/districts/${code}/pharmacies/${pharmacy.id}/approve`, {});
    }
  }
  return state;
}

test('signup, logout and login keep the session working', async () => {
  const { client, email: address } = await newUser('منة');
  const dashboard = await client.get('/app');
  assert.equal(dashboard.status, 200);
  assert.match(await dashboard.text(), /أحواضي/);

  const logout = await client.request('/logout', { method: 'POST', form: {} });
  assert.equal(logout.status, 303);
  assert.equal((await client.get('/app')).status, 303);

  const login = await client.login(address);
  assert.equal(login.status, 303);
  assert.equal((await client.get('/app')).status, 200);
});

test('signup validation rejects duplicates and short passwords', async () => {
  const { email: address } = await newUser();
  const other = makeClient(app.base);
  await other.get('/');
  const duplicate = await other.request('/signup', { method: 'POST', form: { name: 'تاني', email: address, password: 'correct-horse-9' } });
  assert.equal(duplicate.status, 400);
  assert.match(await duplicate.text(), /مسجل/);

  const weak = await other.request('/signup', { method: 'POST', form: { name: 'تالت', email: email(), password: 'short' } });
  assert.equal(weak.status, 400);
});

test('state changing requests need the CSRF token', async () => {
  const { client } = await newUser();
  const response = await client.request('/api/districts', { method: 'POST', json: { name: 'حي', city: 'أسيوط', perNight: 1 }, csrf: 'x'.repeat(64) });
  assert.equal(response.status, 403);
  const form = await client.request('/api/districts', { method: 'POST', form: { name: 'حي', city: 'أسيوط', perNight: 1 }, csrf: '' });
  assert.equal(form.status, 403);
});

test('districts are invisible to people outside them', async () => {
  const owner = await newUser();
  const code = await createDistrict(owner.client);
  const stranger = await newUser();
  assert.equal((await stranger.client.get(`/api/districts/${code}`)).status, 404);
  assert.equal((await stranger.client.get(`/d/${code}`)).status, 404);
  assert.equal((await stranger.client.get(`/api/districts/${code.toLowerCase()}`)).status, 404);
});

test('a pharmacy joins only after the coordinator approves it', async () => {
  const coordinator = await newUser();
  const code = await createDistrict(coordinator.client);
  const pharmacy = await newUser('صيدلي');
  await addPharmacy(pharmacy.client, code, { name: 'صيدلية الشفا' });

  let state = await districtState(coordinator.client, code);
  assert.equal(state.pharmacies.length, 1);
  assert.equal(state.pharmacies[0].status, 'pending');
  assert.equal(state.stats.approvedPharmacies, 0);

  const pendingId = state.pharmacies[0].id;
  const selfApprove = await pharmacy.client.post(`/api/districts/${code}/pharmacies/${pendingId}/approve`, {});
  assert.equal(selfApprove.status, 403);

  const approve = await coordinator.client.post(`/api/districts/${code}/pharmacies/${pendingId}/approve`, {});
  assert.equal(approve.status, 200);

  state = await districtState(coordinator.client, code);
  assert.equal(state.pharmacies[0].status, 'approved');
  assert.equal(state.stats.approvedPharmacies, 1);
});

test('pharmacy input is validated on the server', async () => {
  const coordinator = await newUser();
  const code = await createDistrict(coordinator.client);
  const pharmacy = await newUser();
  const badWeight = await pharmacy.client.post(`/api/districts/${code}/pharmacies`, { name: 'صيدلية', weight: 8 });
  assert.equal(badWeight.status, 400);
  const badName = await pharmacy.client.post(`/api/districts/${code}/pharmacies`, { name: 'ص', weight: 2 });
  assert.equal(badName.status, 400);
  const districtBad = await coordinator.client.post('/api/districts', { name: 'ح', city: 'أسيوط', perNight: 1 });
  assert.equal(districtBad.status, 400);
});

test('the owner can change their own weight, nobody else can', async () => {
  const coordinator = await newUser();
  const code = await createDistrict(coordinator.client);
  const owner = await newUser();
  await addPharmacy(owner.client, code, { weight: 2 });
  const state = await districtState(coordinator.client, code);
  const id = state.pharmacies[0].id;

  const other = await newUser();
  await addPharmacy(other.client, code, { name: 'صيدلية تانية', weight: 1 });
  const update = await other.client.post(`/api/districts/${code}/pharmacies/${id}/weight`, { weight: 4 });
  assert.equal(update.status, 403);

  const mine = await owner.client.post(`/api/districts/${code}/pharmacies/${id}/weight`, { weight: 5 });
  assert.equal(mine.status, 200);
  const after = await districtState(owner.client, code);
  assert.equal(Number(after.pharmacies.find((p) => Number(p.id) === Number(id)).weight), 5);

  const invalid = await owner.client.post(`/api/districts/${code}/pharmacies/${id}/weight`, { weight: 0 });
  assert.equal(invalid.status, 400);
});

test('only the coordinator draws, and only once per month', async () => {
  const coordinator = await newUser();
  const code = await createDistrict(coordinator.client);
  const owner = await newUser();
  await addPharmacy(owner.client, code);
  const state = await districtState(coordinator.client, code);
  await coordinator.client.post(`/api/districts/${code}/pharmacies/${state.pharmacies[0].id}/approve`, {});

  const forbidden = await owner.client.post(`/api/districts/${code}/draw`, {});
  assert.equal(forbidden.status, 403);

  const drawn = await coordinator.client.post(`/api/districts/${code}/draw`, {});
  assert.equal(drawn.status, 200);
  const body = await drawn.json();
  assert.equal(body.proof.length, 64);

  const again = await coordinator.client.post(`/api/districts/${code}/draw`, {});
  assert.equal(again.status, 409);
  assert.equal((await again.json()).error, 'already_drawn');
});

test('the draw follows weights, avoids back to back nights and carries the remainder', async () => {
  const coordinator = await newUser();
  const code = await createDistrict(coordinator.client, { perNight: 1 });
  const names = ['صيدلية النور', 'صيدلية الشفا', 'صيدلية الرحمة'];
  const weights = [3, 2, 1];
  for (let i = 0; i < names.length; i += 1) {
    const owner = await newUser(`صاحب ${i}`);
    await addPharmacy(owner.client, code, { name: names[i], weight: weights[i] });
  }
  await approveAll(coordinator.client, code);
  const draw = await coordinator.client.post(`/api/districts/${code}/draw`, {});
  assert.equal(draw.status, 200);

  const state = await districtState(coordinator.client, code);
  const total = state.nights.length;
  assert.ok(total >= 28 && total <= 31, `unexpected night count ${total}`);
  assert.equal(state.stats.uncovered, 0);

  const byName = new Map(state.fairness.map((row) => [row.name, row]));
  const counts = [...byName.values()].map((row) => row.assigned);
  assert.equal(counts.reduce((sum, value) => sum + value, 0), total);
  for (const row of byName.values()) {
    assert.ok(Math.abs(row.assigned - row.target) <= 2, `${row.name}: assigned ${row.assigned} target ${row.target}`);
  }
  assert.ok(byName.get(names[0]).assigned > byName.get(names[2]).assigned);

  const carrySum = state.fairness.reduce((sum, row) => sum + row.carry, 0);
  assert.ok(Math.abs(carrySum) < 1, `carry does not balance: ${carrySum}`);

  const dates = new Map();
  for (const night of state.nights) {
    assert.ok(night.pharmacy_id, 'night without a pharmacy');
    const list = dates.get(night.pharmacy_id) ?? [];
    list.push(night.date);
    dates.set(night.pharmacy_id, list);
  }
  for (const [pharmacyId, list] of dates) {
    const sorted = [...list].sort();
    for (let i = 1; i < sorted.length; i += 1) {
      const previous = new Date(`${sorted[i - 1]}T00:00:00Z`);
      const current = new Date(`${sorted[i]}T00:00:00Z`);
      const gap = (current - previous) / 86400000;
      assert.ok(gap >= 2, `pharmacy ${pharmacyId} got back to back nights ${sorted[i - 1]} and ${sorted[i]}`);
    }
  }
});

test('a blackout date never goes to that pharmacy', async () => {
  const coordinator = await newUser();
  const code = await createDistrict(coordinator.client);
  const blocked = await newUser();
  await addPharmacy(blocked.client, code, { name: 'صيدلية مسافرة', weight: 3 });
  const other = await newUser();
  await addPharmacy(other.client, code, { name: 'صيدلية فاضية', weight: 1 });
  const state = await approveAll(coordinator.client, code);
  const month = state.month;
  const blockedId = state.pharmacies.find((p) => p.name === 'صيدلية مسافرة').id;
  const blackout = await blocked.client.post(`/api/districts/${code}/blackouts`, { date: `${month}-10` });
  assert.equal(blackout.status, 200);

  const draw = await coordinator.client.post(`/api/districts/${code}/draw`, {});
  assert.equal(draw.status, 200);
  const after = await districtState(coordinator.client, code);
  const night = after.nights.find((item) => item.date === `${month}-10`);
  assert.notEqual(Number(night.pharmacy_id), Number(blockedId));
});

test('with two pharmacies per night, the same date never repeats a pharmacy', async () => {
  const coordinator = await newUser();
  const code = await createDistrict(coordinator.client, { perNight: 2 });
  for (const [index, name] of ['أ', 'ب', 'ج'].entries()) {
    const owner = await newUser(`مالك ${index}`);
    await addPharmacy(owner.client, code, { name: `صيدلية ${name}`, weight: index + 1 });
  }
  await approveAll(coordinator.client, code);
  await coordinator.client.post(`/api/districts/${code}/draw`, {});
  const after = await districtState(coordinator.client, code);
  const perDate = new Map();
  for (const night of after.nights) {
    const list = perDate.get(night.date) ?? [];
    list.push(night.pharmacy_id);
    perDate.set(night.date, list);
  }
  for (const [date, list] of perDate) {
    assert.equal(list.length, 2, `date ${date} has ${list.length} slots`);
    assert.notEqual(String(list[0]), String(list[1]));
  }
});

test('only the pharmacy on the night can confirm it, and the public page shows the timestamp', async () => {
  const coordinator = await newUser();
  const code = await createDistrict(coordinator.client);
  const first = await newUser();
  await addPharmacy(first.client, code, { name: 'صيدلية النور' });
  const second = await newUser();
  await addPharmacy(second.client, code, { name: 'صيدلية الشفا' });
  await approveAll(coordinator.client, code);
  await coordinator.client.post(`/api/districts/${code}/draw`, {});
  const state = await districtState(coordinator.client, code);

  const today = new Date().toISOString().slice(0, 10);
  const mine = state.nights.find((night) => night.pharmacy_name === 'صيدلية النور' && night.date >= today);
  assert.ok(mine, 'no upcoming night for the first pharmacy');
  const notMine = await second.client.post(`/api/districts/${code}/nights/${mine.id}/confirm`, {});
  assert.equal(notMine.status, 403);

  const coordinatorTries = await coordinator.client.post(`/api/districts/${code}/nights/${mine.id}/confirm`, {});
  assert.equal(coordinatorTries.status, 403);

  const confirm = await first.client.post(`/api/districts/${code}/nights/${mine.id}/confirm`, {});
  assert.equal(confirm.status, 200);

  const publicJson = await (await makeClient(app.base).get(`/api/n/${code}`)).json();
  const confirmed = publicJson.nights.find((night) => night.date === mine.date);
  assert.equal(confirmed.status, 'confirmed');
  assert.ok(confirmed.confirmedAt);

  const page = await (await makeClient(app.base).get(`/n/${code}`)).text();
  assert.match(page, /مش جدول رسمي من النقابة/);
  assert.match(page, /اتأكدت/);
});

test('swaps need both sides: propose, then accept or refuse', async () => {
  const coordinator = await newUser();
  const code = await createDistrict(coordinator.client);
  const first = await newUser();
  await addPharmacy(first.client, code, { name: 'صيدلية النور' });
  const second = await newUser();
  await addPharmacy(second.client, code, { name: 'صيدلية الشفا' });
  await approveAll(coordinator.client, code);
  await coordinator.client.post(`/api/districts/${code}/draw`, {});
  const state = await districtState(coordinator.client, code);

  const firstId = state.pharmacies.find((p) => p.name === 'صيدلية النور').id;
  const secondId = state.pharmacies.find((p) => p.name === 'صيدلية الشفا').id;
  const today = new Date().toISOString().slice(0, 10);
  const myNight = state.nights.find((night) => Number(night.pharmacy_id) === Number(firstId) && night.date >= today);

  const notOwner = await second.client.post(`/api/districts/${code}/nights/${myNight.id}/swap`, { toPharmacyId: Number(secondId) });
  assert.equal(notOwner.status, 403);

  const propose = await first.client.post(`/api/districts/${code}/nights/${myNight.id}/swap`, { toPharmacyId: Number(secondId) });
  assert.equal(propose.status, 201);

  const duplicate = await first.client.post(`/api/districts/${code}/nights/${myNight.id}/swap`, { toPharmacyId: Number(secondId) });
  assert.equal(duplicate.status, 409);

  let open = (await districtState(first.client, code)).swaps.filter((swap) => swap.status === 'proposed');
  assert.equal(open.length, 1);

  const accept = await second.client.post(`/api/districts/${code}/swaps/${open[0].id}/accept`, {});
  assert.equal(accept.status, 200);
  const afterAccept = await districtState(first.client, code);
  const moved = afterAccept.nights.find((night) => String(night.id) === String(myNight.id));
  assert.equal(Number(moved.pharmacy_id), Number(secondId));
  assert.equal(afterAccept.swaps.find((swap) => swap.id === open[0].id).status, 'accepted');

  const nextNight = afterAccept.nights.find((night) => Number(night.pharmacy_id) === Number(firstId) && night.date > myNight.date);
  const proposeAgain = await first.client.post(`/api/districts/${code}/nights/${nextNight.id}/swap`, { toPharmacyId: Number(secondId) });
  assert.equal(proposeAgain.status, 201);
  open = (await districtState(first.client, code)).swaps.filter((swap) => swap.status === 'proposed');
  const refuse = await second.client.post(`/api/districts/${code}/swaps/${open[0].id}/refuse`, { reason: 'مش فاضية' });
  assert.equal(refuse.status, 200);
  const afterRefuse = await districtState(first.client, code);
  const kept = afterRefuse.nights.find((night) => String(night.id) === String(nextNight.id));
  assert.equal(Number(kept.pharmacy_id), Number(firstId));
  assert.equal(afterRefuse.swaps.find((swap) => swap.id === open[0].id).status, 'refused');
});

test('nights that already passed cannot be confirmed or swapped', async () => {
  const coordinator = await newUser();
  const code = await createDistrict(coordinator.client);
  const first = await newUser();
  await addPharmacy(first.client, code, { name: 'صيدلية النور' });
  const second = await newUser();
  await addPharmacy(second.client, code, { name: 'صيدلية الشفا' });
  await approveAll(coordinator.client, code);
  await coordinator.client.post(`/api/districts/${code}/draw`, {});
  const state = await districtState(coordinator.client, code);

  const today = new Date().toISOString().slice(0, 10);
  const past = state.nights.find((night) => night.date < today);
  if (!past) return; // أول الشهر: مفيش ليالي عدّت لسه
  const owner = past.pharmacy_name === 'صيدلية النور' ? first : second;
  const otherId = state.pharmacies.find((p) => p.name !== past.pharmacy_name).id;

  const confirm = await owner.client.post(`/api/districts/${code}/nights/${past.id}/confirm`, {});
  assert.equal(confirm.status, 409);
  assert.equal((await confirm.json()).error, 'past');

  const swap = await owner.client.post(`/api/districts/${code}/nights/${past.id}/swap`, { toPharmacyId: Number(otherId) });
  assert.equal(swap.status, 409);
  assert.equal((await swap.json()).error, 'past');
});

test('the public schedule exposes no owner data and escapes names', async () => {
  const coordinator = await newUser();
  const code = await createDistrict(coordinator.client);
  const owner = await newUser();
  await addPharmacy(owner.client, code, { name: '<script>alert(1)</script>' });
  await approveAll(coordinator.client, code);
  await coordinator.client.post(`/api/districts/${code}/draw`, {});

  const page = await (await makeClient(app.base).get(`/n/${code}`)).text();
  assert.ok(!page.includes('<script>alert(1)</script>'), 'raw script tag leaked');
  assert.match(page, /&lt;script&gt;/);
  assert.ok(!page.includes(owner.email), 'owner email leaked');
  assert.match(page, /مفيش تأكيد لسه/);
});

test('health check and unknown routes behave', async () => {
  const client = makeClient(app.base);
  const health = await client.get('/healthz');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
  assert.equal((await client.get('/api/nope')).status, 404);
  assert.equal((await client.get('/no-such-page')).status, 404);
});
