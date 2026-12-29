import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHarness, installDomStubs, resetDomStubs } from './helpers/appHarness.js';
import { RULES, RADAR_FILTERS } from '../src/conditions/registry.js';
import { BACKUP_FORMAT, serializeBackup } from '../src/domain/backup.js';
import { normalizeSymbol } from '../src/domain/normalize.js';
import { formatNumber } from '../src/utils/format.js';

const { testDirectConnectionMock } = vi.hoisted(() => ({
  testDirectConnectionMock: vi.fn(),
}));

vi.mock('../src/api.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    testDirectConnection: testDirectConnectionMock,
  };
});

const DEFAULT_CONNECTION_RESULT = {
  ok: true,
  stage: 'done',
  status: 200,
  latencyMs: 12,
  url: 'https://fixture.test/StaticData/GetTime',
  message: 'ok',
};

let harnesses = [];
let env = null;

async function makeHarness({ dom = {}, ...options } = {}) {
  env = installDomStubs({
    elements: {
      'toast-root': { tagName: 'div' },
      ...(dom.elements || {}),
    },
    ...dom,
    force: true,
  });
  const h = await createHarness(options);
  harnesses.push(h);
  h.env = env;
  return h;
}

async function flushPromises(rounds = 12) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

function toastHtml(h) {
  return h.env.document.getElementById('toast-root')?.innerHTML || '';
}

function clearToast(h) {
  const root = h.env.document.getElementById('toast-root');
  if (root) root.innerHTML = '';
}

function setModal(h, modal) {
  h.store.setState({ ui: { ...h.state.ui, modal } });
}

function setUi(h, patch) {
  h.store.setState({ ui: { ...h.state.ui, ...patch } });
}

function makeStock(overrides = {}) {
  const symbol = overrides.symbol || 'FOLD';
  return {
    symbol,
    insCode: overrides.insCode || '1001',
    name: overrides.name || 'فولاد مبارکه',
    sectorCode: overrides.sectorCode || '1',
    sectorName: 'فلزات اساسی',
    pe: 8,
    priceLast: 12000,
    priceClose: 11900,
    priceYesterday: 11700,
    volume: 1200000,
    value: 14000000000,
    halted: false,
    lastTradeDate: null,
    ...overrides,
  };
}

function seedStocks(h, stocks) {
  h.store.setState({
    stocks,
    stocksByIns: new Map(stocks.map((stock) => [String(stock.insCode), stock])),
    stocksBySymbol: new Map(stocks.map((stock) => [normalizeSymbol(stock.symbol), stock])),
  });
}

function actionEl(h, dataset = {}, extra = {}) {
  return h.env.createElement('button', { dataset, ...extra });
}

function defaultFilterFields(_h) {
  const fields = {};
  for (const filter of RADAR_FILTERS) {
    fields[`f-${filter.id}-enabled`] = { tagName: 'input', type: 'checkbox', checked: false };
    for (const field of filter.fields || []) {
      if (field.type === 'select') {
        fields[`f-${filter.id}-${field.name}`] = {
          tagName: 'select',
          value: field.options?.[0]?.value || '',
        };
      } else if (field.type === 'sector') {
        fields[`f-${filter.id}-${field.name}`] = { tagName: 'select', value: '' };
      } else {
        const initial =
          field.name in filter.defaults && filter.defaults[field.name] !== null
            ? String(filter.defaults[field.name])
            : '';
        fields[`f-${filter.id}-${field.name}`] = { tagName: 'input', value: initial };
      }
    }
  }
  fields['filter-error'] = { tagName: 'div', hidden: true };
  fields['filter-sort-field'] = { tagName: 'select', value: '' };
  fields['filter-sort-dir'] = { tagName: 'select', value: 'asc' };
  return fields;
}

function setupStockFormDom(h, { modal, values = {} }) {
  const modalError = h.env.register('modal-error', { tagName: 'div', hidden: true });
  const form = h.env.register('stock-form', { tagName: 'form', dataset: { form: 'stock' } });
  const submit = h.env.createElement('button', { type: 'submit' });
  form.appendChild(submit);
  const ids = ['stock-symbol', 'stock-buy', 'stock-sale', 'stock-note', 'pe-enabled', 'pe-dir', 'pe-pct'];
  const elements = {};
  for (const id of ids) {
    const tagName = id === 'stock-note' ? 'textarea' : id === 'pe-dir' ? 'select' : 'input';
    const element = h.env.register(id, {
      tagName,
      type: id === 'pe-enabled' ? 'checkbox' : tagName === 'input' ? 'text' : undefined,
    });
    element.value = '';
    element.checked = false;
    form.appendChild(element);
    elements[id] = element;
  }
  modalError.textContent = '';
  modalError.hidden = true;
  for (const [id, value] of Object.entries(values)) {
    const element = elements[id] || h.env.document.getElementById(id);
    if (typeof value === 'boolean') element.checked = value;
    else element.value = String(value);
  }
  if (modal) setModal(h, modal);
  return { form, submit, elements, modalError };
}

function backupFile(payload, name = 'backup.json', textOverride = null) {
  return {
    name,
    text: async () => textOverride ?? JSON.stringify(payload),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-23T06:30:00.000Z'));
  testDirectConnectionMock.mockReset();
  testDirectConnectionMock.mockResolvedValue({ ...DEFAULT_CONNECTION_RESULT });
});

afterEach(async () => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const h of harnesses) {
    try {
      await h.db.close();
    } catch {
      // ignore
    }
  }
  harnesses = [];
  resetDomStubs();
  env = null;
});

