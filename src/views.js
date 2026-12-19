import { esc, monthLabel, renderFairness, renderNights, renderPublicNights, renderSwaps } from '../public/night-view.js';

const csrfField = (csrf) => `<input type="hidden" name="_csrf" value="${esc(csrf)}">`;

function layout({ title, description, body, user = null, active = '', scripts = true, page = '', district = '' }) {
  const link = (href, label, key) =>
    `<a class="nav-link${active === key ? ' is-active' : ''}" href="${href}">${label}</a>`;
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#16262e">
<meta name="csrf" content="${esc(user?.csrf ?? '')}">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%2316262e'/%3E%3Cpath d='M16 6a10 10 0 1 0 0 20 8 8 0 0 1 0-20z' fill='%23e9c46a'/%3E%3C/svg%3E">
<link rel="stylesheet" href="/styles.css">
</head>
<body data-page="${esc(page)}" data-district="${esc(district)}">
<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="/">
      <span class="brand-mark">نوبتجية</span>
      <span class="brand-note">مناوبة الليل بين الصيدليات</span>
    </a>
    <nav class="nav">
      ${
        user
          ? `${link('/app', 'أحواضي', 'app')}${link('/privacy', 'الخصوصية', 'privacy')}
             <form class="inline" method="post" action="/logout">${csrfField(user.csrf)}<button class="link-button" type="submit">خروج</button></form>`
          : `${link('/login', 'دخول', 'login')}${link('/signup', 'حساب جديد', 'signup')}`
      }
    </nav>
  </div>
</header>
<main class="wrap">
${body}
</main>
<footer class="site-footer">
  <div class="wrap footer-inner">
    <p class="small muted">نوبتجية أداة تنسيق بين صيدليات الحي: الجدول من الصيدليات نفسها، مش جدول رسمي من النقابة أو الإدارة الصحية.</p>
    <p class="small"><a href="/privacy">الخصوصية</a></p>
  </div>
</footer>
${scripts ? '<script type="module" src="/app.js"></script>' : ''}
</body>
</html>`;
}

export function landingPage({ user = null } = {}) {
  const body = `
  <section class="hero">
    <div class="hero-copy">
      <p class="eyebrow">لمناوبة الليل بين صيدليات الحي</p>
      <h1>العدل في النوبتجية يتحدد مرة واحدة، ويتحسب بالوزن مش بالزعيق</h1>
      <p class="lead">في كل حي، الصيدليات بيتبادلوا ليالي المناوبة بالكلام في جروب واتساب: واحدة بتقول إنها خدت أكتر، والتانية بتقول إن عندها ظروف، واللي واقف على الباب الساعة ٢ بالليل مش عارف مين فاتح فعلًا. نوبتجية بتحوّل الاتفاق لجدول محسوب: كل صيدلية بتعلن وزنها، والتوزيع بيتحسب بنسبة وزنها مع رصيد بيمتد بين الشهور، والتبديل بعد كده محتاج موافقة الطرفين.</p>
      <div class="hero-actions">
        <a class="button" href="/signup">افتح حي</a>
        <a class="button button-quiet" href="/login">عندي حساب</a>
      </div>
      <p class="small muted">الجدول اللي بيطلع من هنا من الصيدليات نفسها، ومش بديل عن الجدول الرسمي.</p>
    </div>
    <div class="mock panel">
      <div class="mock-head">
        <span class="mock-title">حي الجامعة</span>
        <span class="chip is-confirmed">اتسحب ١ ديسمبر</span>
      </div>
      <ul class="nights mock-nights">
        <li class="night is-mine"><span class="night-date">السبت ٣ يناير</span><span class="night-pharmacy">صيدلية النور</span><span class="chip is-confirmed">اتأكدت قبل ساعة</span></li>
        <li class="night"><span class="night-date">الأحد ٤ يناير</span><span class="night-pharmacy">صيدلية الشفا</span><span class="chip is-scheduled">مفيش تأكيد</span></li>
        <li class="night"><span class="night-date">الاتنين ٥ يناير</span><span class="night-pharmacy">صيدلية الرحمة</span><span class="chip is-scheduled">مفيش تأكيد</span></li>
      </ul>
      <table class="fairness mock-fairness">
        <thead><tr><th>الصيدلية</th><th>وزن</th><th>نصيب</th><th>مسند</th></tr></thead>
        <tbody>
          <tr><td>النور</td><td class="num">3</td><td class="num">12.4</td><td class="num">12</td></tr>
          <tr><td>الشفا</td><td class="num">2</td><td class="num">8.3</td><td class="num">9</td></tr>
          <tr><td>الرحمة</td><td class="num">1</td><td class="num">4.1</td><td class="num">4</td></tr>
        </tbody>
      </table>
    </div>
  </section>

  <section class="features">
    <article class="feature">
      <h2>عدل بالوزن</h2>
      <p>مش توزيع بالتساوي: كل صيدلية بتعلن وزنها من ١ لـ٧ ليالي في الأسبوع، ونصيبها في الشهر بيتحسب بنسبتها من مجموع الأوزان. اللي غطّى زيادة الشهر اللي فات بياخد أقل الشهر ده.</p>
    </article>
    <article class="feature">
      <h2>سحب واحد بسجل</h2>
      <p>التوزيع بيتعمل مرة واحدة أول الشهر بترتيب عشوائي مبذور وحساب للأوزان، وبيتسجل وقته وبصمته والأوزان اللي اتحسب عليها — أي صيدلية تقدر تراجعه.</p>
    </article>
    <article class="feature">
      <h2>تبديل بموافقة الطرفين</h2>
      <p>محدش بيغيّر ليلة لوحده. الصيدلية بتقترح تبديل، والتانية تقبل أو ترفض. والليلة اللي تفضل من غير صيدلية بتظهر «مكشوفة» بدل ما تتخبى.</p>
    </article>
  </section>

  <section class="honest">
    <h2>حدود لازم تعرفها</h2>
    <p>الجدول ده من الصيدليات نفسها ومش جدول رسمي من النقابة أو الإدارة الصحية. كل ليلة بتظهر بحالة تأكيدها: لو الصيدلية مأكدتش إنها فاتحة، الصفحة بتقول «مفيش تأكيد» ومش بتدّعي إنها فاتحة. ولو حد وقف على الباب وملقاش حد، فده خطر حقيقي والأداة بتوريه بدل ما تخفيه.</p>
  </section>`;
  return layout({
    title: 'نوبتجية — مناوبة الليل بين صيدليات الحي',
    description: 'تنسيق مناوبات الليل بين صيدليات حي واحد: توزيع عادل بالوزن، سجل سحب ثابت، وتبديل بموافقة الطرفين.',
    body,
    user,
  });
}

export function authPage({ mode = 'login', csrf = '', errors = [], values = {} }) {
  const isSignup = mode === 'signup';
  const body = `
  <section class="auth">
    <div class="auth-card">
      <h1>${isSignup ? 'حساب جديد' : 'دخول'}</h1>
      <p class="muted">${isSignup ? 'الحساب لصاحب صيدلية أو لمنسّق الحي.' : 'ادخل عشان تشوف حيّك ومناوباتك.'}</p>
      ${errors.length ? `<ul class="errors">${errors.map((error) => `<li>${esc(error)}</li>`).join('')}</ul>` : ''}
      <form method="post" action="${isSignup ? '/signup' : '/login'}" class="stack">
        ${csrfField(csrf)}
        ${isSignup ? `<label class="field"><span>اسمك</span><input name="name" value="${esc(values.name ?? '')}" required maxlength="60" autocomplete="name"></label>` : ''}
        <label class="field"><span>البريد الإلكتروني</span><input type="email" name="email" value="${esc(values.email ?? '')}" required autocomplete="email"></label>
        <label class="field"><span>كلمة المرور</span><input type="password" name="password" required minlength="8" autocomplete="${isSignup ? 'new-password' : 'current-password'}"></label>
        <button class="button" type="submit">${isSignup ? 'إنشاء الحساب' : 'دخول'}</button>
      </form>
      <p class="small muted">${isSignup ? 'عندك حساب؟ <a href="/login">ادخل</a>' : 'مش عندك حساب؟ <a href="/signup">اعمل واحد</a>'}</p>
    </div>
  </section>`;
  return layout({
    title: isSignup ? 'حساب جديد — نوبتجية' : 'دخول — نوبتجية',
    description: 'دخول صاحب الصيدلية أو منسّق الحي.',
    body,
  });
}

export function dashboardPage({ user, districts, csrf }) {
  const body = `
  <section class="dash">
    <header class="dash-head">
      <div>
        <p class="eyebrow">أهلًا ${esc(user.name)}</p>
        <h1>أحواضي</h1>
      </div>
      <p class="muted small">${districts.length ? `${districts.length} حي` : 'لسه مفيش أحياء'}</p>
    </header>
    <div class="dash-grid">
      <div class="panel">
        <h2>الأحياء اللي إنت فيها</h2>
        ${
          districts.length
            ? `<div class="district-list">${districts
                .map(
                  (district) => `<a class="district-card" href="/d/${esc(district.code)}">
                    <div class="district-card-head">
                      <h3>${esc(district.name)}</h3>
                      <span class="chip is-open">${esc(district.city)}</span>
                    </div>
                    <p class="small muted">${district.pharmacy_count} صيدلية معتمدة · ${district.per_night} في الليلة · كود ${esc(district.code)}</p>
                    <p class="small">${
                      Number(district.uncovered_count) > 0
                        ? `<span class="chip is-uncovered">${district.uncovered_count} ليلة مكشوفة</span>`
                        : '<span class="muted">مفيش ليالي مكشوفة</span>'
                    }${Number(district.pending_count) > 0 ? ` <span class="chip is-scheduled">${district.pending_count} طلب انضمام</span>` : ''}</p>
                  </a>`
                )
                .join('')}</div>`
            : '<p class="empty">افتح حي جديد أو اطلب الانضمام بكود من المنسّق.</p>'
        }
      </div>
      <div class="side">
        <section class="panel">
          <h2>حي جديد (إنت المنسّق)</h2>
          <form class="stack" data-api="/api/districts" data-method="POST" data-redirect="district">
            ${csrfField(csrf)}
            <label class="field"><span>اسم الحي</span><input name="name" required maxlength="60" placeholder="حي الجامعة"></label>
            <label class="field"><span>المدينة / المحافظة</span><input name="city" required maxlength="60" placeholder="أسيوط"></label>
            <label class="field"><span>عدد الصيدليات في الليلة</span><input name="perNight" type="number" min="1" max="5" value="1" required></label>
            <button class="button" type="submit">افتح الحي</button>
            <p class="small muted">بيتولّد كود، وتبعته للصيدليات عشان تطلب الانضمام.</p>
          </form>
        </section>
        <section class="panel">
          <h2>انضم لحي بكود</h2>
          <form class="stack" data-api="/api/districts/:code/pharmacies" data-method="POST" data-code-field="code" data-reload="1">
            ${csrfField(csrf)}
            <label class="field"><span>كود الحي</span><input name="code" required maxlength="10" placeholder="A7K2M9" autocapitalize="characters"></label>
            <label class="field"><span>اسم الصيدلية</span><input name="name" required maxlength="60" placeholder="صيدلية النور"></label>
            <label class="field"><span>المنطقة</span><input name="area" maxlength="60" placeholder="شارع الجمهورية"></label>
            <label class="field"><span>وزنك: كام ليلة في الأسبوع؟</span><input name="weight" type="number" min="1" max="7" value="2" required></label>
            <button class="button button-quiet" type="submit">ابعت طلب الانضمام</button>
            <p class="small muted">الطلب بيظهر للمنسّق عشان يعتمده.</p>
          </form>
        </section>
      </div>
    </div>
  </section>`;
  return layout({
    title: 'أحواضي — نوبتجية',
    description: 'أحياء الصيدليات ومناوباتها.',
    body,
    user,
    active: 'app',
    page: 'dashboard',
  });
}

export function districtPage({ user, state, isCoordinator, pharmacy, months }) {
  const { district, month, stats, rotation } = state;
  const today = new Date().toISOString().slice(0, 10);
  const viewer = { isCoordinator, pharmacyId: pharmacy ? Number(pharmacy.id) : null };
  const monthLinks = months
    .map(
      (value) =>
        `<a class="month-link${value === month ? ' is-active' : ''}" href="/d/${esc(district.code)}?month=${esc(value)}">${monthLabel(value)}</a>`
    )
    .join('');
  const pending = state.pharmacies.filter((item) => item.status === 'pending');
  const myBlackouts = state.blackouts.filter((item) => pharmacy && Number(item.pharmacy_id) === Number(pharmacy.id));

  const body = `
  <section class="district-page">
    <header class="district-head">
      <div>
        <h1>${esc(district.name)}</h1>
        <p class="muted">${esc(district.city)} · ${district.per_night} صيدلية في الليلة · كود ${esc(district.code)}</p>
      </div>
      <div class="district-actions">
        <a class="link-button small" href="/n/${esc(district.code)}" target="_blank" rel="noopener">صفحة الجمهور</a>
        <div class="month-switch">${monthLinks}</div>
      </div>
    </header>

    <div class="stat-row">
      <div class="stat"><p class="stat-label">ليالي الشهر</p><p class="stat-value">${stats.totalSlots}</p></div>
      <div class="stat"><p class="stat-label">مكشوفة</p><p class="stat-value${stats.uncovered ? ' is-bad' : ''}">${stats.uncovered}</p></div>
      <div class="stat"><p class="stat-label">متأكدة</p><p class="stat-value">${stats.confirmed}</p></div>
      <div class="stat"><p class="stat-label">صيدليات معتمدة</p><p class="stat-value">${stats.approvedPharmacies}</p></div>
    </div>

    ${
      rotation
        ? `<p class="rotation small muted">اتسحب في ${esc(String(rotation.drawn_at).slice(0, 10))} · بصمة ${esc(String(rotation.proof).slice(0, 16))}…</p>`
        : ''
    }

    <div class="district-grid">
      <div class="main-col">
        <section class="panel">
          <div class="panel-head">
            <h2>ليالي ${monthLabel(month)}</h2>
            <p class="small muted">«مفتوح دلوقتي» بتسجلها الصيدلية نفسها على ليلتها، وصفحة الجمهور بتعرض الحالة زي ما هي.</p>
          </div>
          <div id="nights">${renderNights({ nights: state.nights, swaps: state.swaps, district: { perNight: district.per_night } }, viewer, { today })}</div>
        </section>

        <section class="panel">
          <h2>العدالة</h2>
          <div id="fairness">${renderFairness(state.fairness)}</div>
          <p class="small muted">الفرق بين النصيب والمسند. الرصيد القديم تراكم الشهور اللي فاتت وبيتخصم من نصيب الشهر الجاي.</p>
        </section>
      </div>

      <div class="side">
        ${
          isCoordinator
            ? `<section class="panel">
                <h2>السحب والاعتماد</h2>
                <form class="stack" data-api="/api/districts/${esc(district.code)}/draw" data-method="POST" data-reload="1">
                  <input type="hidden" name="month" value="${esc(month)}">
                  <button class="button" type="submit"${rotation ? ' disabled' : ''}>${rotation ? 'الشهر ده اتسحب' : 'اسحب ليالي الشهر'}</button>
                </form>
                <p class="small muted">السحب بيحترم أوزان الصيدليات وأيامها المش متاحة، وبيتسجل مرة واحدة.</p>
                ${
                  pending.length
                    ? `<h3 class="sub-head">طلبات انضمام</h3><ul class="pending">${pending
                        .map(
                          (item) => `<li><span>${esc(item.name)} <span class="muted small">وزن ${esc(item.weight)}</span></span><button class="button button-small" data-action="approve" data-pharmacy="${esc(item.id)}">اعتمد</button></li>`
                        )
                        .join('')}</ul>`
                    : ''
                }
              </section>`
            : ''
        }

        ${
          pharmacy
            ? `<section class="panel">
                <h2>صيدليتك</h2>
                <p class="small">${esc(pharmacy.name)} · ${pharmacy.status === 'approved' ? 'معتمدة' : 'بانتظار الاعتماد'}</p>
                <form class="stack" data-api="/api/districts/${esc(district.code)}/pharmacies/${esc(pharmacy.id)}/weight" data-method="POST" data-reload="1">
                  <label class="field"><span>وزنك (ليالي في الأسبوع)</span><input name="weight" type="number" min="1" max="7" value="${esc(pharmacy.weight)}" required></label>
                  <button class="button button-quiet button-small" type="submit">حدّث الوزن</button>
                </form>
                <form class="stack" data-api="/api/districts/${esc(district.code)}/blackouts" data-method="POST" data-reload="1">
                  <label class="field"><span>يوم مش متاح</span><input name="date" type="date" required></label>
                  <button class="link-button small" type="submit">سجّل اليوم</button>
                </form>
                <p class="small muted">${
                  myBlackouts.length
                    ? `أيامك المش متاحة: ${myBlackouts.map((item) => esc(item.date)).join('، ')}`
                    : 'مسجلتش أيام مش متاحة الشهر ده.'
                }</p>
              </section>`
            : ''
        }

        <section class="panel">
          <h2>طلبات التبديل</h2>
          <div id="swaps">${renderSwaps(state.swaps, viewer)}</div>
        </section>
      </div>
    </div>
  </section>`;
  return layout({
    title: `${district.name} — نوبتجية`,
    description: `مناوبات ${district.name}.`,
    body,
    user,
    active: 'app',
    page: 'district',
    district: district.code,
  });
}

export function publicPage({ schedule }) {
  const body = `
  <section class="public-page">
    <header class="public-head">
      <p class="eyebrow">${esc(schedule.district.city)}</p>
      <h1>مناوبة ${esc(schedule.district.name)}</h1>
      <p class="muted">الليالي الجاية · ${monthLabel(schedule.month)}</p>
    </header>
    <p class="notice is-warn">
      الجدول ده جاي من الصيدليات نفسها، ومش جدول رسمي من النقابة أو الإدارة الصحية.
      ولو صيدلية مأكدتش إنها فاتحة، هتلاقي مكتوب عليها «مفيش تأكيد لسه» — يعني اتصل قبل ما تروح، مش يعني إنها مقفولة.
    </p>
    <section class="panel">
      <div id="public-nights">${renderPublicNights(schedule)}</div>
    </section>
    <p class="small muted">الصفحة بتحدّث نفسها كل دقيقة. لو ليلة مكتوب عليها «مكشوفة» وحالتك طارئة، اتصل بالإسعاف على ١٢٣.</p>
  </section>`;
  return layout({
    title: `مناوبة ${schedule.district.name}`,
    description: `جدول مناوبة الليل في ${schedule.district.name}، من الصيدليات نفسها.`,
    body,
    page: 'public',
    district: schedule.district.code,
  });
}

export function privacyPage({ user = null } = {}) {
  const body = `
  <section class="prose">
    <h1>الخصوصية</h1>
    <h2>اللي بيتخزن</h2>
    <ul>
      <li>من الحساب: الاسم، البريد، وهاش كلمة المرور (scrypt).</li>
      <li>من الصيدلية: اسمها، منطقتها، وزنها، وأيامها المش متاحة.</li>
      <li>من الجدول: الليالي، مين عليها، وتأكيد الصيدلية إنها فاتحة ووقته.</li>
    </ul>
    <h2>اللي بيظهر للناس</h2>
    <p>صفحة الجمهور بتعرض اسم الصيدلية ومنطقتها والليلة وحالة التأكيد. مفيش أرقام تليفونات ولا بيانات أصحاب الصيدليات.</p>
    <h2>اللي مش بيتخزن</h2>
    <p>مفيش موقع جغرافي ولا تتبّع، ومفيش بيانات دفع.</p>
  </section>`;
  return layout({
    title: 'الخصوصية — نوبتجية',
    description: 'اللي بيتخزن في نوبتجية.',
    body,
    user,
    active: 'privacy',
  });
}

export function notFoundPage({ user = null } = {}) {
  const body = `
  <section class="prose">
    <h1>الصفحة مش موجودة</h1>
    <p>الرابط ده مش بيوصل لحاجة. <a href="/">ارجع للصفحة الرئيسية</a>.</p>
  </section>`;
  return layout({
    title: 'الصفحة مش موجودة — نوبتجية',
    description: 'الرابط مش موجود.',
    body,
    user,
    scripts: false,
  });
}
