import { createClient } from '@libsql/client';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes, randomInt, createHash } from 'node:crypto';
import { migrate } from './migrations.js';

const now = () => new Date().toISOString();

export const newPublicId = () => randomBytes(8).toString('hex');

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function districtCode(length = 6) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

export function currentMonth(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function nextMonth(month) {
  const [year, mon] = String(month).split('-').map(Number);
  const total = year * 12 + (mon - 1) + 1;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

export function monthDates(month) {
  const [year, mon] = String(month).split('-').map(Number);
  const days = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const out = [];
  for (let day = 1; day <= days; day += 1) out.push(`${month}-${String(day).padStart(2, '0')}`);
  return out;
}

export async function openDb({ url, authToken, log } = {}) {
  const target = url ?? process.env.DATABASE_URL ?? 'file:data/nobtgeya.db';
  if (target.startsWith('file:')) {
    const path = target.slice('file:'.length);
    if (path && !path.startsWith(':memory:')) mkdirSync(dirname(path), { recursive: true });
  }
  const client = createClient({ url: target, authToken: authToken ?? process.env.TURSO_AUTH_TOKEN });
  await migrate(client, { log });
  return client;
}

export async function createUser(client, { name, email, passwordHash }) {
  await client.execute({
    sql: 'INSERT INTO users (public_id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    args: [newPublicId(), name, email, passwordHash, now()],
  });
  return findUserByEmail(client, email);
}

export async function findUserByEmail(client, email) {
  const result = await client.execute({ sql: 'SELECT * FROM users WHERE email = ?', args: [email] });
  return result.rows[0] ?? null;
}

export async function createSession(client, userId, token, ttlDays = 30) {
  const expires = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString();
  await client.execute({
    sql: 'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    args: [token, userId, now(), expires],
  });
}

export const findSessionUser = (client, token) =>
  client
    .execute({
      sql: `SELECT users.* FROM sessions JOIN users ON users.id = sessions.user_id
            WHERE sessions.token = ? AND sessions.expires_at > ?`,
      args: [token, now()],
    })
    .then((result) => result.rows[0] ?? null);

export const deleteSession = (client, token) =>
  client.execute({ sql: 'DELETE FROM sessions WHERE token = ?', args: [token] });

export async function deleteUser(client, id) {
  await client.execute({ sql: 'DELETE FROM users WHERE id = ?', args: [id] });
}

export async function createDistrict(client, { coordinatorId, name, city, perNight = 1 }) {
  let code = districtCode();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const clash = await client.execute({ sql: 'SELECT 1 FROM districts WHERE code = ?', args: [code] });
    if (clash.rows.length === 0) break;
    code = districtCode();
  }
  await client.execute({
    sql: 'INSERT INTO districts (code, name, city, per_night, coordinator_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    args: [code, name, city, perNight, coordinatorId, now()],
  });
  return findDistrictByCode(client, code);
}

export async function findDistrictByCode(client, code) {
  const result = await client.execute({
    sql: 'SELECT * FROM districts WHERE code = ?',
    args: [String(code ?? '').toUpperCase()],
  });
  return result.rows[0] ?? null;
}

export async function listMyDistricts(client, userId) {
  const result = await client.execute({
    sql: `SELECT d.*,
                 (SELECT COUNT(*) FROM pharmacies p WHERE p.district_id = d.id AND p.status = 'approved') AS pharmacy_count,
                 (SELECT COUNT(*) FROM pharmacies p WHERE p.district_id = d.id AND p.status = 'pending') AS pending_count,
                 (SELECT COUNT(*) FROM nights n WHERE n.district_id = d.id AND n.pharmacy_id IS NULL) AS uncovered_count,
                 (SELECT COUNT(*) FROM swaps s WHERE s.district_id = d.id AND s.status = 'proposed') AS swap_count
          FROM districts d
          WHERE d.coordinator_id = ?
             OR EXISTS (SELECT 1 FROM pharmacies p WHERE p.district_id = d.id AND p.owner_id = ?)
          ORDER BY d.created_at DESC`,
    args: [userId, userId],
  });
  return result.rows;
}

export async function setPerNight(client, { districtId, perNight }) {
  await client.execute({ sql: 'UPDATE districts SET per_night = ? WHERE id = ?', args: [perNight, districtId] });
}

export async function listPharmacies(client, districtId) {
  const result = await client.execute({
    sql: `SELECT p.*, u.name AS owner_name,
                 (SELECT COUNT(*) FROM blackouts b WHERE b.pharmacy_id = p.id) AS blackout_count
          FROM pharmacies p JOIN users u ON u.id = p.owner_id
          WHERE p.district_id = ? AND p.status <> 'removed'
          ORDER BY p.status = 'approved' DESC, p.name`,
    args: [districtId],
  });
  return result.rows;
}

export async function findPharmacy(client, id) {
  const result = await client.execute({ sql: 'SELECT * FROM pharmacies WHERE id = ?', args: [id] });
  return result.rows[0] ?? null;
}

export async function pharmacyOfOwner(client, districtId, userId) {
  const result = await client.execute({
    sql: "SELECT * FROM pharmacies WHERE district_id = ? AND owner_id = ? AND status <> 'removed'",
    args: [districtId, userId],
  });
  return result.rows[0] ?? null;
}

export async function requestPharmacy(client, { districtId, ownerId, name, area, weight }) {
  const existing = await pharmacyOfOwner(client, districtId, ownerId);
  if (existing) return { error: 'already_requested', pharmacy: existing };
  const clash = await client.execute({
    sql: 'SELECT 1 FROM pharmacies WHERE district_id = ? AND name = ?',
    args: [districtId, name],
  });
  if (clash.rows.length) return { error: 'name_taken' };
  await client.execute({
    sql: `INSERT INTO pharmacies (district_id, name, area, weight, owner_id, status, created_at)
          VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
    args: [districtId, name, area, weight, ownerId, now()],
  });
  return { pharmacy: await pharmacyOfOwner(client, districtId, ownerId) };
}

export async function approvePharmacy(client, pharmacyId) {
  await client.execute({ sql: "UPDATE pharmacies SET status = 'approved' WHERE id = ?", args: [pharmacyId] });
}

export async function removePharmacy(client, pharmacyId) {
  await client.execute({ sql: "UPDATE pharmacies SET status = 'removed' WHERE id = ?", args: [pharmacyId] });
  await client.execute({ sql: 'UPDATE nights SET pharmacy_id = NULL WHERE pharmacy_id = ?', args: [pharmacyId] });
}

export async function setWeight(client, { pharmacyId, weight }) {
  await client.execute({ sql: 'UPDATE pharmacies SET weight = ? WHERE id = ?', args: [weight, pharmacyId] });
}

export async function listBlackouts(client, districtId, month) {
  const result = await client.execute({
    sql: `SELECT b.*, p.name AS pharmacy_name FROM blackouts b JOIN pharmacies p ON p.id = b.pharmacy_id
          WHERE p.district_id = ? AND b.date LIKE ? ORDER BY b.date`,
    args: [districtId, `${month}%`],
  });
  return result.rows;
}

export async function addBlackout(client, { pharmacyId, date }) {
  await client.execute({
    sql: 'INSERT OR IGNORE INTO blackouts (pharmacy_id, date, created_at) VALUES (?, ?, ?)',
    args: [pharmacyId, date, now()],
  });
}

export async function removeBlackout(client, { pharmacyId, date }) {
  await client.execute({ sql: 'DELETE FROM blackouts WHERE pharmacy_id = ? AND date = ?', args: [pharmacyId, date] });
}

export function drawProof({ districtId, month, perNight, entries, drawnAt }) {
  const payload = [
    `district:${districtId}`,
    `month:${month}`,
    `per_night:${perNight}`,
    `entries:${entries.join('|')}`,
    `drawn_at:${drawnAt}`,
  ].join(';');
  return createHash('sha256').update(payload).digest('hex');
}

export async function rotationOf(client, districtId, month) {
  const result = await client.execute({
    sql: 'SELECT * FROM rotations WHERE district_id = ? AND month = ?',
    args: [districtId, month],
  });
  return result.rows[0] ?? null;
}

function previousDate(date) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

export async function drawMonth(client, { district, month, actorId }) {
  if (Number(district.coordinator_id) !== Number(actorId)) return { error: 'forbidden' };
  const existing = await rotationOf(client, district.id, month);
  if (existing) return { error: 'already_drawn' };

  const pharmacies = (await listPharmacies(client, district.id)).filter((p) => p.status === 'approved');
  if (pharmacies.length === 0) return { error: 'no_pharmacies' };

  const dates = monthDates(month);
  const slots = [];
  for (const date of dates) {
    for (let slot = 1; slot <= Number(district.per_night); slot += 1) slots.push({ date, slot });
  }

  const blackoutRows = await client.execute({
    sql: `SELECT b.pharmacy_id, b.date FROM blackouts b JOIN pharmacies p ON p.id = b.pharmacy_id
          WHERE p.district_id = ? AND b.date LIKE ?`,
    args: [district.id, `${month}%`],
  });
  const blackouts = new Set(blackoutRows.rows.map((row) => `${row.pharmacy_id}|${row.date}`));

  const totalWeight = pharmacies.reduce((sum, p) => sum + Number(p.weight), 0);
  const targets = new Map(
    pharmacies.map((p) => [Number(p.id), (slots.length * Number(p.weight)) / totalWeight])
  );
  const assigned = new Map(pharmacies.map((p) => [Number(p.id), 0]));
  const carry = new Map(pharmacies.map((p) => [Number(p.id), Number(p.carry ?? 0)]));

  let seed = randomInt(1, 2 ** 31 - 1);
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };

  const lastDate = new Map();
  const assignments = [];
  for (const slot of slots) {
    const available = pharmacies.filter((p) => {
      const id = Number(p.id);
      if (blackouts.has(`${id}|${slot.date}`)) return false;
      return !assignments.some((a) => a.date === slot.date && a.pharmacyId === id);
    });
    if (available.length === 0) {
      assignments.push({ ...slot, pharmacyId: null });
      continue;
    }
    // ليلتين ورا بعض ممنوعين إلا لو مفيش بديل خالص.
    const fresh = available.filter((p) => lastDate.get(Number(p.id)) !== previousDate(slot.date));
    const candidates = fresh.length ? fresh : available;
    const scored = candidates.map((p) => {
      const id = Number(p.id);
      const deficit = targets.get(id) + carry.get(id) - assigned.get(id);
      return { id, score: deficit + random() * 0.001 };
    });
    scored.sort((a, b) => b.score - a.score);
    const winner = scored[0].id;
    assignments.push({ ...slot, pharmacyId: winner });
    assigned.set(winner, assigned.get(winner) + 1);
    lastDate.set(winner, slot.date);
  }

  const drawnAt = now();
  const entries = assignments.map((a) => `${a.date}#${a.slot}:${a.pharmacyId ?? 'none'}`);
  const proof = drawProof({ districtId: district.id, month, perNight: Number(district.per_night), entries, drawnAt });
  const snapshot = JSON.stringify({
    pharmacies: pharmacies.map((p) => ({ id: Number(p.id), name: p.name, weight: Number(p.weight) })),
    perNight: Number(district.per_night),
    assignments,
  });

  const tx = await client.transaction('write');
  try {
    for (const a of assignments) {
      await tx.execute({
        sql: 'INSERT INTO nights (district_id, month, date, slot, pharmacy_id) VALUES (?, ?, ?, ?, ?)',
        args: [district.id, month, a.date, a.slot, a.pharmacyId],
      });
    }
    await tx.execute({
      sql: 'INSERT INTO rotations (district_id, month, drawn_at, proof, snapshot) VALUES (?, ?, ?, ?, ?)',
      args: [district.id, month, drawnAt, proof, snapshot],
    });
    for (const p of pharmacies) {
      const id = Number(p.id);
      const newCarry = Number(p.carry ?? 0) + targets.get(id) - assigned.get(id);
      await tx.execute({ sql: 'UPDATE pharmacies SET carry = ? WHERE id = ?', args: [newCarry, id] });
    }
    await tx.commit();
  } catch (error) {
    await tx.rollback();
    throw error;
  }
  return { rotation: await rotationOf(client, district.id, month) };
}

export async function monthState(client, district, month) {
  const nightsResult = await client.execute({
    sql: `SELECT n.*, p.name AS pharmacy_name, p.area AS pharmacy_area
          FROM nights n LEFT JOIN pharmacies p ON p.id = n.pharmacy_id
          WHERE n.district_id = ? AND n.month = ? ORDER BY n.date, n.slot`,
    args: [district.id, month],
  });
  const pharmacies = await listPharmacies(client, district.id);
  const approved = pharmacies.filter((p) => p.status === 'approved');
  const nights = nightsResult.rows;
  const rotation = await rotationOf(client, district.id, month);

  const counts = new Map();
  for (const night of nights) {
    if (night.pharmacy_id == null) continue;
    const id = Number(night.pharmacy_id);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const totalWeight = approved.reduce((sum, p) => sum + Number(p.weight), 0) || 1;
  const totalSlots = nights.length;
  const fairness = approved.map((p) => {
    const id = Number(p.id);
    const assignedCount = counts.get(id) ?? 0;
    const target = (totalSlots * Number(p.weight)) / totalWeight;
    return {
      pharmacyId: id,
      name: p.name,
      area: p.area,
      weight: Number(p.weight),
      assigned: assignedCount,
      target: Math.round(target * 10) / 10,
      difference: Math.round((assignedCount - target) * 10) / 10,
      carry: Math.round(Number(p.carry ?? 0) * 10) / 10,
      ownerId: Number(p.owner_id),
    };
  });

  const swapsResult = await client.execute({
    sql: `SELECT s.*, n.date AS night_date, n.slot AS night_slot,
                 oni.date AS offered_date, oni.slot AS offered_slot,
                 fp.name AS from_name, tp.name AS to_name
          FROM swaps s
          JOIN nights n ON n.id = s.night_id
          LEFT JOIN nights oni ON oni.id = s.offered_night_id
          JOIN pharmacies fp ON fp.id = s.from_pharmacy_id
          JOIN pharmacies tp ON tp.id = s.to_pharmacy_id
          WHERE s.district_id = ? ORDER BY s.created_at DESC`,
    args: [district.id],
  });

  const blackouts = await listBlackouts(client, district.id, month);
  return {
    district,
    month,
    nights,
    pharmacies,
    fairness,
    swaps: swapsResult.rows,
    blackouts,
    rotation,
    stats: {
      totalSlots,
      uncovered: nights.filter((n) => n.pharmacy_id == null).length,
      confirmed: nights.filter((n) => n.confirmed_at).length,
      approvedPharmacies: approved.length,
      pendingPharmacies: pharmacies.filter((p) => p.status === 'pending').length,
    },
  };
}

export async function proposeSwap(client, { district, nightId, actorId, toPharmacyId, offeredNightId }) {
  const night = await client.execute({
    sql: 'SELECT * FROM nights WHERE id = ? AND district_id = ?',
    args: [nightId, district.id],
  });
  const target = night.rows[0];
  if (!target) return { error: 'not_found' };
  if (target.date < todayIso()) return { error: 'past' };
  const mine = await pharmacyOfOwner(client, district.id, actorId);
  if (!mine || Number(target.pharmacy_id) !== Number(mine.id)) return { error: 'forbidden' };
  const other = await findPharmacy(client, toPharmacyId);
  if (!other || Number(other.district_id) !== Number(district.id) || other.status !== 'approved') {
    return { error: 'invalid_target' };
  }
  if (Number(other.id) === Number(mine.id)) return { error: 'same_pharmacy' };

  if (offeredNightId) {
    const offered = await client.execute({
      sql: 'SELECT * FROM nights WHERE id = ? AND district_id = ?',
      args: [offeredNightId, district.id],
    });
    const row = offered.rows[0];
    if (!row || Number(row.pharmacy_id) !== Number(other.id)) return { error: 'invalid_offered' };
    if (row.date < todayIso()) return { error: 'past' };
    if (row.date === target.date) return { error: 'same_date' };
  }

  const existing = await client.execute({
    sql: "SELECT 1 FROM swaps WHERE night_id = ? AND status = 'proposed'",
    args: [nightId],
  });
  if (existing.rows.length) return { error: 'already_proposed' };

  await client.execute({
    sql: `INSERT INTO swaps (district_id, night_id, offered_night_id, from_pharmacy_id, to_pharmacy_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [district.id, nightId, offeredNightId ?? null, mine.id, other.id, now()],
  });
  return { ok: true };
}

export async function decideSwap(client, { district, swapId, actorId, decision, reason = '' }) {
  const result = await client.execute({
    sql: 'SELECT * FROM swaps WHERE id = ? AND district_id = ?',
    args: [swapId, district.id],
  });
  const swap = result.rows[0];
  if (!swap) return { error: 'not_found' };
  if (swap.status !== 'proposed') return { error: 'already_decided' };
  const mine = await pharmacyOfOwner(client, district.id, actorId);
  if (!mine || Number(mine.id) !== Number(swap.to_pharmacy_id)) return { error: 'forbidden' };

  const tx = await client.transaction('write');
  try {
    if (decision === 'accept') {
      await tx.execute({ sql: 'UPDATE nights SET pharmacy_id = ? WHERE id = ?', args: [swap.to_pharmacy_id, swap.night_id] });
      if (swap.offered_night_id) {
        await tx.execute({
          sql: 'UPDATE nights SET pharmacy_id = ? WHERE id = ?',
          args: [swap.from_pharmacy_id, swap.offered_night_id],
        });
      }
      await tx.execute({ sql: "UPDATE swaps SET status = 'accepted', decided_at = ? WHERE id = ?", args: [now(), swapId] });
    } else {
      await tx.execute({
        sql: "UPDATE swaps SET status = 'refused', reason = ?, decided_at = ? WHERE id = ?",
        args: [String(reason ?? '').slice(0, 160), now(), swapId],
      });
    }
    await tx.commit();
  } catch (error) {
    await tx.rollback();
    throw error;
  }
  return { ok: true };
}

const todayIso = () => new Date().toISOString().slice(0, 10);

export async function confirmNight(client, { district, nightId, actorId }) {
  const night = await client.execute({
    sql: 'SELECT * FROM nights WHERE id = ? AND district_id = ?',
    args: [nightId, district.id],
  });
  const row = night.rows[0];
  if (!row) return { error: 'not_found' };
  if (row.pharmacy_id == null) return { error: 'uncovered' };
  if (row.date < todayIso()) return { error: 'past' };
  // التأكيد شهادة الصيدلية نفسها، مش حاجة المنسّق يعملها بالنيابة عنها.
  const mine = await pharmacyOfOwner(client, district.id, actorId);
  if (!mine || Number(row.pharmacy_id) !== Number(mine.id)) return { error: 'forbidden' };
  await client.execute({
    sql: 'UPDATE nights SET confirmed_at = ?, confirmed_by = ? WHERE id = ?',
    args: [now(), actorId, nightId],
  });
  return { ok: true };
}