describe('setting changes', () => {
  it('formats setting input and rejects unknown keys', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    expect(actions.formatSettingInput({ type: 'select' }, 'close')).toBe('close');
    expect(actions.formatSettingInput({ type: 'number' }, '15.5')).toBe(formatNumber(15.5, { max: 2 }));
    expect(actions.formatSettingInput({ type: 'number' }, 'abc')).toBe('');

    const input = h.env.createElement('input', { dataset: { setting: 'unknown_key' }, value: '5' });
    await actions.handleSettingChange(input);
    expect(h.state.settings).toEqual(expect.objectContaining({ near_sale_threshold_pct: 10 }));
    expect(input.value).toBe('5');
    expect(toastHtml(h)).toBe('');
  });

  it('validates numeric bounds and select options with range hints', async () => {
    const h = await makeHarness();
    const { actions } = h.services;

    const numeric = h.env.createElement('input', {
      dataset: { setting: 'near_sale_threshold_pct' },
      value: '500',
    });
    await actions.handleSettingChange(numeric);
    expect(numeric.value).toBe(formatNumber(10, { max: 2 }));
    expect(h.state.settings.near_sale_threshold_pct).toBe(10);
    expect(toastHtml(h)).toContain('نامعتبر');
    expect(toastHtml(h)).toContain('بین');
    expect((await h.repo.getSettings()).near_sale_threshold_pct).toBe(10);

    clearToast(h);
    const nonNumeric = h.env.createElement('input', {
      dataset: { setting: 'near_sale_threshold_pct' },
      value: 'abc',
    });
    await actions.handleSettingChange(nonNumeric);
    expect(toastHtml(h)).toContain('نامعتبر');
    expect(nonNumeric.value).toBe(formatNumber(10, { max: 2 }));

    clearToast(h);
    const selectInvalid = h.env.createElement('input', {
      dataset: { setting: 'price_basis' },
      value: 'bogus',
    });
    await actions.handleSettingChange(selectInvalid);
    expect(selectInvalid.value).toBe('last');
    expect(toastHtml(h)).toContain('نامعتبر');
    expect(toastHtml(h)).not.toContain('بین');

    clearToast(h);
    const unchanged = h.env.createElement('input', {
      dataset: { setting: 'near_sale_threshold_pct' },
      value: '10',
    });
    await actions.handleSettingChange(unchanged);
    expect(unchanged.value).toBe(formatNumber(10, { max: 2 }));
    expect(toastHtml(h)).toBe('');
  });

  it('persists valid settings and handles related side effects', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    h.state.view = 'radar';
    h.store.setState({ volumeMeta: { targetDays: 5, builtDays: 5 } });

    const input = h.env.createElement('input', {
      dataset: { setting: 'volume_avg_days' },
      value: '30',
    });
    await actions.handleSettingChange(input);
    expect(h.state.settings.volume_avg_days).toBe(30);
    expect(input.value).toBe(formatNumber(30, { max: 2 }));
    expect((await h.repo.getSettings()).volume_avg_days).toBe(30);
    expect(h.state.volumeMap).toBeInstanceOf(Map);
    expect(toastHtml(h)).toContain('ذخیره شد');

    clearToast(h);
    const queueInput = h.env.createElement('input', {
      dataset: { setting: 'queue_history_days' },
      value: '45',
    });
    await actions.handleSettingChange(queueInput);
    expect(h.state.settings.queue_history_days).toBe(45);

    const refreshInput = h.env.createElement('input', {
      dataset: { setting: 'refresh_seconds' },
      value: '120',
    });
    await actions.handleSettingChange(refreshInput);
    expect(h.state.settings.refresh_seconds).toBe(120);

    const select = h.env.createElement('input', {
      dataset: { setting: 'price_basis' },
      value: 'close',
    });
    await actions.handleSettingChange(select);
    expect(h.state.settings.price_basis).toBe('close');
    expect((await h.repo.getSettings()).price_basis).toBe('close');
  });

  it('rolls back setting state when repository persistence fails', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    vi.spyOn(h.repo, 'setSetting').mockRejectedValueOnce(new Error('disk full'));

    const input = h.env.createElement('input', {
      dataset: { setting: 'near_sale_threshold_pct' },
      value: '25',
    });
    await actions.handleSettingChange(input);
    expect(h.state.settings.near_sale_threshold_pct).toBe(10);
    expect(input.value).toBe(formatNumber(10, { max: 2 }));
    expect(toastHtml(h)).toContain('ناموفق');
    expect((await h.repo.getSettings()).near_sale_threshold_pct).toBe(10);
  });
});

describe('rule toggles', () => {
  it('persists rule toggle state and updates classes and ARIA', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    const ruleId = RULES[0].id;
    const initial = h.state.toggles[ruleId] !== false;
    const card = h.env.createElement('div', { classList: ['rule-card'] });
    card.setAttribute('data-rule-card', '');
    const button = h.env.createElement('button', { dataset: { ruleId } });
    card.appendChild(button);

    await actions.toggleRule(button);
    const next = !initial;
    expect(h.state.toggles[ruleId]).toBe(next);
    expect((await h.repo.getRuleToggles())[ruleId]).toBe(next);
    expect(button.classList.contains('on')).toBe(next);
    expect(button.getAttribute('aria-checked')).toBe(String(next));
    expect(card.classList.contains('rule-disabled')).toBe(!next);
    expect(toastHtml(h)).toContain(next ? 'فعال شد' : 'غیرفعال شد');

    await actions.toggleRule(button);
    expect(h.state.toggles[ruleId]).toBe(initial);

    const noId = h.env.createElement('button');
    await actions.toggleRule(noId);
    expect(h.state.toggles[ruleId]).toBe(initial);
  });

  it('rolls back rule toggle when repository persistence fails', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    const ruleId = RULES[0].id;
    const initial = h.state.toggles[ruleId] !== false;
    const card = h.env.createElement('div', { classList: ['rule-card'] });
    card.setAttribute('data-rule-card', '');
    const button = h.env.createElement('button', { dataset: { ruleId } });
    button.classList.toggle('on', initial);
    button.setAttribute('aria-checked', String(initial));
    card.appendChild(button);
    vi.spyOn(h.repo, 'setRuleToggle').mockRejectedValueOnce(new Error('storage error'));

    await actions.toggleRule(button);
    expect(h.state.toggles[ruleId]).toBe(initial);
    expect(button.classList.contains('on')).toBe(initial);
    expect(button.getAttribute('aria-checked')).toBe(String(initial));
    expect(card.classList.contains('rule-disabled')).toBe(initial);
    expect(toastHtml(h)).toContain('ناموفق');
  });
});

