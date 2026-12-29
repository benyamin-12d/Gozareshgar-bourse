import { applyRadarFilters, isAnyRadarFilterEnabled } from '../conditions/engine.js';
import { RADAR_FILTERS, RADAR_SORT_MAP, computeRadarChangePct } from '../conditions/registry.js';
import { normalizeSymbol } from '../domain/normalize.js';
import {
  formatDecimal,
  formatNumber,
  formatPercent,
  formatPrice,
  formatRial,
  formatVolume,
  formatTradeDate,
  normalizeSearchText,
} from '../utils/format.js';
import { esc, icon, toneClass } from '../utils/html.js';
import { renderJobStatus, renderNotices, updatedAtLabel } from './chrome.js';
import { buildSectorLabelMap, sectorLabel } from './dataHelpers.js';

function gapMarkup(gap) {
  if (!Number.isFinite(gap)) return '<strong class="muted">—</strong>';
  const cls = gap < -0.001 ? 'cheaper' : gap > 0.001 ? 'expensive' : 'neutral';
  const relation = gap < -0.001 ? 'ارزان‌تر' : gap > 0.001 ? 'گران‌تر' : 'برابر';
  return `<strong class="${cls}">${formatPercent(gap, { signed: true, digits: 2 })}</strong><span class="sub">${relation} از صنعت</span>`;
}

function describeAppliedRadarState(state, sectorLabels = null) {
  const chips = [];
  const filters = state.radarState?.filters;
  if (filters) {
    const labels = sectorLabels || buildSectorLabelMap(state);
    const helpers = { sectorLabel: (code) => sectorLabel(state, code, labels) };
    for (const filter of RADAR_FILTERS) {
      const value = filters[filter.id];
      if (!value?.enabled) continue;
      const description =
        typeof filter.describe === 'function'
          ? filter.describe(value, state.settings, helpers)
          : filter.label_fa;
      if (description) chips.push(description);
    }
  }
  const sort = state.radarState?.sort;
  const sortOption = sort?.field ? RADAR_SORT_MAP.get(sort.field) : null;
  if (sortOption) {
    chips.push(`مرتب‌سازی: ${sortOption.label_fa} (${sort.dir === 'desc' ? 'نزولی' : 'صعودی'})`);
  }
  return chips;
}

function radarChangeInfo(state) {
  const changeFilter = state.radarState?.filters?.change_pct;
  if (!changeFilter?.enabled) return null;
  const days = Math.max(1, Math.floor(Number(changeFilter.days) || 0));
  return { days };
}

function radarNdayChangeMarkup(stock, changeInfo) {
  if (!changeInfo) return '';
  const nday = computeRadarChangePct(stock, changeInfo.days);
  const valid = Number.isFinite(nday);
  const tone = valid ? toneClass(nday) : 'neutral';
  return `<span class="change-chip change-nday ${tone}" title="${valid ? 'درصد تغییر آخرین معاملهٔ جاری نسبت به قیمت پایانی این تعداد روز قبل' : 'تاریخچهٔ قیمت کافی برای این تعداد روز موجود نیست'}">
    <span class="change-nday-label">تغییر ${formatNumber(changeInfo.days)} روزه</span>
    <strong>${valid ? formatPercent(nday, { signed: true, digits: 2 }) : '—'}</strong>
  </span>`;
}

