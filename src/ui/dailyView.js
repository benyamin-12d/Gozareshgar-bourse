import {
  formatDateTimeFa,
  formatDecimal,
  formatNumber,
  formatPercent,
  formatPrice,
  formatRial,
  formatTradeDate,
  formatVolume,
} from '../utils/format.js';
import { esc, icon, severityLabel, toneClass } from '../utils/html.js';
import { renderJobStatus, renderNotices, updatedAtLabel } from './chrome.js';

function peGapMarkup(gap) {
  if (!Number.isFinite(gap)) {
    return '<strong class="muted">—</strong><span class="sub">P/E صنعت موجود نیست</span>';
  }
  const label = gap < -0.001 ? 'ارزان‌تر از صنعت' : gap > 0.001 ? 'گران‌تر از صنعت' : 'برابر صنعت';
  const cls = gap < -0.001 ? 'cheaper' : gap > 0.001 ? 'expensive' : 'neutral';
  return `<strong class="${cls}">${formatPercent(gap, { signed: true, digits: 2 })}</strong><span class="sub">${label}</span>`;
}

function changeNDaysMarkup(stock) {
  if (!Number.isFinite(stock.changeNDays))
    return '<span class="muted">دادهٔ کافی برای تغییر قیمت موجود نیست</span>';
  return `<span class="muted">تغییر ${formatNumber(stock.changeDays)} روزه:</span> <strong class="${toneClass(stock.changeNDays)}">${formatPercent(stock.changeNDays, { signed: true, digits: 2 })}</strong>`;
}

function saleDistanceMarkup(target, basis) {
  if (!(target > 0) || !(basis > 0)) return '';
  const distance = (target / basis - 1) * 100;
  if (Math.abs(distance) < 0.005) return '<span class="distance-chip neutral">روی قیمت هدف</span>';
  if (distance > 0) {
    return `<span class="distance-chip neutral">${formatPercent(distance, { signed: false, digits: 2 })} تا هدف</span>`;
  }
  return `<span class="distance-chip positive">${formatPercent(Math.abs(distance), { signed: false, digits: 2 })} بالاتر از هدف</span>`;
}

function buyDistanceMarkup(target, basis) {
  if (!(target > 0) || !(basis > 0)) return '';
  const distance = (basis / target - 1) * 100;
  if (Math.abs(distance) < 0.005) return '<span class="distance-chip neutral">روی قیمت هدف</span>';
  if (distance > 0) {
    return `<span class="distance-chip neutral">${formatPercent(distance, { signed: false, digits: 2 })} بالاتر از هدف</span>`;
  }
  return `<span class="distance-chip positive">${formatPercent(Math.abs(distance), { signed: false, digits: 2 })} پایین‌تر از هدف</span>`;
}

function summaryTile(label, content, iconName, tone = '', extra = '') {
  return `<div class="summary-tile ${tone}">
    <div class="summary-head">
      <span class="summary-icon">${icon(iconName, 18)}</span>
      <span class="summary-label">${label}</span>
    </div>
    <div class="summary-content">
      ${content}
      ${extra ? `<span class="summary-sub">${extra}</span>` : ''}
    </div>
  </div>`;
}

function splitSummaryValue(items) {
  return `<span class="summary-split">${items
    .map(
      ([label, value, tone = '']) =>
        `<span class="summary-split-item ${tone}"><span class="summary-split-label">${esc(label)}</span><span class="summary-split-num">${formatNumber(value)}</span></span>`,
    )
    .join('<span class="summary-split-sep" aria-hidden="true">·</span>')}</span>`;
}

