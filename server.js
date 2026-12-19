import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as store from './src/db.js';
import {
  hashPassword,
  verifyPassword,
  newToken,
  parseCookies,
  sessionCookie,
  clearCookie,
  validateSignup,
} from './src/auth.js';
import {
  landingPage,
  authPage,
  dashboardPage,
  districtPage,
  publicPage,
  privacyPage,
  notFoundPage,
} from './src/views.js';

const here = dirname(fileURLToPath(import.meta.url));
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-\d{2}$/;

function limiter({ limit = 60, windowMs = 60_000 } = {}) {
  const buckets = new Map();
  return (req, res, next) => {
    const key = req.ip || 'unknown';
    const stamp = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || stamp - bucket.start > windowMs) {
      buckets.set(key, { start: stamp, count: 1 });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > limit) {
      if (req.originalUrl.startsWith('/api/')) {
        res.status(429).json({ ok: false, error: 'rate_limited', message: 'حاول تاني بعد شوية.' });
      } else {
        res.status(429).type('text').send('حاول تاني بعد شوية.');
      }
      return;
    }
    next();
  };
}

export function validateDistrictInput({ name, city, perNight }) {
  const errors = [];
  const cleanName = String(name ?? '').trim();
  const cleanCity = String(city ?? '').trim();
  const slots = Number(perNight ?? 1);
  if (cleanName.length < 2) errors.push('اسم الحي لازم يكون حرفين على الأقل.');
  if (cleanName.length > 60) errors.push('اسم الحي طويل أوي.');
  if (cleanCity.length < 2) errors.push('اكتب المحافظة أو المدينة.');
  if (!Number.isInteger(slots) || slots < 1 || slots > 5) errors.push('عدد الصيدليات في الليلة لازم يكون من 1 لـ5.');
  return { errors, value: { name: cleanName, city: cleanCity, perNight: slots } };
}

export function validatePharmacyInput({ name, area, weight }) {
  const errors = [];
  const cleanName = String(name ?? '').trim();
  const cleanArea = String(area ?? '').trim();
  const w = Number(weight ?? 1);
  if (cleanName.length < 2) errors.push('اسم الصيدلية لازم يكون حرفين على الأقل.');
  if (cleanName.length > 60) errors.push('اسم الصيدلية طويل أوي.');
  if (cleanArea.length > 60) errors.push('اسم المنطقة طويل أوي.');
  if (!Number.isInteger(w) || w < 1 || w > 7) errors.push('الوزن لازم يكون من 1 لـ7 ليالي في الأسبوع.');
  return { errors, value: { name: cleanName, area: cleanArea, weight: w } };
}