describe('stock drafts and suggestions', () => {
  it('builds stock drafts from rows, explicit stocks, and symbol overrides', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    const stock = makeStock({ symbol: 'FOLD', insCode: '1001', name: 'فولاد' });
    seedStocks(h, [stock]);
    const row = {
      id: 7,
      symbol: 'FOLD',
      name: '',
      ins_code: null,
      buy_price: 1000,
      sale_price: 1500,
      note: 'یادداشت',
      pe_cond_dir: 'cheaper',
      pe_cond_pct: 20,
    };
    const fromRow = actions.buildStockDraft(row);
    expect(fromRow).toMatchObject({
      id: 7,
      symbol: 'FOLD',
      name: 'فولاد',
      ins_code: '1001',
      buy_price: 1000,
      sale_price: 1500,
      pe_enabled: true,
    });
    const fromStock = actions.buildStockDraft(null, stock);
    expect(fromStock).toMatchObject({
      id: null,
      symbol: 'FOLD',
      name: 'فولاد',
      ins_code: '1001',
      pe_enabled: false,
    });
    const fromSymbol = actions.buildStockDraft(null, null, 'FOLD');
    expect(fromSymbol.symbol).toBe('FOLD');
    expect(fromSymbol.name).toBe('فولاد');
    const empty = actions.buildStockDraft();
    expect(empty).toMatchObject({ id: null, symbol: '', name: '', ins_code: null, pe_enabled: false });
  });

  it('updates symbol suggestions for empty, matching, and missing queries', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    actions.updateSymbolSuggestions('F');
    h.env.register('symbol-suggestions', { tagName: 'div', hidden: true, innerHTML: 'old' });
    seedStocks(h, [
      makeStock({ symbol: 'FOLD', insCode: '1', name: 'فولاد' }),
      makeStock({ symbol: 'FOOLAD', insCode: '2', name: 'فولاد ۲' }),
      makeStock({ symbol: 'ZZZ', insCode: '3', name: 'سایر' }),
    ]);

    actions.updateSymbolSuggestions('');
    const container = h.env.document.getElementById('symbol-suggestions');
    expect(container.hidden).toBe(true);
    expect(container.innerHTML).toBe('');

    actions.updateSymbolSuggestions('F');
    expect(container.hidden).toBe(false);
    expect(container.innerHTML).toContain('data-action="pick-symbol"');
    expect(container.innerHTML).toContain('FOLD');
    expect(container.innerHTML).toContain('FOOLAD');

    actions.updateSymbolSuggestions('zzz');
    expect(container.hidden).toBe(false);
    expect(container.innerHTML).toContain('ZZZ');

    actions.updateSymbolSuggestions('not-found-xyz');
    expect(container.hidden).toBe(false);
    expect(container.innerHTML).toContain('پیدا نشد');
  });

  it('opens add/edit stock forms and focuses the right input', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    const stock = makeStock({ symbol: 'FOLD', insCode: '1001', name: 'فولاد' });
    seedStocks(h, [stock]);
    const symbolInput = h.env.register('stock-symbol', { tagName: 'input' });
    const buyInput = h.env.register('stock-buy', { tagName: 'input' });

    actions.openStockForm({ mode: 'add', symbol: 'FOLD' });
    expect(h.state.ui.sheet).toBeNull();
    expect(h.state.ui.modal).toMatchObject({
      type: 'stockForm',
      mode: 'add',
      draft: expect.objectContaining({ symbol: 'FOLD', ins_code: '1001', name: 'فولاد' }),
    });
    vi.advanceTimersByTime(40);
    expect(symbolInput.focusCount).toBeGreaterThan(0);

    const saved = await h.repo.saveWatchlistItem({
      symbol: 'FOLD',
      ins_code: '1001',
      name: 'فولاد',
      buy_price: 1000,
      sale_price: 1500,
      note: '',
      pe_cond_dir: null,
      pe_cond_pct: null,
    });
    h.store.setState({ watchlist: await h.repo.getWatchlist() });
    actions.openStockForm({ mode: 'add', symbol: 'FOLD' });
    expect(h.state.ui.modal).toMatchObject({
      type: 'stockForm',
      mode: 'edit',
      draft: expect.objectContaining({ id: saved.id, symbol: 'FOLD' }),
    });
    vi.advanceTimersByTime(40);
    expect(buyInput.focusCount).toBeGreaterThan(0);
    expect(toastHtml(h)).toContain('از قبل');

    actions.openStockForm({ mode: 'edit', id: saved.id });
    expect(h.state.ui.modal).toMatchObject({ mode: 'edit' });
    expect(h.state.ui.modal.draft.id).toBe(saved.id);

    const previousModal = h.state.ui.modal;
    actions.openStockForm({ mode: 'edit', id: 9999 });
    expect(h.state.ui.sheet).toBeNull();
    expect(h.state.ui.modal).toBe(previousModal);

    actions.openStockForm();
    expect(h.state.ui.modal).toMatchObject({
      mode: 'add',
      draft: expect.objectContaining({ id: null, symbol: '' }),
    });
    vi.advanceTimersByTime(40);
    expect(symbolInput.focusCount).toBeGreaterThan(0);
  });

  it('opens prefilled edit from radar for watched symbols and add for unwatched symbols', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    const watched = makeStock({ symbol: 'FOLD', insCode: '1001', name: 'فولاد' });
    const unwatched = makeStock({ symbol: 'KGL', insCode: '2002', name: 'کگل' });
    seedStocks(h, [watched, unwatched]);
    const saved = await h.repo.saveWatchlistItem({
      symbol: 'FOLD',
      ins_code: '1001',
      name: 'فولاد',
      buy_price: 5800,
      sale_price: 6350,
      note: 'یادداشت آزمایشی',
      pe_cond_dir: 'expensive',
      pe_cond_pct: 10,
    });
    h.store.setState({ watchlist: await h.repo.getWatchlist() });
    h.env.register('stock-symbol', { tagName: 'input' });

    actions.handleAction(actionEl(h, { action: 'edit-from-radar', symbol: 'FOLD' }));
    expect(h.state.ui.modal).toMatchObject({
      type: 'stockForm',
      mode: 'edit',
      draft: {
        id: saved.id,
        symbol: 'FOLD',
        name: 'فولاد',
        ins_code: '1001',
        buy_price: 5800,
        sale_price: 6350,
        note: 'یادداشت آزمایشی',
        pe_cond_dir: 'expensive',
        pe_cond_pct: 10,
        pe_enabled: true,
      },
    });
    expect(toastHtml(h)).not.toContain('از قبل');

    actions.handleAction(actionEl(h, { action: 'close-modal' }));
    actions.handleAction(actionEl(h, { action: 'edit-from-radar', symbol: 'KGL' }));
    expect(h.state.ui.modal).toMatchObject({
      type: 'stockForm',
      mode: 'add',
      draft: expect.objectContaining({ id: null, symbol: 'KGL', name: 'کگل', ins_code: '2002' }),
    });
    expect(toastHtml(h)).not.toContain('از قبل');
  });

  it('updates radar search UI and handles pick/clear flows', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    const stock = makeStock({ symbol: 'FOLD', insCode: '1001', name: 'فولاد' });
    seedStocks(h, [stock]);
    h.store.setState({ radarBase: [stock], radarSearch: { query: 'F', selectedInsCode: null } });
    const input = h.env.register('radar-search', { tagName: 'input', value: 'F' });
    const suggestions = h.env.register('radar-search-suggestions', { tagName: 'div' });
    const result = h.env.register('radar-search-result', { tagName: 'div' });

    actions.updateRadarSearchUi();
    expect(suggestions.innerHTML).toContain('pick-radar-search');
    expect(suggestions.hidden).toBe(false);
    expect(result.innerHTML).toBe('');

    actions.pickRadarSearch('missing');
    expect(h.state.radarSearch.selectedInsCode).toBeNull();

    actions.pickRadarSearch('1001');
    expect(h.state.radarSearch).toEqual({ query: '', selectedInsCode: '1001' });
    expect(input.value).toBe('');
    expect(result.innerHTML).toContain('گزارش سریع');
    expect(result.innerHTML).toContain('FOLD');
    expect(result.scrolledIntoView.length).toBe(1);
    expect(suggestions.hidden).toBe(true);

    actions.clearRadarSearch();
    expect(h.state.radarSearch).toEqual({ query: '', selectedInsCode: null });
    expect(result.innerHTML).toBe('');
    expect(input.value).toBe('');

    actions.updateRadarSearchUi();
    expect(suggestions.innerHTML).toBe('');
  });

  it('picks a symbol and shows form errors with focus', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    const input = h.env.register('stock-symbol', { tagName: 'input' });
    const hint = h.env.register('symbol-hint', { tagName: 'p' });
    const container = h.env.register('symbol-suggestions', { tagName: 'div', hidden: false });
    actions.pickSymbol(h.env.createElement('button', { dataset: { symbol: 'FOLD', name: 'فولاد' } }));
    expect(input.value).toBe('FOLD');
    expect(input.focusCount).toBeGreaterThan(0);
    expect(hint.textContent).toContain('فولاد');
    expect(container.hidden).toBe(true);

    const form = h.env.register('stock-form', { tagName: 'form' });
    const modalError = h.env.register('modal-error', { tagName: 'div', hidden: true });
    const symbolInput = h.env.register('stock-symbol', { tagName: 'input' });
    form.appendChild(symbolInput);
    symbolInput.setAttribute('aria-invalid', 'true');
    const buyInput = h.env.createElement('input');
    buyInput.setAttribute('aria-invalid', 'true');
    form.appendChild(buyInput);

    actions.showFormError('پیام خطا', symbolInput);
    expect(modalError.textContent).toBe('پیام خطا');
    expect(modalError.hidden).toBe(false);
    expect(buyInput.hasAttribute('aria-invalid')).toBe(false);
    expect(symbolInput.getAttribute('aria-invalid')).toBe('true');
    expect(symbolInput.focusCount).toBeGreaterThan(0);

    actions.showFormError('فقط پیام');
    expect(modalError.textContent).toBe('فقط پیام');
  });
});

