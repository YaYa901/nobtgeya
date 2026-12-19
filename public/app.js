import { dateLabel, esc, renderFairness, renderNights, renderPublicNights, renderSwaps } from '/night-view.js';

const meta = document.querySelector('meta[name="csrf"]');
const csrf = meta?.content ?? '';
const page = document.body.dataset.page;
const districtCode = document.body.dataset.district;

let state = null;
let viewer = { isCoordinator: false, pharmacyId: null };
let month = new URLSearchParams(location.search).get('month') ?? '';

function toast(message, kind = 'error') {
  let node = document.querySelector('.toast');
  if (!node) {
    node = document.createElement('div');
    node.className = 'toast';
    document.body.append(node);
  }
  node.textContent = message;
  node.dataset.kind = kind;
  node.classList.add('is-visible');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove('is-visible'), 4200);
}

async function call(url, { method = 'POST', body } = {}) {
  const response = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message ?? 'حصل خطأ، جرّب تاني.');
  return data;
}

function formBody(form) {
  const data = {};
  for (const [key, value] of new FormData(form).entries()) {
    if (key === '_csrf') continue;
    data[key] = value;
  }
  return data;
}

document.addEventListener('submit', async (event) => {
  const form = event.target.closest('form[data-api]');
  if (!form) return;
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    const body = formBody(form);
    let url = form.dataset.api;
    const codeField = form.dataset.codeField;
    if (codeField) {
      const code = String(body[codeField] ?? '').trim().toUpperCase();
      delete body[codeField];
      if (!code) throw new Error('اكتب كود الحي.');
      url = url.replace(':code', encodeURIComponent(code));
    }
    const result = await call(url, { method: form.dataset.method ?? 'POST', body });
    if (form.dataset.redirect === 'district' && result.code) {
      location.href = `/d/${encodeURIComponent(result.code)}`;
      return;
    }
    form.reset();
    toast('تم.', 'ok');
    if (form.dataset.reload) setTimeout(() => location.reload(), 400);
  } catch (error) {
    toast(error.message);
  } finally {
    if (button) button.disabled = false;
  }
});

document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  button.disabled = true;
  try {
    if (action === 'confirm') {
      await call(`/api/districts/${districtCode}/nights/${button.dataset.night}/confirm`);
      toast('اتسجل إنك فاتح الليلة دي.', 'ok');
    } else if (action === 'approve') {
      await call(`/api/districts/${districtCode}/pharmacies/${button.dataset.pharmacy}/approve`);
      toast('الصيدلية اتاعتمدت.', 'ok');
    } else if (action === 'accept' || action === 'refuse') {
      await call(`/api/districts/${districtCode}/swaps/${button.dataset.swap}/${action}`);
      toast(action === 'accept' ? 'التبديل اتم.' : 'رفضت التبديل.', 'ok');
    } else if (action === 'swap') {
      openSwapDialog(button.dataset.night);
      button.disabled = false;
      return;
    }
    await refresh();
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
});

function openSwapDialog(nightId) {
  if (!state) return;
  const night = state.nights.find((item) => String(item.id) === String(nightId));
  if (!night) return;
  const others = state.pharmacies.filter(
    (item) => item.status === 'approved' && Number(item.id) !== Number(viewer.pharmacyId)
  );
  if (!others.length) {
    toast('مفيش صيدلية تانية معتمدة تتبدّل معاها.');
    return;
  }
  const myNights = state.nights.filter(
    (item) => Number(item.pharmacy_id) === Number(viewer.pharmacyId) && String(item.id) !== String(nightId)
  );
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog';
  dialog.innerHTML = `
    <form method="dialog" class="stack">
      <h2>اقترح تبديل</h2>
      <p class="small muted">ليلة ${dateLabel(night.date)} مع مين؟ لو عايز تدّي ليلة تانية بدالها، اختارها.</p>
      <label class="field"><span>الصيدلية</span>
        <select name="toPharmacyId" required>
          ${others.map((item) => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('')}
        </select>
      </label>
      <label class="field"><span>مقابل ليلة من عندك (اختياري)</span>
        <select name="offeredNightId">
          <option value="">من غير مقابل</option>
          ${myNights.map((item) => `<option value="${esc(item.id)}">${dateLabel(item.date)}</option>`).join('')}
        </select>
      </label>
      <div class="dialog-actions">
        <button class="button" value="send" type="submit">ابعت الطلب</button>
        <button class="button button-quiet" value="cancel" type="submit" formnovalidate>إلغاء</button>
      </div>
    </form>`;
  document.body.append(dialog);
  dialog.showModal();
  dialog.addEventListener('close', async () => {
    if (dialog.returnValue !== 'send') {
      dialog.remove();
      return;
    }
    const form = dialog.querySelector('form');
    const body = {
      toPharmacyId: Number(form.toPharmacyId.value),
      offeredNightId: form.offeredNightId.value ? Number(form.offeredNightId.value) : null,
    };
    dialog.remove();
    try {
      await call(`/api/districts/${districtCode}/nights/${nightId}/swap`, { body });
      toast('الطلب اتبعت للصيدلية التانية.', 'ok');
      await refresh();
    } catch (error) {
      toast(error.message);
    }
  });
}

function paint() {
  if (!state) return;
  const nightsNode = document.getElementById('nights');
  if (nightsNode) nightsNode.innerHTML = renderNights(state, viewer, { today: state.today });
  const fairnessNode = document.getElementById('fairness');
  if (fairnessNode) fairnessNode.innerHTML = renderFairness(state.fairness);
  const swapsNode = document.getElementById('swaps');
  if (swapsNode) swapsNode.innerHTML = renderSwaps(state.swaps, viewer);
  const statValues = document.querySelectorAll('.stat-row .stat-value');
  if (statValues.length === 4) {
    statValues[0].textContent = state.stats.totalSlots;
    statValues[1].textContent = state.stats.uncovered;
    statValues[1].classList.toggle('is-bad', state.stats.uncovered > 0);
    statValues[2].textContent = state.stats.confirmed;
    statValues[3].textContent = state.stats.approvedPharmacies;
  }
}

async function refresh() {
  if (page !== 'district') return;
  const query = month ? `?month=${encodeURIComponent(month)}` : '';
  try {
    const response = await fetch(`/api/districts/${districtCode}${query}`, { credentials: 'same-origin' });
    if (!response.ok) return;
    const data = await response.json();
    state = { ...data, district: { ...data.district } };
    viewer = data.viewer;
    paint();
  } catch {
    // الصفحة بتفضل زي ما هي لو النت قطع
  }
}

async function refreshPublic() {
  try {
    const response = await fetch(`/api/n/${districtCode}`);
    if (!response.ok) return;
    const data = await response.json();
    const node = document.getElementById('public-nights');
    if (node) node.innerHTML = renderPublicNights(data);
  } catch {
    // نفس الحكاية
  }
}

if (page === 'district') {
  refresh();
  setInterval(refresh, 45_000);
} else if (page === 'public') {
  setInterval(refreshPublic, 60_000);
}