export async function createApp(options = {}) {
  const db = await store.openDb({ url: options.dbUrl, authToken: options.dbToken, log: options.log });
  const limits = { signup: 15, login: 20, api: 300, ...(options.limits ?? {}) };
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  app.use(express.json({ limit: '32kb' }));
  app.use(express.static(join(here, 'public'), { maxAge: '1h' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
    );
    next();
  });

  app.use(async (req, res, next) => {
    try {
      const cookies = parseCookies(req.headers.cookie || '');
      req.sessionToken = cookies.sid;
      req.user = cookies.sid ? await store.findSessionUser(db, cookies.sid) : null;
      const existing = /^[a-f0-9]{64}$/.test(cookies.csrf || '') ? cookies.csrf : '';
      req.csrfToken = existing || newToken();
      if (!existing) {
        res.append('Set-Cookie', `csrf=${req.csrfToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`);
      }
      next();
    } catch (error) {
      next(error);
    }
  });

  const sameToken = (a, b) => {
    const left = Buffer.from(String(a ?? ''));
    const right = Buffer.from(String(b ?? ''));
    return left.length === right.length && timingSafeEqual(left, right);
  };

  app.use((req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    const sent = req.get('x-csrf-token') ?? req.body?._csrf;
    if (sameToken(sent, req.csrfToken)) return next();
    if (req.originalUrl.startsWith('/api/')) {
      res.status(403).json({ ok: false, error: 'csrf', message: 'الطلب مرفوض. حدّث الصفحة وجرب تاني.' });
      return;
    }
    res.status(403).type('html').send(
      notFoundPage({ user: req.user })
        .replace('الصفحة مش موجودة', 'الطلب مرفوض')
        .replace('الرابط ده مش بيوصل لحاجة. <a href="/">ارجع للصفحة الرئيسية</a>.', 'الفورم ده قديم. <a href="/">ارجع للصفحة الرئيسية</a>.')
    );
  });

  const requireUser = (req, res, next) => {
    if (!req.user) {
      if (req.originalUrl.startsWith('/api/')) {
        res.status(401).json({ ok: false, error: 'unauthenticated', message: 'لازم تدخل الأول.' });
        return;
      }
      res.redirect(303, '/login');
      return;
    }
    next();
  };

  const withUser = (req) => ({ ...req.user, csrf: req.csrfToken });

  const signIn = async (res, userId) => {
    const token = newToken();
    await store.createSession(db, userId, token);
    res.setHeader('Set-Cookie', sessionCookie(token, { secure: process.env.NODE_ENV === 'production' }));
  };

  const memberDistrict = async (req, res) => {
    const district = await store.findDistrictByCode(db, req.params.code);
    if (!district) {
      res.status(404).json({ ok: false, error: 'not_found', message: 'الحي مش موجود.' });
      return null;
    }
    const isCoordinator = Number(district.coordinator_id) === Number(req.user.id);
    const pharmacy = await store.pharmacyOfOwner(db, district.id, req.user.id);
    if (!isCoordinator && !pharmacy) {
      res.status(404).json({ ok: false, error: 'not_found', message: 'الحي مش موجود.' });
      return null;
    }
    return { district, isCoordinator, pharmacy };
  };

  const publicSchedule = async (district) => {
    const month = store.currentMonth();
    const state = await store.monthState(db, district, month);
    const today = new Date().toISOString().slice(0, 10);
    const upcoming = state.nights.filter((night) => night.date >= today).slice(0, 14);
    return {
      district: { code: district.code, name: district.name, city: district.city, perNight: Number(district.per_night) },
      month,
      today,
      nights: upcoming.map((night) => ({
        date: night.date,
        slot: Number(night.slot),
        pharmacy: night.pharmacy_id ? { name: night.pharmacy_name, area: night.pharmacy_area } : null,
        confirmedAt: night.confirmed_at,
        status: night.pharmacy_id ? (night.confirmed_at ? 'confirmed' : 'scheduled') : 'uncovered',
      })),
      rotation: state.rotation ? { drawnAt: state.rotation.drawn_at, proof: state.rotation.proof } : null,
    };
  };

  // الصفحات -------------------------------------------------------------

  app.get('/', (req, res) => {
    res.type('html').send(landingPage({ user: req.user ? withUser(req) : null }));
  });

  app.get('/privacy', (req, res) => {
    res.type('html').send(privacyPage({ user: req.user ? withUser(req) : null }));
  });

  app.get('/healthz', (req, res) => res.json({ ok: true }));

  app.get('/signup', (req, res) => {
    if (req.user) return res.redirect(303, '/app');
    res.type('html').send(authPage({ mode: 'signup', csrf: req.csrfToken }));
  });

  app.post('/signup', limiter({ limit: limits.signup }), async (req, res, next) => {
    try {
      const { name, email, password } = req.body ?? {};
      const errors = validateSignup({ name, email, password });
      const cleanEmail = String(email ?? '').trim().toLowerCase();
      if (!errors.length && (await store.findUserByEmail(db, cleanEmail))) {
        errors.push('البريد ده مسجل عندنا بالفعل. جرّب تدخل.');
      }
      if (errors.length) {
        res.status(400).type('html').send(authPage({ mode: 'signup', csrf: req.csrfToken, errors, values: { name, email } }));
        return;
      }
      const user = await store.createUser(db, { name: String(name).trim(), email: cleanEmail, passwordHash: hashPassword(password) });
      await signIn(res, user.id);
      res.redirect(303, '/app');
    } catch (error) {
      next(error);
    }
  });

  app.get('/login', (req, res) => {
    if (req.user) return res.redirect(303, '/app');
    res.type('html').send(authPage({ mode: 'login', csrf: req.csrfToken }));
  });

  app.post('/login', limiter({ limit: limits.login }), async (req, res, next) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const user = await store.findUserByEmail(db, email);
      if (!user || !verifyPassword(String(req.body?.password ?? ''), user.password_hash)) {
        res.status(401).type('html').send(
          authPage({ mode: 'login', csrf: req.csrfToken, errors: ['البريد أو كلمة المرور مش صح.'], values: { email } })
        );
        return;
      }
      await signIn(res, user.id);
      res.redirect(303, '/app');
    } catch (error) {
      next(error);
    }
  });

  app.post('/logout', async (req, res, next) => {
    try {
      if (req.sessionToken) await store.deleteSession(db, req.sessionToken);
      res.setHeader('Set-Cookie', clearCookie());
      res.redirect(303, '/');
    } catch (error) {
      next(error);
    }
  });

  app.get('/app', requireUser, async (req, res, next) => {
    try {
      const districts = await store.listMyDistricts(db, req.user.id);
      res.type('html').send(dashboardPage({ user: withUser(req), districts, csrf: req.csrfToken }));
    } catch (error) {
      next(error);
    }
  });

  app.get('/d/:code', requireUser, async (req, res, next) => {
    try {
      const district = await store.findDistrictByCode(db, req.params.code);
      const isCoordinator = district ? Number(district.coordinator_id) === Number(req.user.id) : false;
      const pharmacy = district ? await store.pharmacyOfOwner(db, district.id, req.user.id) : null;
      if (!district || (!isCoordinator && !pharmacy)) {
        res.status(404).type('html').send(notFoundPage({ user: withUser(req) }));
        return;
      }
      const month = MONTH_PATTERN.test(String(req.query.month ?? '')) ? String(req.query.month) : store.currentMonth();
      const state = await store.monthState(db, district, month);
      res.type('html').send(
        districtPage({
          user: withUser(req),
          state,
          isCoordinator,
          pharmacy,
          csrf: req.csrfToken,
          months: [store.currentMonth(), store.nextMonth(store.currentMonth())],
        })
      );
    } catch (error) {
      next(error);
    }
  });

  app.get('/n/:code', async (req, res, next) => {
    try {
      const district = await store.findDistrictByCode(db, req.params.code);
      if (!district) {
        res.status(404).type('html').send(notFoundPage({ user: req.user ? withUser(req) : null }));
        return;
      }
      res.type('html').send(publicPage({ schedule: await publicSchedule(district) }));
    } catch (error) {
      next(error);
    }
  });

  // الـ API -------------------------------------------------------------

  const api = express.Router();
  api.use(limiter({ limit: limits.api }));

  api.get('/districts', requireUser, async (req, res, next) => {
    try {
      const districts = await store.listMyDistricts(db, req.user.id);
      res.json({
        ok: true,
        districts: districts.map((d) => ({
          code: d.code,
          name: d.name,
          city: d.city,
          perNight: Number(d.per_night),
          pharmacyCount: Number(d.pharmacy_count),
          pendingCount: Number(d.pending_count),
          uncovered: Number(d.uncovered_count),
          swaps: Number(d.swap_count),
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  api.post('/districts', requireUser, async (req, res, next) => {
    try {
      const { errors, value } = validateDistrictInput(req.body ?? {});
      if (errors.length) {
        res.status(400).json({ ok: false, error: 'invalid', message: errors[0], errors });
        return;
      }
      const district = await store.createDistrict(db, { coordinatorId: req.user.id, ...value });
      res.status(201).json({ ok: true, code: district.code });
    } catch (error) {
      next(error);
    }
  });

  api.get('/districts/:code', requireUser, async (req, res, next) => {
    try {
      const found = await memberDistrict(req, res);
      if (!found) return;
      const month = MONTH_PATTERN.test(String(req.query.month ?? '')) ? String(req.query.month) : store.currentMonth();
      const state = await store.monthState(db, found.district, month);
      res.json({
        ok: true,
        month,
        today: new Date().toISOString().slice(0, 10),
        district: { code: found.district.code, name: found.district.name, city: found.district.city, perNight: Number(found.district.per_night) },
        nights: state.nights,
        pharmacies: state.pharmacies.map((pharmacy) => ({
          id: Number(pharmacy.id),
          name: pharmacy.name,
          area: pharmacy.area,
          weight: Number(pharmacy.weight),
          status: pharmacy.status,
        })),
        fairness: state.fairness,
        swaps: state.swaps,
        blackouts: state.blackouts,
        stats: state.stats,
        rotation: state.rotation ? { drawnAt: state.rotation.drawn_at, proof: state.rotation.proof } : null,
        viewer: { isCoordinator: found.isCoordinator, pharmacyId: found.pharmacy ? Number(found.pharmacy.id) : null },
      });
    } catch (error) {
      next(error);
    }
  });

  api.post('/districts/:code/pharmacies', requireUser, async (req, res, next) => {
    try {
      const district = await store.findDistrictByCode(db, req.params.code);
      if (!district) {
        res.status(404).json({ ok: false, error: 'not_found', message: 'الحي مش موجود.' });
        return;
      }
      const { errors, value } = validatePharmacyInput(req.body ?? {});
      if (errors.length) {
        res.status(400).json({ ok: false, error: 'invalid', message: errors[0], errors });
        return;
      }
      const result = await store.requestPharmacy(db, { districtId: district.id, ownerId: req.user.id, ...value });
      if (result.error === 'already_requested') {
        res.status(409).json({ ok: false, error: 'already', message: 'عندك صيدلية مسجلة في الحي ده بالفعل.' });
        return;
      }
      if (result.error === 'name_taken') {
        res.status(409).json({ ok: false, error: 'name_taken', message: 'فيه صيدلية بالاسم ده في الحي.' });
        return;
      }
      res.status(201).json({ ok: true, status: result.pharmacy.status });
    } catch (error) {
      next(error);
    }
  });

  api.post('/districts/:code/pharmacies/:id/approve', requireUser, async (req, res, next) => {
    try {
      const found = await memberDistrict(req, res);
      if (!found) return;
      if (!found.isCoordinator) {
        res.status(403).json({ ok: false, error: 'forbidden', message: 'الموافقة على الصيدليات من حق المنسّق.' });
        return;
      }
      const pharmacy = await store.findPharmacy(db, Number(req.params.id));
      if (!pharmacy || Number(pharmacy.district_id) !== Number(found.district.id)) {
        res.status(404).json({ ok: false, error: 'not_found', message: 'الصيدلية مش في الحي ده.' });
        return;
      }
      await store.approvePharmacy(db, pharmacy.id);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  api.post('/districts/:code/pharmacies/:id/weight', requireUser, async (req, res, next) => {
    try {
      const found = await memberDistrict(req, res);
      if (!found) return;
      const pharmacy = await store.findPharmacy(db, Number(req.params.id));
      if (!pharmacy || Number(pharmacy.district_id) !== Number(found.district.id)) {
        res.status(404).json({ ok: false, error: 'not_found', message: 'الصيدلية مش في الحي ده.' });
        return;
      }
      const mine = found.pharmacy && Number(found.pharmacy.id) === Number(pharmacy.id);
      if (!mine && !found.isCoordinator) {
        res.status(403).json({ ok: false, error: 'forbidden', message: 'الوزن بيتغيّر من صاحب الصيدلية.' });
        return;
      }
      const weight = Number(req.body?.weight);
      if (!Number.isInteger(weight) || weight < 1 || weight > 7) {
        res.status(400).json({ ok: false, error: 'invalid', message: 'الوزن لازم يكون من 1 لـ7.' });
        return;
      }
      await store.setWeight(db, { pharmacyId: pharmacy.id, weight });
      res.json({ ok: true, weight });
    } catch (error) {
      next(error);
    }
  });

  api.post('/districts/:code/blackouts', requireUser, async (req, res, next) => {
    try {
      const found = await memberDistrict(req, res);
      if (!found) return;
      if (!found.pharmacy) {
        res.status(403).json({ ok: false, error: 'forbidden', message: 'الأيام المش متاحة بتتسجل من صاحب الصيدلية.' });
        return;
      }
      const date = String(req.body?.date ?? '');
      if (!DATE_PATTERN.test(date)) {
        res.status(400).json({ ok: false, error: 'invalid', message: 'التاريخ لازم يكون بصيغة سنة-شهر-يوم.' });
        return;
      }
      if (req.body?.remove) {
        await store.removeBlackout(db, { pharmacyId: found.pharmacy.id, date });
      } else {
        await store.addBlackout(db, { pharmacyId: found.pharmacy.id, date });
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  api.post('/districts/:code/draw', requireUser, async (req, res, next) => {
    try {
      const found = await memberDistrict(req, res);
      if (!found) return;
      const month = MONTH_PATTERN.test(String(req.body?.month ?? '')) ? String(req.body.month) : store.currentMonth();
      const result = await store.drawMonth(db, { district: found.district, month, actorId: req.user.id });
      const messages = {
        forbidden: 'السحب من حق المنسّق.',
        already_drawn: 'الشهر ده اتسحب خلاص.',
        no_pharmacies: 'مفيش صيدليات معتمدة في الحي لسه.',
      };
      if (result.error) {
        res.status(result.error === 'forbidden' ? 403 : 409).json({
          ok: false,
          error: result.error,
          message: messages[result.error] ?? 'مش عارف أسحب الشهر.',
        });
        return;
      }
      res.json({ ok: true, proof: result.rotation.proof, drawnAt: result.rotation.drawn_at });
    } catch (error) {
      next(error);
    }
  });

  api.post('/districts/:code/nights/:id/confirm', requireUser, async (req, res, next) => {
    try {
      const found = await memberDistrict(req, res);
      if (!found) return;
      const result = await store.confirmNight(db, {
        district: found.district,
        nightId: Number(req.params.id),
        actorId: req.user.id,
      });
      if (result.error) {
        const messages = {
          not_found: 'الليلة مش موجودة.',
          forbidden: 'التأكيد من حق الصيدلية اللي عليها الليلة.',
          uncovered: 'الليلة دي مش مغطاة أصلًا.',
          past: 'الليلة دي عدّت، مينفعش تتأكد بعدها.',
        };
        const status = result.error === 'forbidden' ? 403 : result.error === 'past' ? 409 : 404;
        res.status(status).json({
          ok: false,
          error: result.error,
          message: messages[result.error] ?? 'مش عارف أسجل التأكيد.',
        });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  api.post('/districts/:code/nights/:id/swap', requireUser, async (req, res, next) => {
    try {
      const found = await memberDistrict(req, res);
      if (!found) return;
      const result = await store.proposeSwap(db, {
        district: found.district,
        nightId: Number(req.params.id),
        actorId: req.user.id,
        toPharmacyId: Number(req.body?.toPharmacyId),
        offeredNightId: req.body?.offeredNightId ? Number(req.body.offeredNightId) : null,
      });
      const messages = {
        not_found: 'الليلة مش موجودة.',
        forbidden: 'التبديل بيتقترح من الصيدلية اللي عليها الليلة.',
        invalid_target: 'الصيدلية اللي هتاخد الليلة مش معتمدة في الحي.',
        same_pharmacy: 'مش ممكن تبدّل مع نفسك.',
        invalid_offered: 'الليلة المعروضة مش بتاعة الصيدلية دي.',
        same_date: 'مش ممكن تبدّل ليلتين في نفس اليوم.',
        already_proposed: 'فيه طلب تبديل مفتوح على الليلة دي.',
        past: 'الليلة دي عدّت، مينفعش تتبدّل بعدها.',
      };
      if (result.error) {
        res.status(result.error === 'forbidden' ? 403 : 409).json({
          ok: false,
          error: result.error,
          message: messages[result.error] ?? 'مش عارف أعمل الطلب.',
        });
        return;
      }
      res.status(201).json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  api.post('/districts/:code/swaps/:id/:decision', requireUser, async (req, res, next) => {
    try {
      const found = await memberDistrict(req, res);
      if (!found) return;
      const decision = req.params.decision === 'accept' ? 'accept' : req.params.decision === 'refuse' ? 'refuse' : null;
      if (!decision) {
        res.status(400).json({ ok: false, error: 'invalid', message: 'القرار مش معروف.' });
        return;
      }
      const result = await store.decideSwap(db, {
        district: found.district,
        swapId: Number(req.params.id),
        actorId: req.user.id,
        decision,
        reason: req.body?.reason,
      });
      const messages = {
        not_found: 'الطلب مش موجود.',
        already_decided: 'الطلب ده اتحسم خلاص.',
        forbidden: 'القرار من حق الصيدلية اللي اتعرض عليها التبديل.',
      };
      if (result.error) {
        res.status(result.error === 'forbidden' ? 403 : 409).json({
          ok: false,
          error: result.error,
          message: messages[result.error] ?? 'مش عارف أسجل القرار.',
        });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  api.get('/n/:code', async (req, res, next) => {
    try {
      const district = await store.findDistrictByCode(db, req.params.code);
      if (!district) {
        res.status(404).json({ ok: false, error: 'not_found', message: 'الحي مش موجود.' });
        return;
      }
      res.json({ ok: true, ...(await publicSchedule(district)) });
    } catch (error) {
      next(error);
    }
  });

  app.use('/api', api);

  app.use((req, res) => {
    if (req.originalUrl.startsWith('/api/')) {
      res.status(404).json({ ok: false, error: 'not_found', message: 'المسار مش موجود.' });
      return;
    }
    res.status(404).type('html').send(notFoundPage({ user: req.user ? withUser(req) : null }));
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (req.originalUrl.startsWith('/api/')) {
      res.status(500).json({ ok: false, error: 'server', message: 'حصل خطأ عندنا. جرّب تاني.' });
      return;
    }
    res.status(500).type('text').send('حصل خطأ عندنا. جرّب تاني.');
  });

  app.locals.db = db;
  return app;
}

if (process.env.NODE_ENV !== 'test' && process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000);
  const app = await createApp({});
  app.listen(port, () => {
    console.log(`نوبتجية شغال على http://localhost:${port}`);
  });
}
