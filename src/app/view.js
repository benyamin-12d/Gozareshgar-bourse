import { NAV_ITEMS, renderBottomNav, renderHeader as headerTemplate, renderJobStatus } from '../ui/chrome.js';
import { renderDailyView } from '../ui/dailyView.js';
import { renderRadarView } from '../ui/radarView.js';
import { renderManageView } from '../ui/manageView.js';
import { renderConditionsView } from '../ui/conditionsView.js';
import { renderModalOverlay, renderSheetOverlay } from '../ui/overlays.js';
import { esc } from '../utils/html.js';
import { createFocusManager } from './focusManager.js';

const VIEW_TITLES = {
  daily: 'گزارش روزانه',
  radar: 'رادار بازار',
  manage: 'مدیریت سهام',
  conditions: 'شرایط گزارش',
};

export function createViewService(deps) {
  const {
    state,
    isOnline,
    fallbackLocalStatus,
    recomputeRadar,
    refreshMarket,
    checkMarketStatusLight,
    maybeRetryOfficialDaily,
    kickWatchlistJob,
    kickSectorJob,
    kickVolumeJob,
  } = deps;

  const focusManager = createFocusManager();
  let jobWasRunning = false;

  function updateDocumentTitle() {
    if (typeof document === 'undefined') return;
    const label = VIEW_TITLES[state.view] || 'گزارش‌گر بورس';
    document.title = `${label} | گزارش‌گر بورس`;
  }

  function announce(message) {
    if (typeof document === 'undefined' || !message) return;
    const region = document.getElementById('live-region');
    if (!region) return;
    region.textContent = '';
    region.textContent = message;
  }

  function renderShell() {
    focusManager.reset();
    const app = document.getElementById('app');
    app.innerHTML = `
    <header class="app-header" id="app-header"></header>
    <main class="app-main" id="view-root" tabindex="-1"></main>
    <nav class="bottom-nav" id="bottom-nav" aria-label="ناوبری اصلی"></nav>
    <div id="modal-root"></div>
    <div id="sheet-root"></div>
    <div id="toast-root" class="toast-root" aria-live="polite"></div>
    <div id="live-region" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
  `;
  }

  function renderHeader() {
    const el = document.getElementById('app-header');
    if (el) el.innerHTML = headerTemplate(state);
  }

  function renderNav() {
    const el = document.getElementById('bottom-nav');
    if (el) el.innerHTML = renderBottomNav(state);
  }

  function hasOpenOverlay() {
    return Boolean(state.ui.modal || state.ui.sheet);
  }

  function ensureRadarReady() {
    if (state.radarDirty || !Array.isArray(state.radarBase) || state.radarBase.length === 0) {
      recomputeRadar();
      state.radarDirty = false;
    }
  }

  function renderCurrentView() {
    state.pendingViewRender = false;
    if (state.viewRenderRaf) {
      cancelAnimationFrame(state.viewRenderRaf);
      state.viewRenderRaf = null;
    }
    const root = document.getElementById('view-root');
    if (!root) return;
    let html = '';
    if (state.view === 'daily') html = renderDailyView(state);
    else if (state.view === 'radar') {
      ensureRadarReady();
      html = renderRadarView(state);
    } else if (state.view === 'manage') html = renderManageView(state);
    else html = renderConditionsView(state);
    const previousFocus = document.activeElement;
    const focusInsideView = previousFocus && root.contains(previousFocus) ? previousFocus.id : null;
    root.innerHTML = html;
    updateDocumentTitle();
    if (focusInsideView) {
      const restored = document.getElementById(focusInsideView);
      if (restored && root.contains(restored)) restored.focus({ preventScroll: true });
    }
  }

  function requestViewRender() {
    if (!state.ready || !['daily', 'radar'].includes(state.view)) return;
    if (hasOpenOverlay()) {
      state.pendingViewRender = true;
      return;
    }
    if (state.viewRenderRaf) return;
    state.viewRenderRaf = requestAnimationFrame(() => {
      state.viewRenderRaf = null;
      if (!state.ready) return;
      if (hasOpenOverlay()) {
        state.pendingViewRender = true;
        return;
      }
      if (state.view === 'daily' || state.view === 'radar') renderCurrentView();
    });
  }

  function renderOverlays() {
    const modalRoot = document.getElementById('modal-root');
    const sheetRoot = document.getElementById('sheet-root');
    const activeBefore = document.activeElement;
    const focusInsideOverlay =
      activeBefore &&
      ((modalRoot && modalRoot.contains(activeBefore)) || (sheetRoot && sheetRoot.contains(activeBefore)));
    const preferredFocusId = focusInsideOverlay ? activeBefore.id || null : null;
    if (modalRoot) modalRoot.innerHTML = renderModalOverlay(state);
    if (sheetRoot) sheetRoot.innerHTML = renderSheetOverlay(state);
    const locked = hasOpenOverlay();
    document.documentElement.classList.toggle('overlay-open', locked);
    document.body.classList.toggle('overlay-open', locked);
    const dialogRoot =
      modalRoot?.querySelector('[role="dialog"], [role="alertdialog"]') ||
      sheetRoot?.querySelector('[role="dialog"], [role="alertdialog"]') ||
      null;
    focusManager.sync({ root: dialogRoot, preferredFocusId });
    if (!locked && state.pendingViewRender) requestViewRender();
  }

  function renderAll() {
    if (!state.ready) return;
    renderHeader();
    renderNav();
    renderCurrentView();
    renderOverlays();
  }

  function updateJobStatus() {
    const el = document.getElementById('job-status');
    if (el) el.innerHTML = renderJobStatus(state);
    const running = Boolean(
      state.marketLoading ||
      state.watchlistJob?.running ||
      state.sectorRefresh?.running ||
      state.volumeBuild?.running ||
      state.queueBackfill?.running,
    );
    if (jobWasRunning && !running) {
      const hasError = Boolean(
        state.marketError ||
        state.derivedErrors?.watchlist ||
        state.derivedErrors?.sectors ||
        state.derivedErrors?.volumes ||
        state.watchlistJob?.error ||
        state.volumeBuild?.error ||
        state.sectorRefresh?.error,
      );
      announce(hasError ? 'به‌روزرسانی پس‌زمینه با خطا پایان یافت.' : 'به‌روزرسانی پس‌زمینه پایان یافت.');
    }
    jobWasRunning = running;
  }

  function showToast(message, tone = 'info') {
    const root = document.getElementById('toast-root');
    if (!root) return;
    root.innerHTML = `<div class="toast toast-${tone}" role="status">${esc(message)}</div>`;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      const current = document.getElementById('toast-root');
      if (current) current.innerHTML = '';
    }, 3800);
  }

  function renderFatalError() {
    const app = document.getElementById('app');
    if (!app) return;
    app.innerHTML = `<div class="fatal-screen">
    <div class="fatal-card">
      <span class="fatal-icon">${'!'}</span>
      <h1>راه‌اندازی پایگاه داده ممکن نشد</h1>
      <p>${esc(state.fatalError || 'خطای ناشناخته در آماده‌سازی SQLite محلی رخ داد.')}</p>
      <ul>
        <li>اگر در حالت مرور خصوصی هستید، از حالت عادی مرورگر استفاده کنید.</li>
        <li>در iOS ممکن است فضای ذخیره‌سازی سایت محدود یا پاک شده باشد؛ تنظیمات Safari ← Storage را بررسی کنید.</li>
        <li>صفحه را دوباره بارگذاری کنید و در صورت تکرار، حافظهٔ سایت را پاک کنید.</li>
      </ul>
      <button type="button" class="btn btn-primary" data-action="reload-app">بارگذاری دوباره</button>
    </div>
  </div>`;
  }

  function setView(view) {
    if (!NAV_ITEMS.some((item) => item.id === view)) return;
    if (state.view === view) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    state.view = view;
    renderNav();
    renderCurrentView();
    announce(`${VIEW_TITLES[view] || view} نمایش داده شد.`);
    window.scrollTo({ top: 0, behavior: 'auto' });
    if (view === 'daily' || view === 'radar') {
      if (view === 'daily') void kickWatchlistJob({ force: false });
      if (view === 'radar') {
        void kickSectorJob({ force: false });
        void kickVolumeJob({ force: false });
      }
      maybeAutoRefresh();
    }
  }

  function maybeAutoRefresh() {
    if (!state.ready || state.marketLoading || !isOnline()) return false;
    if (
      typeof document !== 'undefined' &&
      document.visibilityState &&
      document.visibilityState !== 'visible'
    ) {
      return false;
    }
    if (!['daily', 'radar'].includes(state.view)) return false;
    if (!state.liveOpen) return false;
    const interval = Math.max(15, Number(state.settings.refresh_seconds) || 60) * 1000;
    if (Date.now() - state.lastMarketAttemptAt < interval) return false;
    void refreshMarket({ manual: false, reason: 'auto' });
    return true;
  }

  function startTimers() {
    if (state.timer) clearInterval(state.timer);
    state.lastHeaderPaint = Date.now();
    state.timer = setInterval(() => {
      state.now = new Date();
      if (!state.marketStatus || state.marketStatus.source === 'local') {
        state.marketStatus = fallbackLocalStatus(state.now);
      }
      if (Date.now() - state.lastHeaderPaint >= 15000) {
        if (!hasOpenOverlay()) renderHeader();
        state.lastHeaderPaint = Date.now();
      }
      void checkMarketStatusLight();
      maybeRetryOfficialDaily();
      maybeAutoRefresh();
    }, 5000);
  }
  return {
    renderShell,
    renderHeader,
    renderNav,
    hasOpenOverlay,
    ensureRadarReady,
    renderCurrentView,
    requestViewRender,
    renderOverlays,
    renderAll,
    updateJobStatus,
    showToast,
    renderFatalError,
    setView,
    maybeAutoRefresh,
    startTimers,
    announce,
    focusManager,
  };
}