function renderRadarCard(stock, state, watchlistSymbols, changeInfo = null, sectorLabels = null) {
  const inWatchlist = watchlistSymbols.has(normalizeSymbol(stock.symbol));
  const sectorName = stock.sectorName || sectorLabel(state, stock.sectorCode, sectorLabels);
  const avgDays = stock.volumeAvgDays || state.settings.volume_avg_days;
  const peText = Number.isFinite(stock.pe) ? formatDecimal(stock.pe, 2) : '—';
  const sectorPeText = Number.isFinite(stock.sectorPE) ? formatDecimal(stock.sectorPE, 2) : '—';
  const avgVolumeText = Number.isFinite(stock.volumeAvg) ? formatVolume(stock.volumeAvg) : '—';
  const surgeText = Number.isFinite(stock.volumeSurgePct)
    ? formatPercent(stock.volumeSurgePct, { signed: true, digits: 1 })
    : '—';
  return `<article class="radar-card">
    <div class="radar-head">
      <div class="stock-id">
        <div class="symbol-line"><span class="symbol">${esc(stock.symbol)}</span>${stock.halted ? '<span class="badge badge-halted">متوقف</span>' : ''}${inWatchlist ? `<span class="badge badge-neutral">${icon('check', 12)} در واچ‌لیست</span>` : ''}</div>
        <span class="name">${esc(stock.name)}</span>
        <span class="industry-chip">${esc(sectorName)}</span>
        ${stock.halted ? `<span class="industry-chip halted-chip">${stock.lastTradeDate ? `آخرین معامله: ${formatTradeDate(stock.lastTradeDate)}` : 'بدون دادهٔ جاری'}</span>` : ''}
      </div>
      <div class="radar-price">
        <span class="price-main">${formatPrice(stock.basisPrice)} <small>ریال</small></span>
        <span class="change-chip ${toneClass(stock.changePct)}">${formatPercent(stock.changePct, { signed: true, digits: 2 })}</span>
        ${radarNdayChangeMarkup(stock, changeInfo)}
      </div>
    </div>
    <div class="radar-metrics">
      <div class="radar-metric"><span class="label">P/E سهم</span><strong>${peText}</strong></div>
      <div class="radar-metric"><span class="label">P/E صنعت${stock.sectorPeEstimated ? ' <em class="estimated-tag">تخمینی</em>' : ''}</span><strong>${sectorPeText}</strong></div>
      <div class="radar-metric"><span class="label">اختلاف P/E</span>${gapMarkup(stock.peGap)}</div>
      <div class="radar-metric"><span class="label">حجم معاملات</span><strong>${formatVolume(stock.volume)}</strong></div>
      <div class="radar-metric"><span class="label">میانگین ${formatNumber(avgDays)} روزه</span><strong>${avgVolumeText}</strong></div>
      <div class="radar-metric"><span class="label">جهش حجم</span><strong class="${toneClass(stock.volumeSurgePct)}">${surgeText}</strong></div>
    </div>
    <div class="radar-foot">
      <span class="radar-value">ارزش معاملات: <strong>${formatRial(stock.value)}</strong></span>
      <button type="button" class="btn btn-sm btn-outline" data-action="${inWatchlist ? 'edit-from-radar' : 'add-from-radar'}" data-symbol="${esc(stock.symbol)}">${inWatchlist ? `${icon('edit', 16)} ویرایش در واچ‌لیست` : `${icon('plus', 16)} افزودن به واچ‌لیست`}</button>
    </div>
  </article>`;
}

export function renderRadarSearchSuggestions(state) {
  const queryText = normalizeSearchText(state.radarSearch?.query || '');
  if (!queryText) return '';
  const base = state.radarBase || [];
  const matches = [];
  for (const stock of base) {
    const symbolText = normalizeSearchText(stock.symbol);
    const nameText = normalizeSearchText(stock.name);
    if (!symbolText.includes(queryText) && !nameText.includes(queryText)) continue;
    const score =
      symbolText === queryText
        ? 0
        : symbolText.startsWith(queryText)
          ? 1
          : symbolText.includes(queryText)
            ? 2
            : 3;
    matches.push({ stock, score });
  }
  matches.sort((a, b) => a.score - b.score || a.stock.symbol.localeCompare(b.stock.symbol, 'fa'));
  const top = matches.slice(0, 8);
  if (!top.length) return '<div class="suggestion-empty">نمادی با این عبارت پیدا نشد.</div>';
  return top
    .map(
      ({
        stock,
      }) => `<button type="button" class="suggestion-item" role="option" data-action="pick-radar-search" data-ins-code="${esc(stock.insCode)}">
        <strong>${esc(stock.symbol)}</strong><span>${esc(stock.name)}</span>
      </button>`,
    )
    .join('');
}

export function renderRadarSearchResult(state, sectorLabels = null, watchlistSymbols = null) {
  const selectedCode = state.radarSearch?.selectedInsCode;
  if (!selectedCode) return '';
  const stock = (state.radarBase || []).find((item) => String(item.insCode) === String(selectedCode));
  if (!stock) {
    return `<div class="radar-search-empty">سهم انتخاب‌شده در دادهٔ فعلی رادار پیدا نشد.</div>`;
  }
  const labels = sectorLabels || buildSectorLabelMap(state);
  const symbols = watchlistSymbols || new Set(state.watchlist.map((row) => normalizeSymbol(row.symbol)));
  return `<section class="radar-search-result" aria-label="گزارش سریع سهم">
    <div class="section-head">
      <h2>گزارش سریع ${esc(stock.symbol)}</h2>
      <button type="button" class="link-btn" data-action="clear-radar-search">${icon('close', 15)} بستن</button>
    </div>
    ${renderRadarCard(stock, state, symbols, radarChangeInfo(state), labels)}
  </section>`;
}

function radarSearchMarkup(state, sectorLabels, watchlistSymbols) {
  const query = state.radarSearch?.query || '';
  return `<div class="radar-search">
    <div class="search-input-wrap">
      <span class="search-input-icon">${icon('search', 17)}</span>
      <input type="text" id="radar-search" value="${esc(query)}" placeholder="جست‌وجوی نماد یا نام سهم برای دیدن گزارش سریع…" autocomplete="off" autocapitalize="off" spellcheck="false" aria-autocomplete="list" aria-controls="radar-search-suggestions" />
    </div>
    <div id="radar-search-suggestions" class="suggestions radar-suggestions" role="listbox" hidden></div>
    <div id="radar-search-result">${renderRadarSearchResult(state, sectorLabels, watchlistSymbols)}</div>
  </div>`;
}