function renderSummary(report) {
  const c = report.counts;
  const warningTone = c.alerts > 0 ? 'tone-alert' : c.warnings > 0 ? 'tone-warning' : '';
  return `<section class="summary-grid" aria-label="خلاصه وضعیت واچ‌لیست">
    ${summaryTile(
      'سهم‌ها',
      splitSummaryValue([
        ['مثبت', c.positive, 'positive'],
        ['منفی', c.negative, 'negative'],
      ]),
      'manage',
      '',
      c.unavailable ? `${formatNumber(c.unavailable)} نماد بدون داده` : '',
    )}
    ${summaryTile(
      'صف خرید / صف فروش',
      splitSummaryValue([
        ['خرید', c.buyQueues, 'positive'],
        ['فروش', c.sellQueues, 'negative'],
      ]),
      'target',
    )}
    ${summaryTile(
      'هشدارها / اخطارها',
      splitSummaryValue([
        ['هشدار', c.warnings, c.warnings > 0 ? 'warning' : ''],
        ['اخطار', c.alerts, c.alerts > 0 ? 'alert' : ''],
      ]),
      'alert',
      warningTone,
    )}
    ${summaryTile(
      'نزدیک به هدف فروش / خرید',
      splitSummaryValue([
        ['فروش', c.nearSale],
        ['خرید', c.nearBuy],
      ]),
      'trendUp',
    )}
  </section>`;
}

function alertMetaItems(alert) {
  const items = [];
  if (Number.isFinite(alert.basisPrice) && Number.isFinite(alert.target)) {
    items.push(['قیمت مبنا', `${formatPrice(alert.basisPrice)} ریال`]);
    items.push(['مقدار هدف', `${formatPrice(alert.target)} ریال`]);
    items.push(['فاصله', formatPercent(Math.abs(alert.distancePct), { signed: false, digits: 2 })]);
  } else if (alert.id === 'pe_sector_custom') {
    items.push(['P/E سهم', formatDecimal(alert.stockPe, 2)]);
    items.push(['P/E صنعت', formatDecimal(alert.sectorPe, 2)]);
    items.push(['اختلاف', formatPercent(alert.gap, { signed: true, digits: 2 })]);
  } else if (alert.id === 'queue_volume_surge') {
    items.push(['حجم صف فعلی', formatVolume(alert.currentVolume)]);
    items.push(['میانگین روزهای قبل', formatVolume(alert.avgVolume)]);
    items.push(['جهش', formatPercent(alert.surgePct, { signed: true, digits: 1 })]);
  } else if (alert.id === 'volume_surge_trading') {
    items.push(['حجم فعلی', formatVolume(alert.volume)]);
    items.push([`میانگین ${formatNumber(alert.avgDays)} روزه`, formatVolume(alert.volumeAvg)]);
    items.push(['جهش', formatPercent(alert.surgePct, { signed: true, digits: 1 })]);
  } else if (['real_buyer_15d', 'real_seller_15d', 'real_equal'].includes(alert.id)) {
    items.push(['سرانه خرید حقیقی', formatRial(alert.buyerSum)]);
    items.push(['سرانه فروش حقیقی', formatRial(alert.sellerSum)]);
    items.push(['بازه', `${formatNumber(alert.days)} روز`]);
  }
  return items;
}