describe('stock form save and delete', () => {
  it('saves a new stock with PE condition and handles repository unique errors', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    seedStocks(h, [makeStock({ symbol: 'FOLD', insCode: '1001', name: 'فولاد' })]);
    const { form, submit, modalError } = setupStockFormDom(h, {
      modal: {
        type: 'stockForm',
        mode: 'add',
        draft: { id: null, symbol: '', name: '', ins_code: null, pe_cond_dir: null, pe_cond_pct: null },
      },
      values: {
        'stock-symbol': 'FOLD',
        'stock-buy': '1000',
        'stock-sale': '1200',
        'stock-note': ' یادداشت ',
        'pe-enabled': true,
        'pe-dir': 'expensive',
        'pe-pct': '15',
      },
    });

    await actions.saveStockForm(form);
    const rows = await h.repo.getWatchlist();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      symbol: 'FOLD',
      ins_code: '1001',
      name: 'فولاد',
      buy_price: 1000,
      sale_price: 1200,
      note: 'یادداشت',
      pe_cond_dir: 'expensive',
      pe_cond_pct: 15,
    });
    expect(h.state.watchlist).toEqual(rows);
    expect(h.state.ui.modal).toBeNull();
    expect(submit.disabled).toBe(true);
    expect(modalError.hidden).toBe(true);
    expect(toastHtml(h)).toContain('اضافه شد');

    const duplicate = setupStockFormDom(h, {
      modal: {
        type: 'stockForm',
        mode: 'add',
        draft: { id: null, symbol: '', name: '', ins_code: null, pe_cond_dir: null, pe_cond_pct: null },
      },
      values: { 'stock-symbol': 'FOLD' },
    });
    vi.spyOn(h.repo, 'saveWatchlistItem').mockRejectedValueOnce(
      new Error('UNIQUE constraint failed: watchlist.symbol'),
    );
    await actions.saveStockForm(duplicate.form);
    expect(duplicate.modalError.textContent).toContain('قبلاً');
    expect(duplicate.elements['stock-symbol'].getAttribute('aria-invalid')).toBe('true');
    expect(duplicate.submit.disabled).toBe(false);
  });

  it('edits an existing stock and reports validation and storage errors', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    seedStocks(h, [
      makeStock({ symbol: 'FOLD', insCode: '1001', name: 'فولاد' }),
      makeStock({ symbol: 'MSFT', insCode: '2002', name: 'مایکروسافت' }),
    ]);
    const saved = await h.repo.saveWatchlistItem({
      symbol: 'FOLD',
      ins_code: '1001',
      name: 'فولاد',
      buy_price: 1000,
      sale_price: 1200,
      note: '',
      pe_cond_dir: null,
      pe_cond_pct: null,
    });
    h.store.setState({ watchlist: await h.repo.getWatchlist() });
    const { form } = setupStockFormDom(h, {
      modal: {
        type: 'stockForm',
        mode: 'edit',
        draft: { id: saved.id, symbol: 'FOLD', name: 'فولاد', ins_code: '1001' },
      },
      values: { 'stock-symbol': 'FOLD', 'stock-buy': '1100', 'stock-sale': '1300' },
    });
    await actions.saveStockForm(form);
    expect((await h.repo.getWatchlist())[0]).toMatchObject({ buy_price: 1100, sale_price: 1300 });
    expect(toastHtml(h)).toContain('ویرایش شد');

    const invalid = setupStockFormDom(h, {
      modal: {
        type: 'stockForm',
        mode: 'add',
        draft: { id: null, symbol: '', name: '', ins_code: null, pe_cond_dir: null, pe_cond_pct: null },
      },
      values: { 'stock-symbol': 'MSFT', 'stock-buy': '-5' },
    });
    await actions.saveStockForm(invalid.form);
    expect(invalid.modalError.textContent).toContain('قیمت هدف خرید');
    expect(invalid.elements['stock-buy'].getAttribute('aria-invalid')).toBe('true');
    expect(invalid.elements['stock-buy'].focusCount).toBeGreaterThan(0);

    const peInvalid = setupStockFormDom(h, {
      modal: {
        type: 'stockForm',
        mode: 'add',
        draft: { id: null, symbol: '', name: '', ins_code: null, pe_cond_dir: null, pe_cond_pct: null },
      },
      values: {
        'stock-symbol': 'MSFT',
        'pe-enabled': true,
        'pe-dir': 'cheaper',
        'pe-pct': '2000',
      },
    });
    await actions.saveStockForm(peInvalid.form);
    expect(peInvalid.modalError.textContent).toContain('P/E');
    expect(peInvalid.elements['pe-pct'].getAttribute('aria-invalid')).toBe('true');

    const duplicate = setupStockFormDom(h, {
      modal: {
        type: 'stockForm',
        mode: 'add',
        draft: { id: null, symbol: '', name: '', ins_code: null, pe_cond_dir: null, pe_cond_pct: null },
      },
      values: { 'stock-symbol': 'FOLD' },
    });
    await actions.saveStockForm(duplicate.form);
    expect(duplicate.modalError.textContent).toContain('قبلاً');

    const failing = setupStockFormDom(h, {
      modal: {
        type: 'stockForm',
        mode: 'add',
        draft: { id: null, symbol: '', name: '', ins_code: null, pe_cond_dir: null, pe_cond_pct: null },
      },
      values: { 'stock-symbol': 'MSFT' },
    });
    vi.spyOn(h.repo, 'saveWatchlistItem').mockRejectedValueOnce(new Error('disk write failed'));
    await actions.saveStockForm(failing.form);
    expect(failing.modalError.textContent).toContain('ناموفق');
    expect(failing.submit.disabled).toBe(false);

    setModal(h, null);
    const noModalForm = h.env.register('stock-form', { tagName: 'form' });
    await actions.saveStockForm(noModalForm);
    expect(h.state.ui.modal).toBeNull();
  });

  it('opens delete confirmation and confirms or reports delete failures', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    const saved = await h.repo.saveWatchlistItem({
      symbol: 'FOLD',
      ins_code: '1001',
      name: 'فولاد',
      buy_price: null,
      sale_price: null,
      note: '',
      pe_cond_dir: null,
      pe_cond_pct: null,
    });
    h.store.setState({ watchlist: await h.repo.getWatchlist() });

    actions.openDeleteConfirm(9999);
    expect(h.state.ui.modal).toBeNull();

    actions.openDeleteConfirm(saved.id);
    expect(h.state.ui.modal).toMatchObject({ type: 'confirmDelete', row: { id: saved.id } });

    await actions.confirmDelete(saved.id);
    expect(await h.repo.getWatchlist()).toHaveLength(0);
    expect(h.state.watchlist).toHaveLength(0);
    expect(h.state.ui.modal).toBeNull();
    expect(toastHtml(h)).toContain('حذف شد');

    const second = await h.repo.saveWatchlistItem({
      symbol: 'MSFT',
      ins_code: '2002',
      name: 'مایکروسافت',
      buy_price: null,
      sale_price: null,
      note: '',
      pe_cond_dir: null,
      pe_cond_pct: null,
    });
    h.store.setState({ watchlist: await h.repo.getWatchlist() });
    setModal(h, { type: 'confirmDelete', row: second });
    vi.spyOn(h.repo, 'deleteWatchlistItem').mockRejectedValueOnce(new Error('disk error'));
    await actions.confirmDelete(second.id);
    expect(h.state.ui.modal).toBeNull();
    expect(toastHtml(h)).toContain('ناموفق');
    expect((await h.repo.getWatchlist()).map((row) => row.id)).toContain(second.id);
  });
});

