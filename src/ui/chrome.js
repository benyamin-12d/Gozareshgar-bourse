import { getMarketStatus } from '../domain/marketTime.js';
import {
  formatDateTimeFa,
  formatJalaliDate,
  formatNumber,
  formatPercent,
  formatSignedNumber,
  formatTradeDate,
} from '../utils/format.js';
import { esc, icon } from '../utils/html.js';

export const NAV_ITEMS = [
  { id: 'daily', label: 'گزارش روزانه', icon: 'daily' },
  { id: 'radar', label: 'رادار بازار', icon: 'radar' },
  { id: 'manage', label: 'مدیریت سهام', icon: 'manage' },
  { id: 'conditions', label: 'شرایط گزارش', icon: 'conditions' },
];

function indexChangeMarkup(index) {
  if (!index || index.value === null || index.value === undefined) {
    return '<span class="muted">شاخص در دسترس نیست</span>';
  }
  const pct = index.changePct;
  const tone = !Number.isFinite(pct) || pct === 0 ? 'neutral' : pct > 0 ? 'positive' : 'negative';
  return `<span class="index-change ${tone}">${icon(pct > 0 ? 'trendUp' : pct < 0 ? 'trendDown' : 'info', 15)} ${formatSignedNumber(index.change, 0)} <span class="index-pct">(${formatPercent(pct, { signed: true, digits: 2 })})</span></span>`;
}

export function renderHeader(state) {
  const status = state.marketStatus || getMarketStatus(state.now);
  const index = state.marketIndex;
  const session = state.sessionInfo;
  const updated = state.snapshotFetchedAt ? formatDateTimeFa(state.snapshotFetchedAt) : null;
  const sessionDateText = session?.tradeDate ? formatTradeDate(session.tradeDate) : null;
  let sourceLabel = 'بدون داده';
  let sourceTone = 'cached';
  if (state.offline) {
    sourceLabel = 'آفلاین';
    sourceTone = 'offline';
  } else if (session && state.stocks.length > 0) {
    if (session.isLive) {
      sourceLabel = 'زنده';
      sourceTone = 'live';
    } else if (session.closingInfo) {
      sourceLabel = `اطلاعات پایانی ${formatNumber(session.closingInfo.count)} نماد`;
      sourceTone = 'cached';
    } else if (session.source === 'daily') {
      sourceLabel = sessionDateText ? `رسمی جلسهٔ ${sessionDateText}` : 'رسمی جلسه';
      sourceTone = 'cached';
    } else if (session.isPartial) {
      sourceLabel = sessionDateText ? `ثبت جلسهٔ ${sessionDateText}` : 'آخرین ثبت جلسه';
      sourceTone = 'cached';
    } else {
      sourceLabel = sessionDateText ? `جلسهٔ ${sessionDateText}` : 'دادهٔ ذخیره‌شده';
      sourceTone = 'cached';
    }
  } else if (state.stocks.length > 0) {
    sourceLabel = state.snapshotFromCache ? 'دادهٔ ذخیره‌شده' : 'زنده';
    sourceTone = state.snapshotFromCache ? 'cached' : 'live';
  }
  const tradeDate = session?.tradeDate || index?.tradeDate || state.tradingDates?.[0] || null;
  return `
    <div class="header-top">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">${icon('trendUp', 24)}</span>
        <div class="brand-text">
          <h1>گزارش‌گر بورس</h1>
          <p>بورس تهران و فرابورس</p>
        </div>
      </div>
      <div class="header-actions">
        <button type="button" class="icon-btn header-btn" data-action="open-diagnostics" aria-label="تشخیص اتصال" title="تشخیص اتصال">
          ${icon('wifi', 21)}
        </button>
        <button type="button" class="icon-btn header-btn ${state.marketLoading ? 'spinning' : ''}" data-action="refresh-market" aria-label="به‌روزرسانی دستی دادهٔ بازار" title="به‌روزرسانی دستی">
          ${icon('refresh', 21)}
        </button>
      </div>
    </div>
    <div class="header-meta">
      <span class="header-date">${icon('clock', 15)} ${esc(formatJalaliDate(state.now, { weekday: true }))}</span>
      <span class="status-pill status-${status.code}"><span class="status-dot" aria-hidden="true"></span>${esc(status.label)}</span>
      <span class="source-pill source-${sourceTone}">${esc(sourceLabel)}${updated ? `<span class="source-time">${esc(updated)}</span>` : ''}</span>
    </div>
    <div class="index-box">
      <div class="index-main">
        <div class="index-label">شاخص کل${tradeDate && !session?.isLive ? ` <span class="index-session">آخرین جلسه: ${esc(formatTradeDate(tradeDate))}</span>` : ''}</div>
        <div class="index-value">${index?.value !== null && index?.value !== undefined ? formatNumber(index.value, { max: 0 }) : '—'}</div>
      </div>
      <div class="index-side">${indexChangeMarkup(index)}</div>
    </div>
  `;
}

