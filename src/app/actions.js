import {
  RADAR_FILTERS,
  RADAR_SORT_MAP,
  SETTING_PARAM_MAP,
  createRadarDraft,
  normalizeSettingValue,
} from '../conditions/registry.js';
import { formatNumber, normalizeSearchText, parseNumberInput, parseOptionalNumber } from '../utils/format.js';
import { normalizeSymbol } from '../domain/normalize.js';
import { validateStockFormInput } from '../domain/watchlistValidation.js';
import { esc } from '../utils/html.js';
import { renderRadarSearchResult, renderRadarSearchSuggestions } from '../ui/radarView.js';
import { testDirectConnection } from '../api.js';
import { collectDiagnosticsSummary, formatDiagnosticsText } from './diagnostics.js';
import { parseBackupFile, serializeBackup, summarizeBackupRestore } from '../domain/backup.js';

const RADAR_PAGE_SIZE = 40;

export function createActionsService(deps) {
  const {
    store,
    state,
    storageErrorMessage,
    resolveStock,
    loadDerivedData,
    loadLocalState,
    recomputeAll,
    renderOverlays,
    renderCurrentView,
    renderHeader,
    requestViewRender,
    showToast,
    setView,
    hasOpenOverlay,
    isOnline,
    refreshMarket,
    checkMarketStatusLight,
    maybeRetryOfficialDaily,
    maybeAutoRefresh,
    kickWatchlistJob,
    resetWatchlistCooldown = () => {},
    kickVolumeJob,
    startQueueBackfill,
    cancelQueueBackfill,
  } = deps;

  function patchUi(patch) {
    store.setState({ ui: { ...state.ui, ...patch } });
  }

  function formatSettingInput(param, value) {
    if (param.type === 'select') return value;
    return Number.isFinite(Number(value)) ? formatNumber(Number(value), { max: 2 }) : '';
  }

  async function handleSettingChange(input) {
    const key = input.dataset.setting;
    const param = SETTING_PARAM_MAP.get(key);
    if (!param) return;
    const rawValue = param.type === 'select' ? input.value : input.value;
    const normalized = normalizeSettingValue(key, rawValue);
    if (normalized === null) {
      input.value = formatSettingInput(param, state.settings[key]);
      const rangeHint =
        param.type === 'number' && Number.isFinite(param.min) && Number.isFinite(param.max)
          ? ` مقدار باید بین ${formatNumber(param.min, { max: 2 })} تا ${formatNumber(param.max, { max: 2 })} ${param.unit || ''} باشد.`
          : '';
      showToast(`مقدار «${param.label_fa}» نامعتبر است.${rangeHint}`.trim(), 'error');
      return;
    }
    if (normalized === state.settings[key]) {
      input.value = formatSettingInput(param, normalized);
      return;
    }
    const previous = state.settings[key];
    store.mutate((draft) => {
      draft.settings[key] = normalized;
    });
    try {
      await state.repo.setSetting(key, normalized);
    } catch (error) {
      store.mutate((draft) => {
        draft.settings[key] = previous;
      });
      input.value = formatSettingInput(param, previous);
      showToast(storageErrorMessage(error), 'error');
      return;
    }
    input.value = formatSettingInput(param, normalized);
    showToast(`«${param.label_fa}» ذخیره شد.`, 'success');

    try {
      if (key === 'volume_avg_days') {
        store.setState({ volumeMap: await state.repo.getVolumeMap(normalized) });
      }
      if (key === 'queue_history_days') {
        await loadDerivedData();
      }
    } catch (error) {
      showToast(storageErrorMessage(error), 'error');
    }
    recomputeAll();
    if (state.view !== 'conditions') requestViewRender();
    if (key === 'volume_avg_days') {
      const meta = state.volumeMeta;
      if (meta && Number(meta.targetDays) < normalized && isOnline()) void kickVolumeJob({ force: false });
    }
    if (key === 'refresh_seconds') maybeAutoRefresh();
  }

  async function toggleRule(button) {
    const ruleId = button.dataset.ruleId;
    if (!ruleId) return;
    const current = state.toggles[ruleId] !== false;
    const next = !current;
    store.mutate((draft) => {
      draft.toggles[ruleId] = next;
    });
    button.classList.toggle('on', next);
    button.setAttribute('aria-checked', String(next));
    button.closest('[data-rule-card]')?.classList.toggle('rule-disabled', !next);
    try {
      await state.repo.setRuleToggle(ruleId, next);
      recomputeAll();
      showToast(next ? 'قاعده فعال شد.' : 'قاعده غیرفعال شد.', 'success');
    } catch (error) {
      store.mutate((draft) => {
        draft.toggles[ruleId] = current;
      });
      button.classList.toggle('on', current);
      button.setAttribute('aria-checked', String(current));
      button.closest('[data-rule-card]')?.classList.toggle('rule-disabled', current);
      showToast(storageErrorMessage(error), 'error');
    }
  }

  function buildStockDraft(row = null, stock = null, symbolOverride = '') {
    if (row) {
      return {
        id: row.id,
        symbol: row.symbol,
        name: row.name || resolveStock(row)?.name || '',
        ins_code: row.ins_code || resolveStock(row)?.insCode || null,
        buy_price: row.buy_price,
        sale_price: row.sale_price,
        note: row.note || '',
        pe_cond_dir: row.pe_cond_dir,
        pe_cond_pct: row.pe_cond_pct,
        pe_enabled: Boolean(row.pe_cond_dir),
      };
    }
    const symbol = symbolOverride ? normalizeSymbol(symbolOverride) : '';
    const resolved = stock || (symbol ? state.stocksBySymbol.get(symbol) : null);
    return {
      id: null,
      symbol: resolved?.symbol || symbol,
      name: resolved?.name || '',
      ins_code: resolved?.insCode || null,
      buy_price: null,
      sale_price: null,
      note: '',
      pe_cond_dir: null,
      pe_cond_pct: null,
      pe_enabled: false,
    };
  }

  function openStockForm({ mode = 'add', id = null, symbol = null } = {}) {
    store.setState({ ui: { ...state.ui, sheet: null } });
    if (id) {
      const row = state.watchlist.find((item) => item.id === Number(id));
      if (!row) return;
      patchUi({ modal: { type: 'stockForm', mode: 'edit', draft: buildStockDraft(row) } });
    } else {
      if (symbol) {
        const normalized = normalizeSymbol(symbol);
        const existing = state.watchlist.find(
          (item) => normalizeSymbol(item.symbol).toLowerCase() === normalized.toLowerCase(),
        );
        if (existing) {
          patchUi({ modal: { type: 'stockForm', mode: 'edit', draft: buildStockDraft(existing) } });
          renderOverlays();
          showToast('این نماد از قبل در واچ‌لیست است؛ فرم ویرایش باز شد.', 'info');
          setTimeout(() => document.getElementById('stock-buy')?.focus(), 40);
          return;
        }
        const stock = state.stocksBySymbol.get(normalized) || null;
        patchUi({
          modal: { type: 'stockForm', mode: 'add', draft: buildStockDraft(null, stock, normalized) },
        });
      } else {
        patchUi({ modal: { type: 'stockForm', mode: 'add', draft: buildStockDraft() } });
      }
    }
    renderOverlays();
    setTimeout(() => {
      const input = document.getElementById('stock-symbol');
      if (input && mode === 'add') input.focus();
    }, 40);
  }

  function updateSymbolSuggestions(query) {
    const container = document.getElementById('symbol-suggestions');
    if (!container) return;
    const queryText = normalizeSearchText(query);
    if (!queryText || !state.stocks.length) {
      container.hidden = true;
      container.innerHTML = '';
      return;
    }
    const matches = [];
    for (const stock of state.stocks) {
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
    if (!top.length) {
      container.innerHTML = '<div class="suggestion-empty">نمادی با این عبارت پیدا نشد.</div>';
      container.hidden = false;
      return;
    }
    container.innerHTML = top
      .map(
        ({
          stock,
        }) => `<button type="button" class="suggestion-item" role="option" data-action="pick-symbol" data-symbol="${esc(stock.symbol)}" data-ins-code="${esc(stock.insCode)}" data-name="${esc(stock.name)}">
      <strong>${esc(stock.symbol)}</strong><span>${esc(stock.name)}</span>
    </button>`,
      )
      .join('');
    container.hidden = false;
  }

  function updateRadarSearchUi() {
    const suggestions = document.getElementById('radar-search-suggestions');
    if (suggestions) {
      const html = renderRadarSearchSuggestions(state);
      suggestions.innerHTML = html;
      suggestions.hidden = !html;
    }
    const result = document.getElementById('radar-search-result');
    if (result) result.innerHTML = renderRadarSearchResult(state);
  }

  function pickRadarSearch(insCode) {
    const stock = (state.radarBase || []).find((item) => String(item.insCode) === String(insCode));
    if (!stock) return;
    store.setState({ radarSearch: { query: '', selectedInsCode: String(stock.insCode) } });
    const input = /** @type {HTMLInputElement|null} */ (document.getElementById('radar-search'));
    if (input) input.value = '';
    updateRadarSearchUi();
    const result = document.getElementById('radar-search-result');
    if (result) result.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function clearRadarSearch() {
    store.setState({ radarSearch: { query: '', selectedInsCode: null } });
    const input = /** @type {HTMLInputElement|null} */ (document.getElementById('radar-search'));
    if (input) input.value = '';
    updateRadarSearchUi();
  }

  function pickSymbol(button) {
    const input = /** @type {HTMLInputElement|null} */ (document.getElementById('stock-symbol'));
    const hint = document.getElementById('symbol-hint');
    const container = document.getElementById('symbol-suggestions');
    if (input) {
      input.value = button.dataset.symbol || '';
      input.focus();
    }
    if (hint) hint.textContent = `نماد انتخاب‌شده: ${button.dataset.name || ''}`;
    if (container) container.hidden = true;
  }

  function showFormError(message, focusElement = null) {
    const errorBox = document.getElementById('modal-error');
    if (errorBox) {
      errorBox.textContent = message;
      errorBox.hidden = false;
    }
    document
      .querySelectorAll('#stock-form [aria-invalid="true"]')
      .forEach((element) => element.removeAttribute('aria-invalid'));
    if (focusElement) {
      focusElement.setAttribute('aria-invalid', 'true');
      focusElement.focus();
    }
  }

  async function saveStockForm(form) {
    const modal = state.ui.modal;
    if (!modal || modal.type !== 'stockForm') return;
    const draft = modal.draft;
    const symbolInput = /** @type {HTMLInputElement|null} */ (document.getElementById('stock-symbol'));
    const buyInput = /** @type {HTMLInputElement|null} */ (document.getElementById('stock-buy'));
    const saleInput = /** @type {HTMLInputElement|null} */ (document.getElementById('stock-sale'));
    const noteInput = /** @type {HTMLInputElement|null} */ (document.getElementById('stock-note'));
    const peEnabledInput = /** @type {HTMLInputElement|null} */ (document.getElementById('pe-enabled'));
    const peDirInput = /** @type {HTMLInputElement|HTMLSelectElement|null} */ (
      document.getElementById('pe-dir')
    );
    const pePctInput = /** @type {HTMLInputElement|null} */ (document.getElementById('pe-pct'));

    const validation = validateStockFormInput({
      symbolRaw: symbolInput?.value || '',
      buyRaw: buyInput?.value || '',
      saleRaw: saleInput?.value || '',
      noteRaw: noteInput?.value || '',
      peEnabled: Boolean(peEnabledInput?.checked),
      peDirRaw: peDirInput?.value || '',
      pePctRaw: pePctInput?.value || '',
      stocksBySymbol: state.stocksBySymbol,
      stocksCount: state.stocks.length,
      watchlist: state.watchlist,
      draft,
    });
    if (!validation.ok) {
      const fieldInputs = {
        symbol: symbolInput,
        buy: buyInput,
        sale: saleInput,
        pePct: pePctInput,
      };
      showFormError(validation.message, fieldInputs[validation.field] || null);
      return;
    }
    const item = validation.item;

    const submitButton = form.querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;
    try {
      await state.repo.saveWatchlistItem(item);
      const watchlist = await state.repo.getWatchlist();
      store.setState({ watchlist, ui: { ...state.ui, modal: null } });
      renderOverlays();
      await loadDerivedData();
      recomputeAll();
      renderCurrentView();
      showToast(draft.id ? 'سهم ویرایش شد.' : 'سهم به واچ‌لیست اضافه شد.', 'success');
      resetWatchlistCooldown();
      void kickWatchlistJob({ force: false });
    } catch (error) {
      const raw = error?.message || '';
      if (/unique/i.test(raw)) {
        showFormError('این نماد قبلاً به واچ‌لیست اضافه شده است.', symbolInput);
      } else {
        showFormError(storageErrorMessage(error));
      }
      if (submitButton) submitButton.disabled = false;
    }
  }

  function openDeleteConfirm(id) {
    const row = state.watchlist.find((item) => item.id === Number(id));
    if (!row) return;
    patchUi({ modal: { type: 'confirmDelete', row } });
    renderOverlays();
  }

  async function confirmDelete(id) {
    try {
      await state.repo.deleteWatchlistItem(Number(id));
      const watchlist = await state.repo.getWatchlist();
      store.setState({ watchlist, ui: { ...state.ui, modal: null } });
      renderOverlays();
      await loadDerivedData();
      recomputeAll();
      renderCurrentView();
      resetWatchlistCooldown();
      showToast('سهم از واچ‌لیست حذف شد.', 'success');
    } catch (error) {
      patchUi({ modal: null });
      renderOverlays();
      showToast(storageErrorMessage(error), 'error');
    }
  }

  function openFilterSheet() {
    store.setState({
      radarDraft: createRadarDraft(state.radarState.filters, state.settings),
      ui: { ...state.ui, modal: null, sheet: 'radarFilter' },
    });
    renderOverlays();
  }

  function closeOverlays() {
    store.setState({ radarDraft: null, ui: { ...state.ui, modal: null, sheet: null } });
    renderOverlays();
  }

  function resetRadarFilters() {
    store.setState({
      radarState: { filters: null, sort: null, visibleCount: RADAR_PAGE_SIZE },
      radarDraft: null,
      ui: { ...state.ui, sheet: null },
    });
    renderOverlays();
    if (state.view === 'radar') renderCurrentView();
    showToast('فیلترها و مرتب‌سازی پاک شد؛ نمایش پیش‌فرض الفبایی.', 'info');
  }

  function applyRadarFilterForm(_form) {
    const errorBox = document.getElementById('filter-error');
    const fail = (message) => {
      if (errorBox) {
        errorBox.textContent = message;
        errorBox.hidden = false;
      }
      return false;
    };
    if (errorBox) errorBox.hidden = true;

    const filters = {};
    for (const filter of RADAR_FILTERS) {
      const enabled = Boolean(
        /** @type {HTMLInputElement|null} */ (document.getElementById(`f-${filter.id}-enabled`))?.checked,
      );
      const value = { ...filter.defaults, enabled };
      const fields = Array.isArray(filter.fields) ? filter.fields : [];

      for (const field of fields) {
        const element = /** @type {HTMLInputElement|HTMLSelectElement|null} */ (
          document.getElementById(`f-${filter.id}-${field.name}`)
        );
        const label = typeof field.label_fa === 'function' ? field.label_fa(state) : field.label_fa;

        if (field.type === 'select') {
          value[field.name] = element?.value || field.options?.[0]?.value || '';
          continue;
        }
        if (field.type === 'sector') {
          value[field.name] = element?.value || '';
          continue;
        }

        const raw = element?.value ?? '';
        if (field.optional) {
          const parsed = parseOptionalNumber(raw);
          if (enabled && !parsed.valid) return fail(`«${label}» باید عددی معتبر باشد.`);
          value[field.name] = parsed.valid ? parsed.value : null;
        } else {
          const parsed = parseNumberInput(raw);
          if (enabled && !Number.isFinite(parsed)) return fail(`«${label}» باید عددی معتبر باشد.`);
          value[field.name] = Number.isFinite(parsed) ? parsed : null;
        }
      }

      const validationError =
        typeof filter.validate === 'function' ? filter.validate(value, state.settings) : null;
      if (validationError) return fail(validationError);
      filters[filter.id] = value;
    }

    const sortField =
      /** @type {HTMLSelectElement|null} */ (document.getElementById('filter-sort-field'))?.value || '';
    const sortDir =
      /** @type {HTMLSelectElement|null} */ (document.getElementById('filter-sort-dir'))?.value === 'desc'
        ? 'desc'
        : 'asc';
    const sort = sortField && RADAR_SORT_MAP.has(sortField) ? { field: sortField, dir: sortDir } : null;

    store.setState({
      radarState: { filters, sort, visibleCount: RADAR_PAGE_SIZE },
      radarDraft: null,
      ui: { ...state.ui, sheet: null },
    });
    renderOverlays();
    if (state.view === 'radar') renderCurrentView();
    const changeDays = Math.max(0, Math.floor(Number(filters.change_pct?.days) || 0));
    const needsChangeHistory = Boolean(filters.change_pct?.enabled || sort?.field === 'changePct');
    const builtDays = Number(state.volumeMeta?.builtDays) || 0;
    if (needsChangeHistory && changeDays > builtDays && isOnline()) {
      void kickVolumeJob({ force: false, minDays: changeDays });
    }
    showToast('فیلتر و مرتب‌سازی اعمال شد.', 'success');
    return true;
  }

  async function runDiagnostics() {
    const previousSummary = state.ui.diag?.summary ?? null;
    patchUi({ diag: { status: 'loading', result: null, summary: previousSummary } });
    if (state.ui.modal?.type === 'diagnostics') renderOverlays();
    const [result, summary] = await Promise.all([
      testDirectConnection(),
      collectDiagnosticsSummary(state).catch(() => null),
    ]);
    patchUi({ diag: { status: 'done', result, summary } });
    if (state.ui.modal?.type === 'diagnostics') renderOverlays();
  }

  async function copyDiagnostics() {
    const summary = state.ui.diag?.summary;
    const text = summary ? formatDiagnosticsText(summary) : '';
    if (!text) return;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        copied = document.execCommand('copy');
        area.remove();
      } catch {
        copied = false;
      }
    }
    showToast(
      copied ? 'متن تشخیص کپی شد.' : 'کپی خودکار ممکن نشد؛ متن تشخیص را از بخش خلاصه بردارید.',
      copied ? 'success' : 'error',
    );
  }

  function openDiagnostics() {
    store.setState({
      radarDraft: null,
      ui: { ...state.ui, sheet: null, modal: { type: 'diagnostics' } },
    });
    renderOverlays();
    void runDiagnostics();
  }

  function exportBackup() {
    const payload = serializeBackup({
      watchlist: state.watchlist,
      settings: state.settings,
      ruleToggles: state.toggles,
    });
    const stamp = String(payload.exportedAt).replace(/[-:]/g, '').slice(0, 13);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bourse-pwa-backup-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('فایل پشتیبان ساخته شد.', 'success');
  }

  function openBackupImport() {
    store.setState({
      radarDraft: null,
      ui: { ...state.ui, sheet: null, modal: { type: 'backupImport', draft: null, error: null } },
    });
    renderOverlays();
  }

  async function loadBackupFile(file) {
    if (!file || state.ui.modal?.type !== 'backupImport') return;
    let text = '';
    try {
      text = await file.text();
    } catch {
      patchUi({
        modal: {
          type: 'backupImport',
          draft: null,
          error: 'خواندن فایل پشتیبان ممکن نشد. دوباره تلاش کنید.',
        },
      });
      renderOverlays();
      return;
    }
    const parsed = parseBackupFile(text);
    if (!parsed.ok) {
      patchUi({ modal: { type: 'backupImport', draft: null, error: parsed.message } });
      renderOverlays();
      return;
    }
    const draft = {
      backup: parsed.value,
      fileName: file.name || 'backup.json',
      replaceWatchlist: false,
      summary: summarizeBackupRestore({
        existingWatchlist: state.watchlist,
        backup: parsed.value,
        replaceWatchlist: false,
      }),
    };
    patchUi({ modal: { type: 'backupImport', draft, error: null } });
    renderOverlays();
  }

  function toggleBackupReplace(checked) {
    const modal = state.ui.modal;
    if (modal?.type !== 'backupImport' || !modal.draft) return;
    const draft = {
      ...modal.draft,
      replaceWatchlist: Boolean(checked),
    };
    draft.summary = summarizeBackupRestore({
      existingWatchlist: state.watchlist,
      backup: draft.backup,
      replaceWatchlist: draft.replaceWatchlist,
    });
    patchUi({ modal: { ...modal, draft, error: null } });
    renderOverlays();
  }

  async function confirmBackupImport() {
    const modal = state.ui.modal;
    if (modal?.type !== 'backupImport' || !modal.draft) return;
    const draft = modal.draft;
    try {
      await state.repo.applyBackup({
        watchlist: draft.backup.watchlist,
        settings: draft.backup.settings,
        ruleToggles: draft.backup.ruleToggles,
        replaceWatchlist: draft.replaceWatchlist,
      });
      store.setState({
        radarDraft: null,
        radarDirty: true,
        ui: { ...state.ui, modal: null, sheet: null },
      });
      await loadLocalState();
      recomputeAll();
      renderOverlays();
      renderHeader();
      if (state.view === 'radar') {
        store.setState({ radarState: { filters: null, sort: null, visibleCount: 40 } });
      }
      renderCurrentView();
      resetWatchlistCooldown();
      showToast(
        `بازیابی انجام شد: ${formatNumber(draft.backup.watchlist.length)} سهم، ${formatNumber(Object.keys(draft.backup.settings).length)} تنظیم و ${formatNumber(Object.keys(draft.backup.ruleToggles).length)} قاعده.`,
        'success',
      );
      void kickWatchlistJob({ force: false });
    } catch (error) {
      patchUi({
        modal: {
          type: 'backupImport',
          draft,
          error: `بازیابی ناموفق بود؛ هیچ تغییری ذخیره نشد. ${storageErrorMessage(error)}`,
        },
      });
      renderOverlays();
    }
  }

  function handleAction(actionEl) {
    const action = actionEl.dataset.action;
    switch (action) {
      case 'refresh-market':
        if (state.marketLoading) {
          showToast('به‌روزرسانی بازار در حال انجام است…', 'info');
        } else {
          void refreshMarket({ manual: true, reason: 'click' });
        }
        break;
      case 'open-diagnostics':
        openDiagnostics();
        break;
      case 'retry-diagnostics':
        void runDiagnostics();
        break;
      case 'copy-diagnostics':
        void copyDiagnostics();
        break;
      case 'export-backup':
        exportBackup();
        break;
      case 'import-backup':
        openBackupImport();
        break;
      case 'confirm-backup-import':
        void confirmBackupImport();
        break;
      case 'close-modal':
      case 'close-sheet':
        closeOverlays();
        break;
      case 'add-stock':
        openStockForm({ mode: 'add' });
        break;
      case 'edit-stock':
        openStockForm({ mode: 'edit', id: actionEl.dataset.id });
        break;
      case 'delete-stock':
        openDeleteConfirm(actionEl.dataset.id);
        break;
      case 'confirm-delete':
        void confirmDelete(actionEl.dataset.id);
        break;
      case 'add-from-radar':
        openStockForm({ mode: 'add', symbol: actionEl.dataset.symbol || '' });
        break;
      case 'edit-from-radar': {
        const normalized = normalizeSymbol(actionEl.dataset.symbol || '');
        const existing = state.watchlist.find(
          (item) => normalizeSymbol(item.symbol).toLowerCase() === normalized.toLowerCase(),
        );
        if (existing) openStockForm({ mode: 'edit', id: existing.id });
        else openStockForm({ mode: 'add', symbol: normalized });
        break;
      }
      case 'pick-symbol':
        pickSymbol(actionEl);
        break;
      case 'pick-radar-search':
        pickRadarSearch(actionEl.dataset.insCode);
        break;
      case 'clear-radar-search':
        clearRadarSearch();
        break;
      case 'start-queue-backfill':
        void startQueueBackfill(actionEl.dataset.insCode);
        break;
      case 'cancel-queue-backfill':
        cancelQueueBackfill();
        break;
      case 'toggle-alert-group': {
        const key = actionEl.dataset.groupKey;
        if (key) {
          const currentlyOpen = actionEl.getAttribute('aria-expanded') === 'true';
          store.mutate((draft) => {
            if (!(draft.ui.alertGroupOverrides instanceof Map)) {
              draft.ui.alertGroupOverrides = new Map();
            }
            draft.ui.alertGroupOverrides.set(key, !currentlyOpen);
          });
          renderCurrentView();
        }
        break;
      }
      case 'alert-groups-all': {
        const open = actionEl.dataset.mode === 'open';
        const alerts = (state.report?.alerts || []).filter(
          (alert) => alert.severity !== 'info' && !alert.important,
        );
        store.mutate((draft) => {
          if (!(draft.ui.alertGroupOverrides instanceof Map)) {
            draft.ui.alertGroupOverrides = new Map();
          }
          for (const alert of alerts) {
            const key = String(alert.insCode ?? alert.symbol ?? '');
            if (key) draft.ui.alertGroupOverrides.set(key, open);
          }
        });
        renderCurrentView();
        break;
      }
      case 'open-radar-filter':
        openFilterSheet();
        break;
      case 'reset-radar-filters':
        resetRadarFilters();
        break;
      case 'load-more-radar':
        store.mutate((draft) => {
          draft.radarState.visibleCount = (draft.radarState.visibleCount || RADAR_PAGE_SIZE) + 50;
        });
        if (state.view === 'radar') renderCurrentView();
        break;
      case 'toggle-rule':
        void toggleRule(actionEl);
        break;
      case 'reload-app':
        window.location.reload();
        break;
      default:
        break;
    }
  }

  let eventsBound = false;

  function bindEvents() {
    if (eventsBound) return;
    eventsBound = true;

    document.addEventListener('click', (event) => {
      const clickTarget = /** @type {Element|null} */ (event.target);
      const navButton = /** @type {HTMLElement|null} */ (clickTarget?.closest('[data-nav]'));
      if (navButton) {
        setView(navButton.dataset.nav);
        return;
      }
      const actionEl = /** @type {HTMLElement|null} */ (clickTarget?.closest('[data-action]'));
      if (!actionEl) return;
      if (actionEl.tagName === 'BUTTON') event.preventDefault();
      handleAction(actionEl);
    });

    document.addEventListener('submit', (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      if (form.dataset.form === 'stock') {
        event.preventDefault();
        void saveStockForm(form);
      } else if (form.dataset.form === 'radar-filter') {
        event.preventDefault();
        applyRadarFilterForm(form);
      }
    });

    document.addEventListener('change', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.matches('[data-setting]')) {
        void handleSettingChange(target);
        return;
      }
      if (target.id === 'backup-file') {
        const input = /** @type {HTMLInputElement} */ (target);
        const file = input.files && input.files[0];
        void loadBackupFile(file);
        return;
      }
      if (target.id === 'backup-replace') {
        toggleBackupReplace(/** @type {HTMLInputElement} */ (target).checked);
        return;
      }
      if (target.matches('[data-pe-toggle]')) {
        document
          .getElementById('pe-fields')
          ?.classList.toggle('hidden', !(/** @type {HTMLInputElement} */ (target).checked));
        return;
      }
      if (target.matches('[data-sort-field]')) {
        const option = RADAR_SORT_MAP.get(/** @type {HTMLSelectElement} */ (target).value);
        const dirSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('filter-sort-dir'));
        if (dirSelect) dirSelect.value = option?.defaultDir || 'asc';
        return;
      }
      if (target.matches('input[type="checkbox"]')) {
        const group = target.closest('[data-filter-group]');
        if (group && target.id?.endsWith('-enabled')) {
          group.classList.toggle('filter-enabled', /** @type {HTMLInputElement} */ (target).checked);
        }
      }
    });

    document.addEventListener('input', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const inputTarget = /** @type {HTMLInputElement} */ (target);
      if (target.id === 'stock-symbol') {
        updateSymbolSuggestions(inputTarget.value);
      } else if (target.id === 'radar-search') {
        store.setState({
          radarSearch: {
            query: inputTarget.value,
            selectedInsCode: inputTarget.value.trim() ? null : (state.radarSearch?.selectedInsCode ?? null),
          },
        });
        updateRadarSearchUi();
      }
      if (target.closest?.('#stock-form')) target.removeAttribute?.('aria-invalid');
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && (state.ui.modal || state.ui.sheet)) {
        closeOverlays();
      }
    });

    window.addEventListener('online', () => {
      store.setState({ offline: false, now: new Date(), lastStatusCheckAt: 0 });
      if (!hasOpenOverlay()) renderHeader();
      requestViewRender();
      showToast('اتصال اینترنت برقرار شد.', 'success');
      void refreshMarket({ manual: false, reason: 'online' });
    });

    window.addEventListener('offline', () => {
      store.setState({ offline: true, liveOpen: false });
      if (!hasOpenOverlay()) renderHeader();
      requestViewRender();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        store.setState({ now: new Date(), lastStatusCheckAt: 0 });
        if (!hasOpenOverlay()) renderHeader();
        void checkMarketStatusLight();
        maybeRetryOfficialDaily();
        maybeAutoRefresh();
      }
    });
  }

  return {
    bindEvents,
    handleAction,
    formatSettingInput,
    handleSettingChange,
    toggleRule,
    buildStockDraft,
    openStockForm,
    updateSymbolSuggestions,
    updateRadarSearchUi,
    pickRadarSearch,
    clearRadarSearch,
    pickSymbol,
    showFormError,
    saveStockForm,
    openDeleteConfirm,
    confirmDelete,
    openFilterSheet,
    closeOverlays,
    resetRadarFilters,
    applyRadarFilterForm,
    runDiagnostics,
    copyDiagnostics,
    openDiagnostics,
    exportBackup,
    openBackupImport,
    loadBackupFile,
    toggleBackupReplace,
    confirmBackupImport,
  };
}