describe('radar filters', () => {
  it('opens/closes overlays and resets radar filters', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    h.store.setState({
      radarState: { filters: { pe_gap: { enabled: true, threshold: 5 } }, sort: null, visibleCount: 40 },
    });
    actions.openFilterSheet();
    expect(h.state.ui.sheet).toBe('radarFilter');
    expect(h.state.ui.modal).toBeNull();
    expect(h.state.radarDraft.pe_gap).toMatchObject({ enabled: true, threshold: 5 });
    expect(h.state.radarDraft).toHaveProperty('only_pe');

    actions.closeOverlays();
    expect(h.state.ui).toMatchObject({ sheet: null, modal: null });
    expect(h.state.radarDraft).toBeNull();

    h.state.view = 'radar';
    h.store.setState({
      radarState: {
        filters: { pe_gap: { enabled: true } },
        sort: { field: 'symbol', dir: 'asc' },
        visibleCount: 120,
      },
      radarDraft: { pe_gap: { enabled: true } },
      ui: { ...h.state.ui, sheet: 'radarFilter' },
    });
    actions.resetRadarFilters();
    expect(h.state.radarState).toEqual({ filters: null, sort: null, visibleCount: 40 });
    expect(h.state.radarDraft).toBeNull();
    expect(h.state.ui.sheet).toBeNull();
    expect(toastHtml(h)).toContain('پاک شد');
  });

  it('applies radar filters and reports invalid fields and validation errors', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    Object.entries(defaultFilterFields(h)).forEach(([id, options]) => h.env.register(id, options));
    const changed = {
      'f-pe_gap-enabled': true,
      'f-pe_gap-mode': 'expensive',
      'f-pe_gap-threshold': '25',
      'f-change_pct-enabled': true,
      'f-change_pct-days': '20',
      'f-change_pct-min': '',
      'f-change_pct-max': '5',
      'f-volume_surge-enabled': true,
      'f-volume_surge-minPct': '30',
      'f-min_value-enabled': true,
      'f-min_value-minBillion': '5',
      'f-sector-enabled': true,
      'f-sector-sectorCode': '2',
      'f-only_pe-enabled': true,
      'filter-sort-field': 'volumeSurge',
      'filter-sort-dir': 'desc',
    };
    for (const [id, value] of Object.entries(changed)) {
      const element = h.env.document.getElementById(id);
      if (typeof value === 'boolean') element.checked = value;
      else element.value = value;
    }
    h.state.view = 'radar';
    h.store.setState({ volumeMeta: { builtDays: 5 }, ui: { ...h.state.ui, sheet: 'radarFilter' } });
    const ok = actions.applyRadarFilterForm({});
    expect(ok).toBe(true);
    expect(h.state.radarState.filters.pe_gap).toEqual({ enabled: true, mode: 'expensive', threshold: 25 });
    expect(h.state.radarState.filters.change_pct).toEqual({
      enabled: true,
      min: null,
      max: 5,
      days: 20,
    });
    expect(h.state.radarState.sort).toEqual({ field: 'volumeSurge', dir: 'desc' });
    expect(h.state.ui.sheet).toBeNull();
    expect(toastHtml(h)).toContain('اعمال شد');

    const errorBox = h.env.document.getElementById('filter-error');
    h.env.document.getElementById('f-pe_gap-threshold').value = 'abc';
    expect(actions.applyRadarFilterForm({})).toBe(false);
    expect(errorBox.hidden).toBe(false);
    expect(errorBox.textContent).toContain('باید عددی معتبر باشد');

    h.env.document.getElementById('f-pe_gap-threshold').value = '25';
    h.env.document.getElementById('f-change_pct-min').value = 'abc';
    expect(actions.applyRadarFilterForm({})).toBe(false);
    expect(errorBox.textContent).toContain('باید عددی معتبر باشد');

    h.env.document.getElementById('f-change_pct-min').value = '';
    h.env.document.getElementById('f-change_pct-days').value = '0';
    expect(actions.applyRadarFilterForm({})).toBe(false);
    expect(errorBox.textContent).toContain('تعداد روز');
  });
});

describe('diagnostics', () => {
  it('runs diagnostics, keeps summary, and renders loading/done states', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    actions.updateRadarSearchUi();
    let resolveConnection;
    testDirectConnectionMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveConnection = resolve;
      }),
    );
    setUi(h, {
      modal: { type: 'diagnostics' },
      diag: { status: 'idle', result: null, summary: { generatedAt: 'prev', rows: [] } },
    });
    const pending = actions.runDiagnostics();
    expect(h.state.ui.diag).toMatchObject({
      status: 'loading',
      result: null,
      summary: { generatedAt: 'prev' },
    });
    resolveConnection({ ...DEFAULT_CONNECTION_RESULT });
    await pending;
    expect(h.state.ui.diag.status).toBe('done');
    expect(h.state.ui.diag.result).toEqual(DEFAULT_CONNECTION_RESULT);
    expect(h.state.ui.diag.summary.rows.length).toBeGreaterThan(0);
    expect(h.state.ui.modal).toEqual({ type: 'diagnostics' });
  });

  it('opens diagnostics modal and finishes loading', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    setModal(h, { type: 'confirmDelete', row: { id: 1 } });
    setUi(h, { sheet: 'radarFilter' });
    h.store.setState({ radarDraft: { x: 1 } });
    actions.openDiagnostics();
    expect(h.state.ui.modal).toEqual({ type: 'diagnostics' });
    expect(h.state.ui.sheet).toBeNull();
    expect(h.state.radarDraft).toBeNull();
    await flushPromises(20);
    expect(h.state.ui.diag.status).toBe('done');
    expect(testDirectConnectionMock).toHaveBeenCalled();
  });

  it('copies diagnostics via clipboard, execCommand fallback, and error toast', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    await actions.copyDiagnostics();
    expect(h.env.clipboardCalls).toHaveLength(0);
    expect(toastHtml(h)).toBe('');

    setUi(h, {
      diag: {
        status: 'done',
        result: null,
        summary: { generatedAt: '2026-12-23T06:30:00.000Z', rows: [{ label: 'نسخه', value: '1' }] },
      },
    });
    h.env.setClipboard(() => Promise.resolve());
    await actions.copyDiagnostics();
    expect(h.env.clipboardCalls).toHaveLength(1);
    expect(h.env.clipboardCalls[0]).toContain('تشخیص گزارش‌گر بورس');
    expect(toastHtml(h)).toContain('کپی شد');
    expect(h.env.execCommandCalls).toHaveLength(0);

    clearToast(h);
    h.env.setClipboard(() => Promise.reject(new Error('denied')));
    h.env.setExecCommandResult(true);
    await actions.copyDiagnostics();
    expect(h.env.execCommandCalls).toEqual(['copy']);
    expect(toastHtml(h)).toContain('کپی شد');
    const textarea = [...h.env.created].reverse().find((el) => el.tagName === 'TEXTAREA');
    expect(textarea.value).toContain('تشخیص گزارش‌گر بورس');
    expect(textarea.removed).toBe(true);
    expect(h.env.document.body.children).not.toContain(textarea);

    clearToast(h);
    h.env.setExecCommandResult(false);
    await actions.copyDiagnostics();
    expect(toastHtml(h)).toContain('کپی خودکار ممکن نشد');
  });
});

