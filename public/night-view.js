// رسم الليالي والعدالة والتبديلات: نفس الكود على السيرفر (الصفحة من غير JS)
// وفي المتصفح (التحديث من الـ API).

export const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const WEEKDAYS = ['الأحد', 'الاتنين', 'التلاتا', 'الأربعا', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

export function dateLabel(date) {
  const value = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(value.getTime())) return esc(date);
  return `${WEEKDAYS[value.getUTCDay()]} ${value.getUTCDate()} ${MONTHS[value.getUTCMonth()]}`;
}

export function monthLabel(month) {
  const [year, mon] = String(month ?? '').split('-').map(Number);
  if (!mon || mon < 1 || mon > 12) return esc(month);
  return `${MONTHS[mon - 1]} ${year}`;
}

export function confirmedLabel(iso, now = new Date()) {
  if (!iso) return null;
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return null;
  const minutes = Math.round((now.getTime() - then.getTime()) / 60000);
  if (minutes < 1) return 'اتأكدت دلوقتي';
  if (minutes < 60) return `اتأكدت قبل ${minutes} دقيقة`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `اتأكدت قبل ${hours} ساعة`;
  return `اتأكدت قبل ${Math.round(hours / 24)} يوم`;
}

export function renderNights(state, viewer, { canSwap = true, today = new Date().toISOString().slice(0, 10) } = {}) {
  const nights = state.nights ?? [];
  if (!nights.length) {
    return `<p class="empty">الشهر ده لسه ماتسحبش. المنسّق بيسحب أول الشهر، وبعدها الليالي بتظهر هنا.</p>`;
  }
  const myPharmacyId = viewer?.pharmacyId ?? null;
  const pendingSwap = new Set(
    (state.swaps ?? []).filter((swap) => swap.status === 'proposed').map((swap) => String(swap.night_id))
  );
  const rows = nights
    .map((night) => {
      const mine = myPharmacyId && Number(night.pharmacy_id) === Number(myPharmacyId);
      const uncovered = night.pharmacy_id == null;
      const confirmed = confirmedLabel(night.confirmed_at);
      const actions = [];
      const ahead = night.date >= today;
      if (mine && !uncovered && !night.confirmed_at && ahead) {
        actions.push(`<button class="button button-small" data-action="confirm" data-night="${esc(night.id)}">مفتوح دلوقتي</button>`);
      }
      if (mine && !uncovered && canSwap && ahead && pendingSwap.has(String(night.id))) {
        actions.push('<span class="small muted">طلب تبديل مفتوح</span>');
      } else if (mine && !uncovered && canSwap && ahead) {
        actions.push(`<button class="link-button small" data-action="swap" data-night="${esc(night.id)}">اقترح تبديل</button>`);
      }
      return `<li class="night${uncovered ? ' is-uncovered' : ''}${mine ? ' is-mine' : ''}">
        <span class="night-date">${dateLabel(night.date)}</span>
        ${Number(state.district?.perNight ?? 1) > 1 ? `<span class="night-slot muted small">ليلة ${esc(night.slot)}</span>` : ''}
        <span class="night-pharmacy">${uncovered ? '<span class="chip is-uncovered">مكشوفة</span>' : esc(night.pharmacy_name)}</span>
        <span class="night-status">${
          uncovered
            ? '<span class="small muted">محدش عليها</span>'
            : confirmed
              ? `<span class="chip is-confirmed">${esc(confirmed)}</span>`
              : '<span class="chip is-scheduled">مفيش تأكيد</span>'
        }</span>
        <span class="night-actions">${actions.join('')}</span>
      </li>`;
    })
    .join('');
  return `<ul class="nights">${rows}</ul>`;
}

export function renderFairness(fairness = []) {
  if (!fairness.length) return `<p class="empty">مفيش صيدليات معتمدة لسه.</p>`;
  const rows = fairness
    .map(
      (row) => `<tr>
        <td>${esc(row.name)}</td>
        <td class="num" dir="ltr">${esc(row.weight)}</td>
        <td class="num" dir="ltr">${esc(row.target)}</td>
        <td class="num" dir="ltr">${esc(row.assigned)}</td>
        <td class="num ${row.difference > 0.6 ? 'over' : row.difference < -0.6 ? 'under' : ''}" dir="ltr">${
          row.difference > 0 ? `+${row.difference}` : row.difference
        }</td>
        <td class="num muted" dir="ltr">${row.carry > 0 ? `+${row.carry}` : row.carry}</td>
      </tr>`
    )
    .join('');
  return `<div class="table-scroll"><table class="fairness">
    <thead><tr><th>الصيدلية</th><th>الوزن</th><th>نصيبها</th><th>اتسند لها</th><th>الفرق</th><th>رصيد قديم</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

export function renderSwaps(swaps = [], viewer = {}) {
  const open = swaps.filter((swap) => swap.status === 'proposed');
  if (!open.length) return `<p class="empty">مفيش طلبات تبديل مفتوحة.</p>`;
  return `<ul class="swaps">${open
    .map((swap) => {
      const mine = viewer.pharmacyId && Number(swap.to_pharmacy_id) === Number(viewer.pharmacyId);
      const offered = swap.offered_date ? ` مقابل ${dateLabel(swap.offered_date)}` : '';
      return `<li class="swap">
        <p class="small"><strong>${esc(swap.from_name)}</strong> عايزة تتبدّل ليلة ${dateLabel(swap.night_date)}${offered} مع <strong>${esc(swap.to_name)}</strong>.</p>
        ${
          mine
            ? `<div class="swap-actions">
                 <button class="button button-small" data-action="accept" data-swap="${esc(swap.id)}">موافق</button>
                 <button class="button button-small button-quiet" data-action="refuse" data-swap="${esc(swap.id)}">مش موافق</button>
               </div>`
            : '<p class="small muted">مستنية رد الصيدلية التانية.</p>'
        }
      </li>`;
    })
    .join('')}</ul>`;
}

export function renderPublicNights(schedule) {
  const nights = schedule.nights ?? [];
  if (!nights.length) return `<p class="empty">مفيش جدول منشور للشهر ده لسه.</p>`;
  return `<ul class="public-nights">${nights
    .map((night) => {
      const confirmed = confirmedLabel(night.confirmedAt);
      const status =
        night.status === 'uncovered'
          ? '<span class="chip is-uncovered">مكشوفة</span>'
          : night.status === 'confirmed'
            ? `<span class="chip is-confirmed">${esc(confirmed)}</span>`
            : '<span class="chip is-scheduled">مفيش تأكيد لسه</span>';
      return `<li class="public-night is-${esc(night.status)}">
        <span class="public-date">${dateLabel(night.date)}</span>
        <span class="public-pharmacy">${night.pharmacy ? esc(night.pharmacy.name) : 'مفيش صيدلية مسجلة'}</span>
        ${status}
      </li>`;
    })
    .join('')}</ul>`;
}