function renderAlertCard(alert) {
  const metas = alertMetaItems(alert);
  const important = Boolean(alert.important);
  const cardClass = important ? 'alert-card alert-important' : `alert-card alert-${alert.severity}`;
  const badgeClass = important ? 'badge-important' : `badge-${alert.severity}`;
  const sevClass = important ? 'sev-important' : `sev-${alert.severity}`;
  const sevText = important ? 'هشدار مهم' : severityLabel(alert.severity);
  return `<article class="${cardClass}">
    <div class="alert-head">
      <span class="badge ${badgeClass}">${esc(alert.badge || alert.title)}</span>
      <strong class="alert-symbol">${esc(alert.symbol)}</strong>
      <span class="sev-chip ${sevClass}">${esc(sevText)}</span>
    </div>
    ${metas.length ? `<div class="alert-meta">${metas.map(([label, value]) => `<div><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('')}</div>` : ''}
    <p class="alert-message">${esc(alert.message)}</p>
  </article>`;
}

function queueBlock(stock, item, state) {
  if (stock.halted) return '<span class="muted">نماد متوقف است</span>';
  if (stock.queueUnavailable) return '<span class="muted">وضعیت صف این جلسه ثبت نشده</span>';
  const q = stock.queue;
  if (!q) return '<span class="muted">دادهٔ صف موجود نیست</span>';
  if (q.active) {
    const sideLabel = q.side === 'buy' ? 'صف خرید' : 'صف فروش';
    const sideWord = q.side === 'buy' ? 'خرید' : 'فروش';
    const windowDays = Math.max(1, Math.floor(Number(state?.settings?.queue_history_days) || 30));
    const threshold = Number(state?.settings?.queue_volume_increase_pct) || 0;
    const stats = stock.queueStats;
    const hasAvg = stats && stats.count > 0 && stats.avgVolume > 0;
    const changePct = hasAvg ? (q.volume / stats.avgVolume - 1) * 100 : null;
    const capturedAt = state?.sessionInfo?.queueCapturedAt;
    const capturedLine =
      capturedAt && !state?.sessionInfo?.isLive
        ? `<div class="sub">زمان ثبت صف: ${formatDateTimeFa(capturedAt)}</div>`
        : '';
    const coverage = stock.queueCoverage || state?.queueCoverage?.get?.(String(stock.insCode)) || null;
    const historyIncomplete = Boolean(coverage && coverage.total > 0 && coverage.missing > 0);
    const historyLines = hasAvg
      ? `<div class="sub queue-history-line">میانگین ${formatNumber(windowDays)} روزهٔ صف (${formatNumber(stats.count)} روز صف‌دار): ${formatVolume(stats.avgVolume)}</div>
         <div class="sub queue-change-line ${changePct >= threshold ? 'queue-surge-high' : ''}">تغییر حجم صف: ${formatPercent(changePct, { signed: true, digits: 2 })}${changePct >= threshold ? ' · جهش بیش از آستانه' : ''}</div>`
      : historyIncomplete
        ? `<div class="sub queue-history-line">تاریخچهٔ صف ${formatNumber(windowDays)} روزه هنوز کامل دریافت نشده است، برای دریافت/تکمیل تاریخچه، بر روی دکمه ساخت تاریخچهٔ صف ${formatNumber(windowDays)} روزه در کارت نماد کلیک کنید.</div>`
        : `<div class="sub queue-history-line">در ${formatNumber(windowDays)} روز معاملاتی قبل، روز صف‌دار ${sideWord} ثبت نشده است.</div>`;
    return `<div class="queue-line"><span class="queue-side queue-${q.side}">${sideLabel}</span><strong>${formatVolume(q.volume)}</strong></div>
      ${historyLines}
      ${capturedLine}`;
  }
  if (!q.hasData) return '<span class="muted">دادهٔ صف کافی نیست</span>';
  return '<div class="queue-line"><span class="queue-side queue-none">بدون صف</span></div>';
}

export function renderQueueHistoryControl(stock, state) {
  if (!stock || stock.halted) return '';
  const code = String(stock.insCode || '');
  const job = state.queueBackfill;
  if (job?.running && String(job.insCode) === code) {
    return `<div class="queue-backfill running"><span>در حال ساخت تاریخچهٔ صف: ${formatNumber(job.done)} از ${formatNumber(job.total)} روز${job.failed ? ` (${formatNumber(job.failed)} ناموفق)` : ''}</span><button type="button" class="queue-cancel-btn" data-action="cancel-queue-backfill">لغو</button></div>`;
  }
  if (job?.running) {
    return `<div class="queue-backfill"><span>ساخت تاریخچهٔ صف ${esc(job.symbol)} در حال انجام است…</span></div>`;
  }
  const coverage = state.queueCoverage?.get?.(code) || null;
  if (!coverage || !(coverage.total > 0)) return '';
  if (coverage.missing === 0) {
    return `<div class="queue-backfill done">${icon('checkCircle', 14)} <span>تاریخچهٔ صف ${formatNumber(coverage.total)} روز اخیر کامل است.</span></div>`;
  }
  const label =
    coverage.cached > 0
      ? `تکمیل تاریخچهٔ صف (${formatNumber(coverage.missing)} روز غایب)`
      : `ساخت تاریخچهٔ صف ${formatNumber(coverage.total)} روزه`;
  return `<div class="queue-backfill"><span>تاریخچهٔ صف: ${formatNumber(coverage.cached)} از ${formatNumber(coverage.total)} روز موجود</span><button type="button" class="queue-backfill-btn" data-action="start-queue-backfill" data-ins-code="${esc(code)}">${icon('database', 14)} ${esc(label)}</button></div>`;
}

function flowBlock(stock, settings) {
  const flow = stock.flow;
  if (!flow) return '<span class="muted">داده‌ای موجود نیست</span>';
  const verdictLabel =
    flow.verdict === 'buyer'
      ? 'سرانه خرید حقیقی بیشتر'
      : flow.verdict === 'seller'
        ? 'سرانه فروش حقیقی بیشتر'
        : 'سرانه خرید و فروش حقیقی برابر';
  const verdictTone =
    flow.verdict === 'buyer' ? 'positive' : flow.verdict === 'seller' ? 'negative' : 'neutral';
  return `<div class="flow-line">
      <span class="flow-verdict ${verdictTone}">${verdictLabel}</span>
      <span class="sub">${formatNumber(flow.validDays)} روز${flow.estimated ? ' · برآوردی' : ''}</span>
    </div>
    <div class="flow-values">
      <span>سرانه خرید حقیقی: <strong>${formatRial(flow.buyerSum)}</strong></span>
      <span>سرانه فروش حقیقی: <strong>${formatRial(flow.sellerSum)}</strong></span>
    </div>
    ${flow.validDays < settings.real_flow_days ? `<div class="sub">دادهٔ ${formatNumber(flow.validDays)} روز از ${formatNumber(settings.real_flow_days)} روز موجود است.</div>` : ''}`;
}

function renderStockCard(item, state) {
  const { watchlistRow, stock, alerts } = item;
  if (!stock) {
    return `<article class="stock-card stock-card-missing">
      <div class="stock-head">
        <div class="stock-id"><span class="symbol">${esc(watchlistRow.symbol)}</span><span class="name">${esc(watchlistRow.name || '')}</span></div>
        <button type="button" class="icon-btn" data-action="edit-stock" data-id="${watchlistRow.id}" aria-label="ویرایش ${esc(watchlistRow.symbol)}">${icon('edit', 18)}</button>
      </div>
      <p class="muted">داده‌ای برای این نماد در اسنپ‌شات فعلی بازار پیدا نشد. پس از به‌روزرسانی بازار دوباره بررسی کنید.</p>
    </article>`;
  }

  const haltedBadge = stock.halted ? '<span class="badge badge-halted">متوقف</span>' : '';
  const badges =
    haltedBadge +
    alerts
      .map(
        (alert) =>
          `<span class="badge ${alert.important ? 'badge-important' : `badge-${alert.severity}`}">${esc(alert.badge || alert.title)}</span>`,
      )
      .join('');
  const peGapValue = stock.peGap;
  const hasBuy = watchlistRow.buy_price > 0;
  const hasSale = watchlistRow.sale_price > 0;

  let targetsHtml;
  if (hasBuy || hasSale) {
    targetsHtml = `<div class="target-grid">
      ${
        hasSale
          ? `<div class="target-box">
            <div class="target-top"><span class="target-label">قیمت هدف فروش</span><span class="target-value">${formatPrice(watchlistRow.sale_price)} <small>ریال</small></span></div>
            <div class="target-bottom">${saleDistanceMarkup(watchlistRow.sale_price, stock.basisPrice)}</div>
          </div>`
          : `<div class="target-box target-missing">
            <div class="target-top"><span class="target-label">قیمت هدف فروش</span><span class="target-empty">ثبت نشده</span></div>
            <div class="target-bottom">${changeNDaysMarkup(stock)}</div>
          </div>`
      }
      ${
        hasBuy
          ? `<div class="target-box">
            <div class="target-top"><span class="target-label">قیمت هدف خرید</span><span class="target-value">${formatPrice(watchlistRow.buy_price)} <small>ریال</small></span></div>
            <div class="target-bottom">${buyDistanceMarkup(watchlistRow.buy_price, stock.basisPrice)}</div>
          </div>`
          : `<div class="target-box target-missing">
            <div class="target-top"><span class="target-label">قیمت هدف خرید</span><span class="target-empty">ثبت نشده</span></div>
            <div class="target-bottom">${changeNDaysMarkup(stock)}</div>
          </div>`
      }
    </div>`;
  } else {
    targetsHtml = `<div class="target-box target-missing target-full">
      <div class="target-top"><span class="target-label">تغییر ${formatNumber(stock.changeDays)} روزه قیمت</span><strong class="${toneClass(stock.changeNDays)}">${formatPercent(stock.changeNDays, { signed: true, digits: 2 })}</strong></div>
      <div class="target-bottom"><span class="muted">برای این سهم قیمت هدف خرید یا فروش ثبت نشده است؛ تغییر قیمت در ${formatNumber(stock.changeDays)} روز معاملاتی اخیر نمایش داده می‌شود.</span></div>
    </div>`;
  }

  return `<article class="stock-card${stock.halted ? ' stock-halted' : ''}">
    <div class="stock-head">
      <div class="stock-id">
        <span class="symbol">${esc(stock.symbol)}</span>
        <span class="name">${esc(stock.name)}</span>
      </div>
      <div class="stock-price">
        <span class="price-main">${formatPrice(stock.basisPrice)} <small>ریال</small></span>
        <span class="change-chip ${toneClass(stock.changePct)}">${formatPercent(stock.changePct, { signed: true, digits: 2 })}</span>
      </div>
      <button type="button" class="icon-btn" data-action="edit-stock" data-id="${watchlistRow.id}" aria-label="ویرایش ${esc(stock.symbol)}">${icon('edit', 18)}</button>
    </div>
    ${stock.halted ? `<div class="halted-banner">${icon('info', 15)} <span>این نماد متوقف است${stock.lastTradeDate ? `؛ آخرین معامله: ${esc(formatTradeDate(stock.lastTradeDate))}` : ''}.</span></div>` : ''}
    ${badges ? `<div class="badge-row">${badges}</div>` : ''}
    <div class="metric-grid metric-grid-3">
      <div class="metric"><span class="label">P/E سهم</span><strong>${Number.isFinite(stock.pe) ? formatDecimal(stock.pe, 2) : '—'}</strong></div>
      <div class="metric"><span class="label">P/E صنعت${stock.sectorPeEstimated ? ' <em class="estimated-tag">تخمینی</em>' : ''}</span><strong>${Number.isFinite(stock.sectorPE) ? formatDecimal(stock.sectorPE, 2) : '—'}</strong>${stock.sectorName ? `<span class="sub">${esc(stock.sectorName)}</span>` : ''}</div>
      <div class="metric"><span class="label">اختلاف P/E با صنعت</span>${peGapMarkup(peGapValue)}</div>
    </div>
    ${targetsHtml}
    <div class="info-grid">
      <div class="info-box">
        <span class="label">وضعیت صف</span>
        ${queueBlock(stock, item, state)}
        ${stock.halted ? '' : `<div class="queue-history-control" data-queue-history="${esc(stock.insCode)}">${renderQueueHistoryControl(stock, state)}</div>`}
      </div>
      <div class="info-box">
        <span class="label">سرانه حقیقی ${formatNumber(state.settings.real_flow_days)} روزه</span>
        ${flowBlock(stock, state.settings)}
      </div>
    </div>
    ${watchlistRow.note ? `<p class="stock-note">${icon('info', 15)} <span>${esc(watchlistRow.note)}</span></p>` : ''}
  </article>`;
}

export function renderDailyView(state) {
  const report = state.report;
  const hasWatchlist = state.watchlist.length > 0;
  const alertCards = report ? report.alerts.filter((alert) => alert.severity !== 'info') : [];
  const importantAlerts = alertCards.filter((alert) => alert.important);
  const otherAlertCards = alertCards.filter((alert) => !alert.important);
  const infoAlerts = report ? report.alerts.filter((alert) => alert.severity === 'info') : [];
  const nameByKey = new Map();
  for (const item of report?.items || []) {
    const stock = item.stock;
    const key = String(
      stock?.insCode ?? item.watchlistRow?.ins_code ?? stock?.symbol ?? item.watchlistRow?.symbol ?? '',
    );
    if (key && stock?.name) nameByKey.set(key, stock.name);
  }
  const alertGroups = [];
  const alertGroupMap = new Map();
  for (const alert of otherAlertCards) {
    const key = String(alert.insCode ?? alert.symbol ?? '');
    let group = alertGroupMap.get(key);
    if (!group) {
      group = {
        key,
        symbol: alert.symbol || '',
        name: nameByKey.get(key) || '',
        alerts: [],
        alertCount: 0,
        warningCount: 0,
      };
      alertGroupMap.set(key, group);
      alertGroups.push(group);
    }
    group.alerts.push(alert);
    if (alert.severity === 'alert') group.alertCount += 1;
    else group.warningCount += 1;
  }
  const groupOverrides = state.ui?.alertGroupOverrides;
  const isGroupOpen = (group) => {
    if (groupOverrides instanceof Map && groupOverrides.has(group.key))
      return Boolean(groupOverrides.get(group.key));
    return alertGroups.length === 1;
  };

  if (!hasWatchlist) {
    return `
      <div class="view">
        <div class="view-toolbar">
          <div class="last-updated">${icon('clock', 16)} <span>آخرین محاسبه: ${esc(updatedAtLabel(state))}</span></div>
          <button type="button" class="btn btn-ghost btn-sm" data-action="refresh-market">${icon('refresh', 16)} به‌روزرسانی</button>
        </div>
        ${renderNotices(state)}
        <div id="job-status">${renderJobStatus(state)}</div>
        <section class="empty-state">
          <span class="empty-icon">${icon('daily', 34)}</span>
          <h2>واچ‌لیست شما خالی است</h2>
          <p>سهم‌های موردنظرتان را اضافه کنید تا قیمت، P/E، وضعیت صف، سرانهٔ حقیقی و هشدارها را یک‌جا ببینید. همهٔ اطلاعات فقط روی همین دستگاه ذخیره می‌شود.</p>
          <div class="empty-actions">
            <button type="button" class="btn btn-primary" data-action="add-stock">${icon('plus', 18)} افزودن سهم</button>
            <button type="button" class="btn btn-ghost" data-nav="radar">${icon('radar', 18)} رفتن به رادار بازار</button>
          </div>
        </section>
      </div>`;
  }

  const dataNotes = [];
  if (report) {
    for (const issue of report.dataIssues) dataNotes.push(issue.message);
    for (const item of report.items) {
      if (!item.stock) {
        dataNotes.push(`${item.watchlistRow.symbol}: داده‌ای در جلسهٔ جاری پیدا نشد.`);
      } else if (!item.stock.queueUnavailable && item.stock.queue && item.stock.queue.hasData === false) {
        dataNotes.push(`${item.stock.symbol}: دادهٔ صف کافی نیست.`);
      }
    }
  }
  const uniqueNotes = [...new Set(dataNotes)];

  return `
    <div class="view">
      <div class="view-toolbar">
        <div class="last-updated">${icon('clock', 16)} <span>آخرین محاسبه: ${esc(updatedAtLabel(state))}</span></div>
        <button type="button" class="btn btn-ghost btn-sm" data-action="refresh-market" ${state.marketLoading ? 'disabled' : ''}>${icon('refresh', 16)} به‌روزرسانی</button>
      </div>
      ${renderNotices(state)}
      <div id="job-status">${renderJobStatus(state)}</div>
      ${report ? renderSummary(report) : ''}

      ${
        importantAlerts.length > 0
          ? `<section class="section-block important-alerts-block">
            <div class="section-head"><h2>هشدارهای مهم · نزدیک شدن به قیمت هدف</h2><span class="count-pill count-pill-danger">${formatNumber(importantAlerts.length)}</span></div>
            <div class="alert-list">${importantAlerts.map(renderAlertCard).join('')}</div>
          </section>`
          : ''
      }

      ${
        otherAlertCards.length > 0
          ? `<section class="section-block">
            <div class="section-head">
              <h2>هشدارها و اخطارها</h2>
              <div class="section-head-actions">
                ${
                  alertGroups.length > 1
                    ? `<button type="button" class="link-btn alert-groups-toggle" data-action="alert-groups-all" data-mode="open">باز کردن همه</button>
                     <button type="button" class="link-btn alert-groups-toggle" data-action="alert-groups-all" data-mode="close">بستن همه</button>`
                    : ''
                }
                <span class="count-pill">${formatNumber(otherAlertCards.length)}</span>
              </div>
            </div>
            <div class="alert-groups">
              ${alertGroups
                .map((group) => {
                  const open = isGroupOpen(group);
                  return `<div class="alert-group${open ? ' is-open' : ''}">
                    <button type="button" class="alert-group-head" data-action="toggle-alert-group" data-group-key="${esc(group.key)}" aria-expanded="${open ? 'true' : 'false'}">
                      <span class="alert-group-title">
                        <strong class="alert-group-symbol">${esc(group.symbol)}</strong>
                        ${group.name ? `<span class="alert-group-name">${esc(group.name)}</span>` : ''}
                      </span>
                      <span class="alert-group-stats">
                        ${group.alertCount > 0 ? `<span class="alert-group-stat stat-alert">${formatNumber(group.alertCount)} اخطار</span>` : ''}
                        ${group.warningCount > 0 ? `<span class="alert-group-stat stat-warning">${formatNumber(group.warningCount)} هشدار</span>` : ''}
                      </span>
                      <span class="alert-group-chevron" aria-hidden="true">${icon('chevronDown', 16)}</span>
                    </button>
                    ${open ? `<div class="alert-group-body"><div class="alert-list">${group.alerts.map(renderAlertCard).join('')}</div></div>` : ''}
                  </div>`;
                })
                .join('')}
            </div>
          </section>`
          : report && report.counts.warnings + report.counts.alerts === 0
            ? `<div class="calm-banner">${icon('checkCircle', 18)} <span>در حال حاضر هیچ هشدار یا اخطاری برای سهم‌های واچ‌لیست فعال نیست.</span></div>`
            : ''
      }

      ${
        infoAlerts.length > 0
          ? `<details class="info-alerts">
            <summary>اطلاع‌رسانی‌ها <span class="count-pill">${formatNumber(infoAlerts.length)}</span></summary>
            <ul>${infoAlerts.map((alert) => `<li><span class="badge badge-info">${esc(alert.badge || alert.title)}</span><span>${esc(alert.message)}</span></li>`).join('')}</ul>
          </details>`
          : ''
      }

      <section class="section-block">
        <div class="section-head">
          <h2>سهم‌های واچ‌لیست</h2>
          <button type="button" class="link-btn" data-action="add-stock">${icon('plus', 16)} افزودن سهم</button>
        </div>
        <div class="stock-list">
          ${(report?.items || []).map((item) => renderStockCard(item, state)).join('')}
        </div>
      </section>

      ${
        uniqueNotes.length > 0
          ? `<section class="data-notes">
            <h3>${icon('alert', 17)} اخطارهای داده</h3>
            <ul>${uniqueNotes.map((note) => `<li>${esc(note)}</li>`).join('')}</ul>
          </section>`
          : ''
      }

      <details class="queue-history-help">
        <summary>
          <span class="queue-history-summary-title">${icon('info', 16)}<span>تاریخچهٔ صف چیست؟</span></span>
          <span class="queue-history-chevron" aria-hidden="true">${icon('chevronDown', 16)}</span>
        </summary>
        <div class="queue-history-body">
          <p>وقتی صف خرید یا فروش فعال باشد، حجم صف امروز با میانگین سقف حجم صف در <strong>روزهای صف‌دار هم‌جهت</strong> طی ${formatNumber(state.settings.queue_history_days)} روز معاملاتی اخیر مقایسه می‌شود (مثلاً اگر در ۳۰ روز اخیر ۲۵ روز صف خرید بوده، میانگین همان ۲۵ روز). برنامه تا وقتی در ساعات بازار باز است، سقف حجم صف هر روز را خودکار ذخیره می‌کند؛ برای روزهای گذشته دکمهٔ <strong>«ساخت/تکمیل تاریخچهٔ صف»</strong> در کارت هر سهم، فقط روزهای غایب را از دفتر سفارش تاریخی می‌گیرد و در همین دستگاه ذخیره می‌کند تا دفعهٔ بعد دوباره دانلود نشود.</p>
        </div>
      </details>
    </div>`;
}