describe('backup export and import', () => {
  it('exports a backup payload and revokes the object URL', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    const saved = await h.repo.saveWatchlistItem({
      symbol: 'FOLD',
      ins_code: '1001',
      name: 'فولاد',
      buy_price: 1000,
      sale_price: 1500,
      note: 'یادداشت',
      pe_cond_dir: 'cheaper',
      pe_cond_pct: 20,
    });
    h.store.setState({
      watchlist: await h.repo.getWatchlist(),
      settings: { ...h.state.settings, near_sale_threshold_pct: 25 },
      toggles: { ...h.state.toggles, [RULES[0].id]: false },
    });
    actions.exportBackup();
    expect(h.env.createdUrls).toHaveLength(1);
    const { url, blob } = h.env.createdUrls[0];
    expect(blob.type).toBe('application/json');
    const payload = JSON.parse(await blob.text());
    expect(payload).toMatchObject({
      format: BACKUP_FORMAT,
      version: 1,
      exportedAt: '2026-12-23T06:30:00.000Z',
    });
    expect(payload.watchlist).toHaveLength(1);
    expect(payload.watchlist[0]).toMatchObject({ symbol: 'FOLD', buy_price: 1000 });
    expect(payload.settings.near_sale_threshold_pct).toBe(25);
    expect(payload.ruleToggles[RULES[0].id]).toBe(false);
    const link = h.env.created.find((el) => el.tagName === 'A');
    expect(link.href).toBe(url);
    expect(link.download).toBe('bourse-pwa-backup-20261223T0630.json');
    expect(link.clickCount).toBe(1);
    expect(link.removed).toBe(true);
    expect(h.env.document.body.children).not.toContain(link);
    expect(toastHtml(h)).toContain('پشتیبان ساخته شد');
    vi.advanceTimersByTime(1500);
    expect(h.env.revokedUrls).toContain(url);
    expect(saved.id).toBeGreaterThan(0);
  });

  it('opens backup import and previews valid/invalid files', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    const existing = await h.repo.saveWatchlistItem({
      symbol: 'FOLD',
      ins_code: '1001',
      name: 'فولاد',
      buy_price: null,
      sale_price: null,
      note: '',
      pe_cond_dir: null,
      pe_cond_pct: null,
    });
    h.store.setState({ watchlist: await h.repo.getWatchlist() });
    const payload = serializeBackup({
      watchlist: [
        { symbol: 'FOLD', buy_price: 900 },
        { symbol: 'MSFT', name: 'مایکروسافت', buy_price: 200 },
      ],
      settings: { near_sale_threshold_pct: 25 },
      ruleToggles: { [RULES[0].id]: false },
    });
    const file = backupFile(payload, 'my-backup.json');
    setModal(h, null);
    await actions.loadBackupFile(file);
    expect(h.state.ui.modal).toBeNull();

    actions.openBackupImport();
    expect(h.state.ui.modal).toEqual({ type: 'backupImport', draft: null, error: null });
    await actions.loadBackupFile(null);
    expect(h.state.ui.modal).toMatchObject({ type: 'backupImport', draft: null, error: null });

    const readError = backupFile(payload, 'bad.json', null);
    readError.text = async () => {
      throw new Error('read failed');
    };
    await actions.loadBackupFile(readError);
    expect(h.state.ui.modal.error).toContain('خواندن فایل پشتیبان ممکن نشد');
    expect(h.state.ui.modal.draft).toBeNull();

    await actions.loadBackupFile(backupFile(null, 'bad.json', '{not json'));
    expect(h.state.ui.modal.error).toContain('JSON معتبر نیست');
    expect(h.state.ui.modal.draft).toBeNull();

    await actions.loadBackupFile(file);
    expect(h.state.ui.modal.error).toBeNull();
    expect(h.state.ui.modal.draft).toMatchObject({
      fileName: 'my-backup.json',
      replaceWatchlist: false,
    });
    expect(h.state.ui.modal.draft.backup.watchlist).toHaveLength(2);
    expect(h.state.ui.modal.draft.summary).toMatchObject({
      watchlistIncoming: 2,
      add: 1,
      update: 1,
      keepExisting: 0,
      remove: 0,
      settingsCount: 1,
      rulesCount: 1,
    });
    expect(existing.id).toBeGreaterThan(0);

    const unnamed = backupFile(payload, undefined);
    await actions.loadBackupFile(unnamed);
    expect(h.state.ui.modal.draft.fileName).toBe('backup.json');
  });

  it('toggles replace mode and confirms merge/replace imports with error handling', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    const existing = await h.repo.saveWatchlistItem({
      symbol: 'FOLD',
      ins_code: '1001',
      name: 'فولاد',
      buy_price: null,
      sale_price: null,
      note: '',
      pe_cond_dir: null,
      pe_cond_pct: null,
    });
    h.store.setState({ watchlist: await h.repo.getWatchlist(), view: 'radar' });
    const payload = serializeBackup({
      watchlist: [{ symbol: 'MSFT', name: 'مایکروسافت', buy_price: 200 }],
      settings: { near_sale_threshold_pct: 25, price_basis: 'close' },
      ruleToggles: { [RULES[0].id]: false },
    });
    const file = backupFile(payload);

    actions.toggleBackupReplace(true);
    setModal(h, null);
    await actions.confirmBackupImport();
    expect((await h.repo.getWatchlist()).map((row) => row.symbol)).toEqual(['FOLD']);

    actions.openBackupImport();
    await actions.loadBackupFile(file);
    actions.toggleBackupReplace(true);
    expect(h.state.ui.modal.draft.replaceWatchlist).toBe(true);
    expect(h.state.ui.modal.draft.summary).toMatchObject({ remove: 1, keepExisting: 0 });

    actions.toggleBackupReplace(false);
    expect(h.state.ui.modal.draft.summary).toMatchObject({ remove: 0, keepExisting: 1 });
    actions.toggleBackupReplace(true);

    await actions.confirmBackupImport();
    expect((await h.repo.getWatchlist()).map((row) => row.symbol)).toEqual(['MSFT']);
    expect(h.state.watchlist.map((row) => row.symbol)).toEqual(['MSFT']);
    expect(h.state.settings).toMatchObject({ near_sale_threshold_pct: 25, price_basis: 'close' });
    expect(h.state.toggles[RULES[0].id]).toBe(false);
    expect(h.state.ui.modal).toBeNull();
    expect(h.state.ui.sheet).toBeNull();
    expect(h.state.radarDirty).toBe(false);
    expect(h.state.radarState).toEqual({ filters: null, sort: null, visibleCount: 40 });
    expect(toastHtml(h)).toContain('بازیابی انجام شد');
    expect(existing).toBeTruthy();

    actions.openBackupImport();
    await actions.loadBackupFile(file);
    vi.spyOn(h.repo, 'applyBackup').mockRejectedValueOnce(new Error('quota exceeded'));
    await actions.confirmBackupImport();
    expect(h.state.ui.modal).toMatchObject({ type: 'backupImport', draft: expect.any(Object) });
    expect(h.state.ui.modal.error).toContain('بازیابی ناموفق');
    expect((await h.repo.getWatchlist()).map((row) => row.symbol)).toEqual(['MSFT']);
  });
});

