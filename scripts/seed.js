// بيانات تجربة محلية فقط. بيرفض يشتغل في الإنتاج عن قصد.
import { openDb, createUser, createDistrict, requestPharmacy, approvePharmacy, setWeight, addBlackout, drawMonth, confirmNight, currentMonth, findDistrictByCode, pharmacyOfOwner, listPharmacies } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

if (process.env.NODE_ENV === 'production') {
  console.error('مش بيشتغل في الإنتاج: ده سكربت بيانات تجربة محلية بس.');
  process.exit(1);
}

const password = process.env.SEED_PASSWORD ?? 'nobtgeya-demo-2026';

const db = await openDb({ url: process.env.DATABASE_URL ?? 'file:data/nobtgeya.db' });

const existing = await db.execute({ sql: 'SELECT id FROM users WHERE email = ?', args: ['mona@example.com'] });
if (existing.rows.length) {
  console.log('البيانات التجريبية موجودة بالفعل. امسح data/nobtgeya.db لو عايز تعيدها.');
  process.exit(0);
}

const coordinator = await createUser(db, { name: 'منة عبد الرحمن', email: 'mona@example.com', passwordHash: hashPassword(password) });
const district = await createDistrict(db, { coordinatorId: coordinator.id, name: 'حي الجامعة', city: 'أسيوط', perNight: 1 });

const pharmacies = [
  { name: 'صيدلية النور', area: 'شارع الجمهورية', weight: 3, email: 'nour@example.com', owner: 'أحمد النور' },
  { name: 'صيدلية الشفا', area: 'ميدان الحرب', weight: 2, email: 'shifa@example.com', owner: 'هدى الشفا' },
  { name: 'صيدلية الرحمة', area: 'شارع الهلالي', weight: 2, email: 'rahma@example.com', owner: 'كريم الرحمة' },
  { name: 'صيدلية ابن سينا', area: 'الجمهورية الجديدة', weight: 1, email: 'sina@example.com', owner: 'سلمى ابن سينا' },
  { name: 'صيدلية الحياة', area: 'شارع النميس', weight: 1, email: 'hayah@example.com', owner: 'مصطفى الحياة' },
];

for (const entry of pharmacies) {
  const owner = await createUser(db, { name: entry.owner, email: entry.email, passwordHash: hashPassword(password) });
  const result = await requestPharmacy(db, {
    districtId: district.id,
    ownerId: owner.id,
    name: entry.name,
    area: entry.area,
    weight: entry.weight,
  });
  await approvePharmacy(db, result.pharmacy.id);
}

const all = await listPharmacies(db, district.id);
const blackoutTarget = all.find((pharmacy) => pharmacy.name === 'صيدلية ابن سينا');
const month = currentMonth();
await addBlackout(db, { pharmacyId: blackoutTarget.id, date: `${month}-24` });

await drawMonth(db, { district, month, actorId: coordinator.id });

// تأكيد أول ليلتين جايين للصيدلية اللي عليها الدور، عشان الصفحة العامة تبان بحالتها الحقيقية.
const nights = await db.execute({
  sql: 'SELECT * FROM nights WHERE district_id = ? ORDER BY date',
  args: [district.id],
});
const today = new Date().toISOString().slice(0, 10);
const upcoming = nights.rows.filter((night) => night.date >= today && night.pharmacy_id).slice(0, 3);
for (const [index, night] of upcoming.entries()) {
  if (index === 2) continue;
  const pharmacy = await db.execute({ sql: 'SELECT owner_id FROM pharmacies WHERE id = ?', args: [night.pharmacy_id] });
  await confirmNight(db, { district, nightId: night.id, actorId: pharmacy.rows[0].owner_id });
}

const fresh = await findDistrictByCode(db, district.code);
console.log(`الحي: ${fresh.name} (${fresh.code})`);
console.log(`المنسّق: mona@example.com · صاحب صيدلية: nour@example.com`);
console.log(`كلمة المرور للاتنين: ${password}`);
console.log(`صفحة الجمهور: /n/${fresh.code}`);