export function renderRadarView(state) {
  const baseStocks = state.radarBase || [];
  const sectorLabels = buildSectorLabelMap(state);
  const filtered = applyRadarFilters(
    baseStocks,
    state.radarState.filters,
    state.radarState.sort,
    state.settings,
  );
  const filtersActive = isAnyRadarFilterEnabled(state.radarState.filters);
  const chips = describeAppliedRadarState(state, sectorLabels);
  const hasAppliedState = chips.length > 0;
  const visibleCount = Math.max(40, state.radarState.visibleCount || 40);
  const visible = filtered.slice(0, visibleCount);
  const remaining = Math.max(0, filtered.length - visible.length);
  const watchlistSymbols = new Set(state.watchlist.map((row) => normalizeSymbol(row.symbol)));
  const changeInfo = radarChangeInfo(state);
  const tradeDate =
    state.sessionInfo?.tradeDate || state.marketIndex?.tradeDate || state.tradingDates?.[0] || null;

  const heading = `<div class="page-heading">
    <div>
      <h2>رادار بازار</h2>
      <p>همهٔ سهام عادی بورس و فرابورس از یک اسنپ‌شات؛ بدون فیلتر خودکار.</p>
    </div>
    <button type="button" class="btn btn-primary-soft" data-action="open-radar-filter">
      ${icon('filter', 18)} فیلتر و مرتب‌سازی${filtersActive ? `<span class="count-pill count-pill-light">${formatNumber(chips.filter((chip) => !chip.startsWith('مرتب‌سازی')).length)}</span>` : ''}
    </button>
  </div>`;

  if (baseStocks.length === 0) {
    return `<div class="view">
      ${heading}
      ${renderNotices(state)}
      <div id="job-status">${renderJobStatus(state)}</div>
      <section class="empty-state">
        <span class="empty-icon">${icon('radar', 34)}</span>
        <h2>اسنپ‌شات بازار در دسترس نیست</h2>
        <p>برای دیدن رادار، ابتدا دادهٔ بازار را دریافت کنید. اگر تازه برنامه را باز کرده‌اید، چند لحظه صبر کنید یا دکمهٔ به‌روزرسانی را بزنید.</p>
        <div class="empty-actions">
          <button type="button" class="btn btn-primary" data-action="refresh-market">${icon('refresh', 18)} دریافت دادهٔ بازار</button>
        </div>
      </section>
    </div>`;
  }

  return `<div class="view">
    ${heading}
    ${renderNotices(state)}
    <div id="job-status">${renderJobStatus(state)}</div>
    ${radarSearchMarkup(state, sectorLabels, watchlistSymbols)}
    <div class="radar-summary">
      <span class="summary-pill">${icon('radar', 15)} ${formatNumber(baseStocks.length)} سهم عادی</span>
      ${filtersActive ? `<span class="summary-pill summary-pill-accent">${formatNumber(filtered.length)} نتیجه</span>` : ''}
      <span class="last-updated">${icon('clock', 15)} <span>آخرین به‌روزرسانی: ${esc(updatedAtLabel(state))}</span></span>
    </div>
    ${
      hasAppliedState
        ? `<div class="active-filters">
          <div class="filter-chips">${chips.map((chip) => `<span class="filter-chip">${esc(chip)}</span>`).join('')}</div>
          <button type="button" class="link-btn danger" data-action="reset-radar-filters">${icon('close', 15)} پاک کردن فیلترها</button>
        </div>`
        : `<div class="radar-hint">${icon('info', 15)} <span>فیلتر و مرتب‌سازی فقط پس از زدن دکمهٔ «اعمال» در پنل فیلتر انجام می‌شود.${tradeDate ? ` دادهٔ جلسهٔ ${esc(formatTradeDate(tradeDate))}.` : ''}</span></div>`
    }

    ${
      filtered.length === 0
        ? `<section class="empty-state compact">
          <span class="empty-icon">${icon('filter', 30)}</span>
          <h2>سهمی با این فیلترها پیدا نشد</h2>
          <p>آستانه‌ها را تغییر دهید یا فیلترها را پاک کنید تا همهٔ سهام نمایش داده شوند.</p>
          <div class="empty-actions">
            <button type="button" class="btn btn-primary-soft" data-action="reset-radar-filters">پاک کردن فیلترها</button>
            <button type="button" class="btn btn-ghost" data-action="open-radar-filter">${icon('filter', 17)} ویرایش فیلترها</button>
          </div>
        </section>`
        : `<div class="radar-list">
          ${visible.map((stock) => renderRadarCard(stock, state, watchlistSymbols, changeInfo, sectorLabels)).join('')}
        </div>
        <div class="load-more-wrap">
          <span class="muted">نمایش ${formatNumber(visible.length)} از ${formatNumber(filtered.length)} سهم</span>
          ${remaining > 0 ? `<button type="button" class="btn btn-outline" data-action="load-more-radar">نمایش ${formatNumber(Math.min(50, remaining))} سهم دیگر</button>` : ''}
        </div>`
    }
  </div>`;
}