describe('handleAction routing', () => {
  it('routes modal, radar, search, alert, and rule actions', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    const stock = makeStock({ symbol: 'FOLD', insCode: '1001', name: 'فولاد' });
    seedStocks(h, [stock, makeStock({ symbol: 'MSFT', insCode: '2002', name: 'مایکروسافت' })]);
    const saved = await h.repo.saveWatchlistItem({
      symbol: 'FOLD',
      ins_code: '1001',
      name: 'فولاد',
      buy_price: null,
      sale_price: null,
      note: '',
      pe_cond_dir: null,
      pe_cond_pct: null,
    });
    h.store.setState({ watchlist: await h.repo.getWatchlist(), radarBase: [stock] });
    const symbolInput = h.env.register('stock-symbol', { tagName: 'input' });
    h.env.register('symbol-hint', { tagName: 'p' });
    h.env.register('symbol-suggestions', { tagName: 'div' });

    actions.handleAction(actionEl(h, { action: 'open-radar-filter' }));
    expect(h.state.ui.sheet).toBe('radarFilter');
    actions.handleAction(actionEl(h, { action: 'close-sheet' }));
    expect(h.state.ui.sheet).toBeNull();

    actions.handleAction(actionEl(h, { action: 'add-stock' }));
    expect(h.state.ui.modal).toMatchObject({ type: 'stockForm', mode: 'add' });
    actions.handleAction(actionEl(h, { action: 'close-modal' }));
    expect(h.state.ui.modal).toBeNull();

    actions.handleAction(actionEl(h, { action: 'edit-stock', id: String(saved.id) }));
    expect(h.state.ui.modal).toMatchObject({ type: 'stockForm', mode: 'edit' });
    actions.handleAction(actionEl(h, { action: 'add-from-radar', symbol: 'MSFT' }));
    expect(h.state.ui.modal).toMatchObject({
      type: 'stockForm',
      mode: 'add',
      draft: expect.objectContaining({ symbol: 'MSFT' }),
    });

    actions.handleAction(actionEl(h, { action: 'pick-symbol', symbol: 'FOLD', name: 'فولاد' }));
    expect(symbolInput.value).toBe('FOLD');
    actions.handleAction(actionEl(h, { action: 'pick-radar-search', insCode: '1001' }));
    expect(h.state.radarSearch.selectedInsCode).toBe('1001');
    actions.handleAction(actionEl(h, { action: 'clear-radar-search' }));
    expect(h.state.radarSearch.selectedInsCode).toBeNull();

    actions.handleAction(actionEl(h, { action: 'delete-stock', id: String(saved.id) }));
    expect(h.state.ui.modal).toMatchObject({ type: 'confirmDelete' });
    actions.handleAction(actionEl(h, { action: 'confirm-delete', id: String(saved.id) }));
    await flushPromises();
    expect(h.state.watchlist).toHaveLength(0);

    actions.handleAction(
      actionEl(
        h,
        { action: 'toggle-alert-group', groupKey: 'G1' },
        { attributes: { 'aria-expanded': 'false' } },
      ),
    );
    expect(h.state.ui.alertGroupOverrides.get('G1')).toBe(true);
    actions.handleAction(
      actionEl(
        h,
        { action: 'toggle-alert-group', groupKey: 'G1' },
        { attributes: { 'aria-expanded': 'true' } },
      ),
    );
    expect(h.state.ui.alertGroupOverrides.get('G1')).toBe(false);
    actions.handleAction(actionEl(h, { action: 'toggle-alert-group' }));

    h.store.setState({
      report: {
        alerts: [
          { severity: 'alert', insCode: '1' },
          { severity: 'info', insCode: '2' },
          { severity: 'alert', important: true, insCode: '3' },
          { severity: 'warning', symbol: 'FOLD' },
        ],
      },
    });
    actions.handleAction(actionEl(h, { action: 'alert-groups-all', mode: 'open' }));
    expect(h.state.ui.alertGroupOverrides.get('1')).toBe(true);
    expect(h.state.ui.alertGroupOverrides.get('FOLD')).toBe(true);
    expect(h.state.ui.alertGroupOverrides.has('2')).toBe(false);
    expect(h.state.ui.alertGroupOverrides.has('3')).toBe(false);
    actions.handleAction(actionEl(h, { action: 'alert-groups-all', mode: 'close' }));
    expect(h.state.ui.alertGroupOverrides.get('1')).toBe(false);

    h.store.setState({ radarState: { filters: null, sort: null, visibleCount: 40 } });
    actions.handleAction(actionEl(h, { action: 'load-more-radar' }));
    expect(h.state.radarState.visibleCount).toBe(90);
    h.store.setState({ radarState: { filters: null, sort: null, visibleCount: null } });
    actions.handleAction(actionEl(h, { action: 'load-more-radar' }));
    expect(h.state.radarState.visibleCount).toBe(90);

    actions.handleAction(actionEl(h, { action: 'reset-radar-filters' }));
    expect(h.state.radarState.filters).toBeNull();

    const ruleId = RULES[0].id;
    const initialRule = h.state.toggles[ruleId] !== false;
    actions.handleAction(actionEl(h, { action: 'toggle-rule', ruleId }));
    await flushPromises();
    expect(h.state.toggles[ruleId]).toBe(!initialRule);

    actions.handleAction(actionEl(h, { action: 'unknown-action' }));
    actions.handleAction(actionEl(h, {}));
    expect(h.state.view).toBe('conditions');
  });

  it('routes refresh, queue, reload, diagnostics, and backup actions', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    h.state.marketLoading = true;
    actions.handleAction(actionEl(h, { action: 'refresh-market' }));
    expect(toastHtml(h)).toContain('به‌روزرسانی بازار در حال انجام است');
    clearToast(h);
    h.state.marketLoading = false;
    h.state.jobs.market = Promise.resolve();
    actions.handleAction(actionEl(h, { action: 'refresh-market' }));
    await flushPromises();
    expect(toastHtml(h)).toContain('به‌روزرسانی بازار در حال انجام است');

    clearToast(h);
    h.store.setState({ queueBackfill: { running: true } });
    actions.handleAction(actionEl(h, { action: 'start-queue-backfill', insCode: '1001' }));
    await flushPromises();
    expect(toastHtml(h)).toContain('ساخت تاریخچهٔ صف در حال انجام است');
    h.store.setState({ queueBackfill: null });
    actions.handleAction(actionEl(h, { action: 'cancel-queue-backfill' }));
    await flushPromises();

    actions.handleAction(actionEl(h, { action: 'reload-app' }));
    expect(h.env.reloadCount).toBe(1);

    actions.handleAction(actionEl(h, { action: 'open-diagnostics' }));
    expect(h.state.ui.modal).toEqual({ type: 'diagnostics' });
    await flushPromises(20);
    expect(h.state.ui.diag.status).toBe('done');

    actions.handleAction(actionEl(h, { action: 'retry-diagnostics' }));
    await flushPromises(20);
    expect(h.state.ui.diag.status).toBe('done');

    setUi(h, {
      diag: {
        status: 'done',
        result: null,
        summary: { generatedAt: '2026-12-23T06:30:00.000Z', rows: [{ label: 'x', value: 'y' }] },
      },
    });
    h.env.setClipboard(() => Promise.resolve());
    actions.handleAction(actionEl(h, { action: 'copy-diagnostics' }));
    await flushPromises();
    expect(toastHtml(h)).toContain('کپی شد');

    actions.handleAction(actionEl(h, { action: 'export-backup' }));
    expect(h.env.createdUrls).toHaveLength(1);

    actions.handleAction(actionEl(h, { action: 'import-backup' }));
    expect(h.state.ui.modal).toEqual({ type: 'backupImport', draft: null, error: null });
    const payload = serializeBackup({ watchlist: [{ symbol: 'FOLD' }], settings: {}, ruleToggles: {} });
    await actions.loadBackupFile(backupFile(payload));
    actions.handleAction(actionEl(h, { action: 'confirm-backup-import' }));
    await flushPromises();
    expect(h.state.ui.modal).toBeNull();
    expect((await h.repo.getWatchlist()).map((row) => row.symbol)).toEqual(['FOLD']);
  });
});