export function renderBottomNav(state) {
  return NAV_ITEMS.map((item) => {
    const active = state.view === item.id;
    return `<button type="button" class="nav-btn ${active ? 'active' : ''}" data-nav="${item.id}" aria-current="${active ? 'page' : 'false'}">
      <span class="nav-icon">${icon(item.icon, 22)}</span>
      <span class="nav-label">${esc(item.label)}</span>
    </button>`;
  }).join('');
}

export function renderFooter() {
  return `<footer class="app-footer" id="app-footer">
    <div class="credit-block">
      <p class="credit-line">ساخته شده با <span class="credit-heart" role="img" aria-label="قلب قرمز">❤</span> توسط</p>
      <p class="credit-names">بنیامین دلاوری و مصطفی حشمت</p>
      <a class="credit-link" href="https://t.me/Abnous_oss" target="_blank" rel="noopener noreferrer">کانال تلگرام آبنوس</a>
    </div>
  </footer>`;
}

function progressBanner(title, detail, percent = null) {
  const width = percent === null ? null : Math.max(0, Math.min(100, percent));
  return `<div class="job-banner" role="status">
    <div class="job-head">
      <span class="job-title">${icon('refresh', 16, 'spin')} ${esc(title)}</span>
      ${detail ? `<span class="job-detail">${esc(detail)}</span>` : ''}
    </div>
    <div class="progress-track" aria-hidden="true"><div class="progress-fill ${width === null ? 'indeterminate' : ''}" ${width === null ? '' : `style="width:${width}%"`}></div></div>
  </div>`;
}

export function renderJobStatus(state) {
  const parts = [];
  if (state.marketLoading) {
    parts.push(progressBanner('در حال بررسی وضعیت بازار و دریافت دادهٔ جلسه…', 'کمی صبر کنید'));
  }
  if (state.watchlistJob?.running) {
    const { done = 0, total = 0, message } = state.watchlistJob;
    const pct = total > 0 ? (done / total) * 100 : null;
    parts.push(
      progressBanner(
        message || 'در حال تکمیل اطلاعات واچ‌لیست…',
        total > 0 ? `${formatNumber(done)} از ${formatNumber(total)}` : '',
        pct,
      ),
    );
  }
  if (state.volumeBuild?.running) {
    const { done = 0, total = 0 } = state.volumeBuild;
    const pct = total > 0 ? (done / total) * 100 : 0;
    parts.push(
      progressBanner(
        `در حال ساخت میانگین حجم ${formatNumber(state.settings.volume_avg_days)} روزه…`,
        `${formatNumber(done)} از ${formatNumber(total)} روز`,
        pct,
      ),
    );
  }
  if (state.sectorRefresh?.running) {
    const { done = 0, total = 0 } = state.sectorRefresh;
    const pct = total > 0 ? (done / total) * 100 : 0;
    parts.push(
      progressBanner('در حال دریافت P/E صنایع…', `${formatNumber(done)} از ${formatNumber(total)} صنعت`, pct),
    );
  }
  return parts.join('');
}

export function renderNotices(state, { marketError = true } = {}) {
  const parts = [];
  if (state.offline) {
    parts.push(
      `<div class="notice notice-offline" role="status">${icon('cloudOff', 18)}<span>آفلاین — دادهٔ آخرین به‌روزرسانی نمایش داده می‌شود. مدیریت سهام و شرایط گزارش بدون اینترنت کار می‌کنند.</span></div>`,
    );
  }
  if (marketError && state.marketError) {
    parts.push(
      `<div class="notice notice-error" role="alert">${icon('alert', 18)}<div class="notice-body"><strong>دریافت دادهٔ بازار ناموفق بود</strong><span>${esc(state.marketError)}</span><button type="button" class="link-btn" data-action="refresh-market">تلاش دوباره</button></div></div>`,
    );
  }
  const session = state.sessionInfo;
  if (session && state.stocks.length > 0 && !session.isLive) {
    const dateText = session.tradeDate ? formatTradeDate(session.tradeDate) : '';
    if (session.closingInfo) {
      const ci = session.closingInfo;
      const ciDate = ci.date ? formatTradeDate(ci.date) : dateText;
      const fetched = ci.fetchedAt ? formatDateTimeFa(ci.fetchedAt) : '';
      const baseNote =
        ci.baseDate && Number(ci.baseDate) !== Number(ci.date)
          ? ` سایر نمادها از رکورد جلسهٔ ${esc(formatTradeDate(ci.baseDate))} هستند.`
          : '';
      parts.push(
        `<div class="notice notice-warning" role="status">${icon('info', 18)}<span>فایل رسمی پایان جلسهٔ ${esc(ciDate)} هنوز منتشر نشده یا کامل نیست؛ قیمت، حجم، ارزش و تعداد معاملات ${formatNumber(ci.count)} نماد واچ‌لیست از اطلاعات پایانی تک‌نمادها${fetched ? ` (${esc(fetched)})` : ''} به‌روزرسانی شد.${baseNote} صف از آخرین ثبت زندهٔ همان جلسه می‌آید.</span></div>`,
      );
    } else if (session.isPartial) {
      const captured = session.capturedAt ? formatDateTimeFa(session.capturedAt) : '';
      parts.push(
        `<div class="notice notice-warning" role="status">${icon('info', 18)}<span>دادهٔ رسمی پایان جلسه${dateText ? ` برای جلسهٔ ${esc(dateText)}` : ''} در دسترس نیست؛ آخرین ثبت زنده${captured ? ` (${esc(captured)})` : ''} نمایش داده می‌شود.</span></div>`,
      );
    } else if (session.isStale) {
      parts.push(
        `<div class="notice notice-warning" role="status">${icon('info', 18)}<span>دادهٔ نمایش‌داده‌شده مربوط به جلسهٔ ${esc(dateText || 'قبلی')} است؛ دادهٔ جلسهٔ جدیدتر هنوز در دسترس نیست.</span></div>`,
      );
    }
    if (!session.hasQueue && state.view === 'daily') {
      parts.push(
        `<div class="notice notice-info" role="status">${icon('info', 18)}<span>وضعیت صف برای این جلسه ثبت نشده است؛ صف نامشخص نمایش داده می‌شود و قواعد صف فعال نمی‌شوند.</span></div>`,
      );
    }
  }
  const derived = state.derivedErrors ?? {};
  if (derived.watchlist) {
    parts.push(
      `<div class="notice notice-warning" role="status">${icon('info', 18)}<span>${esc(derived.watchlist)}</span></div>`,
    );
  }
  if (derived.sectors) {
    parts.push(
      `<div class="notice notice-warning" role="status">${icon('info', 18)}<span>${esc(derived.sectors)}</span></div>`,
    );
  }
  if (derived.volumes) {
    parts.push(
      `<div class="notice notice-warning" role="status">${icon('info', 18)}<span>${esc(derived.volumes)}</span></div>`,
    );
  }
  return parts.join('');
}

export function updatedAtLabel(state) {
  if (!state.snapshotFetchedAt) return 'هنوز اسنپ‌شاتی دریافت نشده است';
  return formatDateTimeFa(state.snapshotFetchedAt);
}