describe('bindEvents', () => {
  it('wires click, submit, change, input, keydown, and window events', async () => {
    const h = await makeHarness();
    const { actions } = h.services;
    seedStocks(h, [makeStock({ symbol: 'FOLD', insCode: '1001', name: 'فولاد' })]);
    h.env.register('pe-fields', { tagName: 'div', classList: ['pe-fields'] });
    h.env.register('filter-sort-dir', { tagName: 'select', value: 'asc' });
    const symbolSuggestions = h.env.register('symbol-suggestions', { tagName: 'div', hidden: true });
    const radarSuggestions = h.env.register('radar-search-suggestions', { tagName: 'div' });
    const radarResult = h.env.register('radar-search-result', { tagName: 'div' });
    h.env.document.getElementById('radar-search-result').innerHTML = '';
    h.store.setState({ radarBase: [h.state.stocks[0]], radarSearch: { query: '', selectedInsCode: null } });

    actions.bindEvents();
    actions.bindEvents();
    expect(h.env.documentListeners.get('click')).toHaveLength(1);
    expect(h.env.documentListeners.get('submit')).toHaveLength(1);
    expect(h.env.documentListeners.get('change')).toHaveLength(1);
    expect(h.env.documentListeners.get('input')).toHaveLength(1);
    expect(h.env.documentListeners.get('keydown')).toHaveLength(1);
    expect(h.env.documentListeners.get('visibilitychange')).toHaveLength(1);
    expect(h.env.windowListeners.get('online')).toHaveLength(1);
    expect(h.env.windowListeners.get('offline')).toHaveLength(1);

    const navButton = h.env.createElement('button', { dataset: { nav: 'manage' } });
    h.env.fireDocument('click', { target: navButton });
    expect(h.state.view).toBe('manage');
    expect(h.env.scrollCalls.length).toBeGreaterThan(0);

    setUi(h, { modal: { type: 'diagnostics' } });
    const closeButton = h.env.createElement('button', { dataset: { action: 'close-modal' } });
    const clickEvent = h.env.fireDocument('click', { target: closeButton });
    expect(clickEvent.defaultPrevented).toBe(true);
    expect(h.state.ui.modal).toBeNull();

    const plain = h.env.createElement('div');
    h.env.fireDocument('click', { target: plain });
    expect(clickEvent.defaultPrevented).toBe(true);

    const stockForm = setupStockFormDom(h, {
      modal: {
        type: 'stockForm',
        mode: 'add',
        draft: { id: null, symbol: '', name: '', ins_code: null, pe_cond_dir: null, pe_cond_pct: null },
      },
      values: {
        'stock-symbol': 'FOLD',
        'stock-buy': '1000',
        'stock-sale': '1200',
        'stock-note': '',
      },
    });
    const submitEvent = h.env.fireDocument('submit', { target: stockForm.form });
    expect(submitEvent.defaultPrevented).toBe(true);
    await flushPromises(20);
    expect((await h.repo.getWatchlist()).map((row) => row.symbol)).toEqual(['FOLD']);

    Object.entries(defaultFilterFields(h)).forEach(([id, options]) => h.env.register(id, options));
    const radarForm = h.env.createElement('form', { dataset: { form: 'radar-filter' } });
    const filterSubmit = h.env.fireDocument('submit', { target: radarForm });
    expect(filterSubmit.defaultPrevented).toBe(true);
    expect(h.state.radarState.filters).toBeTruthy();

    const nonForm = h.env.createElement('div');
    h.env.fireDocument('submit', { target: nonForm });
    const otherForm = h.env.createElement('form', { dataset: { form: 'other' } });
    h.env.fireDocument('submit', { target: otherForm });

    setUi(h, { modal: null, sheet: null });
    const setting = h.env.createElement('input', {
      dataset: { setting: 'refresh_seconds' },
      value: '120',
    });
    h.env.fireDocument('change', { target: setting });
    await flushPromises();
    expect(h.state.settings.refresh_seconds).toBe(120);

    const payload = serializeBackup({ watchlist: [{ symbol: 'FOLD' }] });
    actions.openBackupImport();
    const backupInput = h.env.createElement('input', {
      id: 'backup-file',
      files: [backupFile(payload)],
    });
    h.env.fireDocument('change', { target: backupInput });
    await flushPromises(20);
    expect(h.state.ui.modal.draft.fileName).toBe('backup.json');

    const replaceInput = h.env.createElement('input', { id: 'backup-replace', checked: true });
    h.env.fireDocument('change', { target: replaceInput });
    expect(h.state.ui.modal.draft.replaceWatchlist).toBe(true);

    const peToggle = h.env.createElement('input', {
      dataset: { peToggle: '' },
      checked: false,
    });
    h.env.fireDocument('change', { target: peToggle });
    expect(h.env.document.getElementById('pe-fields').classList.contains('hidden')).toBe(true);

    const sortField = h.env.createElement('select', {
      dataset: { sortField: '' },
      value: 'changePct',
    });
    h.env.fireDocument('change', { target: sortField });
    expect(h.env.document.getElementById('filter-sort-dir').value).toBe('desc');

    const group = h.env.createElement('div');
    group.setAttribute('data-filter-group', '');
    const checkbox = h.env.createElement('input', {
      id: 'f-pe_gap-enabled',
      type: 'checkbox',
      checked: true,
    });
    group.appendChild(checkbox);
    h.env.fireDocument('change', { target: checkbox });
    expect(group.classList.contains('filter-enabled')).toBe(true);

    h.env.fireDocument('change', { target: {} });

    const stockInput = h.env.createElement('input', { id: 'stock-symbol', value: 'F' });
    h.env.fireDocument('input', { target: stockInput });
    expect(symbolSuggestions.hidden).toBe(false);
    expect(symbolSuggestions.innerHTML).toContain('FOLD');

    h.store.setState({ radarSearch: { query: 'x', selectedInsCode: '1001' } });
    const radarInput = h.env.createElement('input', { id: 'radar-search', value: '' });
    h.env.fireDocument('input', { target: radarInput });
    expect(h.state.radarSearch).toEqual({ query: '', selectedInsCode: '1001' });

    const radarTyping = h.env.createElement('input', { id: 'radar-search', value: 'F' });
    h.env.fireDocument('input', { target: radarTyping });
    expect(h.state.radarSearch.query).toBe('F');
    expect(h.state.radarSearch.selectedInsCode).toBeNull();
    expect(radarSuggestions.innerHTML).toContain('pick-radar-search');
    expect(radarResult.innerHTML).toBe('');

    const form = h.env.register('stock-form', { tagName: 'form', id: 'stock-form' });
    const invalidInput = h.env.register('stock-note', { tagName: 'textarea' });
    invalidInput.setAttribute('aria-invalid', 'true');
    form.appendChild(invalidInput);
    h.env.fireDocument('input', { target: invalidInput });
    expect(invalidInput.hasAttribute('aria-invalid')).toBe(false);

    h.env.fireDocument('input', { target: {} });

    setUi(h, { modal: { type: 'diagnostics' } });
    h.env.fireDocument('keydown', { key: 'Escape' });
    expect(h.state.ui.modal).toBeNull();
    h.env.fireDocument('keydown', { key: 'Enter' });
    h.env.fireDocument('keydown', { key: 'Escape' });

    h.store.setState({
      offline: true,
      liveOpen: false,
      jobs: { ...h.state.jobs, market: Promise.resolve() },
    });
    h.env.fireWindow('online');
    await flushPromises();
    expect(h.state.offline).toBe(false);
    expect(h.state.lastStatusCheckAt).toBe(0);
    expect(toastHtml(h)).toContain('اتصال اینترنت برقرار شد');

    h.store.setState({ offline: false, liveOpen: true });
    h.env.fireWindow('offline');
    expect(h.state.offline).toBe(true);
    expect(h.state.liveOpen).toBe(false);

    h.store.setState({ now: new Date('2020-01-01T00:00:00.000Z'), lastStatusCheckAt: 123 });
    h.env.document.visibilityState = 'visible';
    h.env.fireDocument('visibilitychange');
    await flushPromises();
    expect(h.state.lastStatusCheckAt).toBe(0);
    expect(h.state.now.getUTCFullYear()).toBe(2026);

    h.env.document.visibilityState = 'hidden';
    h.store.setState({ lastStatusCheckAt: 456 });
    h.env.fireDocument('visibilitychange');
    expect(h.state.lastStatusCheckAt).toBe(456);
  });
});
