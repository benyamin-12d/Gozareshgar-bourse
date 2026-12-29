import { API_CONFIG } from '../config.js';
import { RADAR_FILTERS, RADAR_SORT_OPTIONS, createRadarDraft } from '../conditions/registry.js';
import { formatNumber } from '../utils/format.js';
import { esc, icon } from '../utils/html.js';
import { getSectorOptions } from './dataHelpers.js';

function inputNumberValue(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '';
  return formatNumber(Number(value), { max: 2 });
}

function storageLabel(mode) {
  if (mode === 'opfs') return 'OPFS (فایل خصوصی مرورگر)';
  if (mode === 'indexeddb') return 'IndexedDB';
  return 'نامشخص';
}

function renderStockFormModal(modal) {
  const draft = modal.draft;
  const peEnabled = draft.pe_enabled ?? Boolean(draft.pe_cond_dir);
  const peDir = draft.pe_cond_dir || 'cheaper';
  const pePct = draft.pe_cond_pct ?? 20;
  const isEdit = modal.mode === 'edit';
  return `<div class="overlay">
    <button type="button" class="overlay-backdrop" data-action="close-modal" aria-label="بستن پنجره"></button>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="stock-modal-title">
      <div class="modal-head">
        <div>
          <h2 id="stock-modal-title">${isEdit ? 'ویرایش سهم' : 'افزودن سهم به واچ‌لیست'}</h2>
          <p>${isEdit ? 'تارگت‌ها، توضیحات و شرط P/E این سهم را ویرایش کنید.' : 'نماد را انتخاب کنید و در صورت نیاز تارگت خرید، تارگت فروش و شرط P/E را وارد کنید.'}</p>
        </div>
        <button type="button" class="icon-btn" data-action="close-modal" aria-label="بستن">${icon('close', 20)}</button>
      </div>
      <form id="stock-form" data-form="stock" novalidate>
        <div class="modal-body">
          <div id="modal-error" class="form-error" role="alert" hidden></div>
          <div class="form-field">
            <label for="stock-symbol">نماد <span class="req">*</span></label>
            <div class="search-input-wrap">
              <input type="text" id="stock-symbol" value="${esc(draft.symbol || '')}" placeholder="مثلاً فولاد" autocomplete="off" autocapitalize="off" spellcheck="false" aria-autocomplete="list" aria-controls="symbol-suggestions" aria-describedby="symbol-hint modal-error" aria-required="true" data-autofocus />
              <span class="search-input-icon">${icon('search', 18)}</span>
            </div>
            <div id="symbol-suggestions" class="suggestions" role="listbox" hidden></div>
            <p class="field-hint" id="symbol-hint">${draft.name ? `نماد انتخاب‌شده: ${esc(draft.name)}` : 'نماد را جست‌وجو کنید یا از پیشنهادهای اسنپ‌شات بازار انتخاب کنید.'}</p>
          </div>
          <div class="form-grid-2">
            <div class="form-field">
              <label for="stock-buy">قیمت هدف خرید <span class="label-soft">(تارگت خرید)</span></label>
              <div class="input-with-unit">
                <input type="text" id="stock-buy" class="text-input num-input" value="${esc(inputNumberValue(draft.buy_price))}" inputmode="decimal" autocomplete="off" placeholder="اختیاری" aria-describedby="modal-error" />
                <span class="input-unit">ریال</span>
              </div>
            </div>
            <div class="form-field">
              <label for="stock-sale">قیمت هدف فروش <span class="label-soft">(تارگت فروش)</span></label>
              <div class="input-with-unit">
                <input type="text" id="stock-sale" class="text-input num-input" value="${esc(inputNumberValue(draft.sale_price))}" inputmode="decimal" autocomplete="off" placeholder="اختیاری" aria-describedby="modal-error" />
                <span class="input-unit">ریال</span>
              </div>
            </div>
          </div>
          <div class="form-field">
            <label for="stock-note">توضیحات</label>
            <textarea id="stock-note" rows="2" maxlength="500" placeholder="یادداشت اختیاری دربارهٔ این سهم…">${esc(draft.note || '')}</textarea>
          </div>
          <div class="pe-box">
            <label class="check-row" for="pe-enabled">
              <input type="checkbox" id="pe-enabled" ${peEnabled ? 'checked' : ''} data-pe-toggle />
              <span class="check-box" aria-hidden="true">${icon('check', 14)}</span>
              <span class="check-text"><strong>شرط P/E اختصاصی این سهم</strong><small>نزدیک شدن/رسیدن/عبور P/E سهم نسبت به P/E صنعت را با آستانهٔ زیر می‌سنجد؛ فقط در گزارش روزانهٔ همین سهم و نه در رادار بازار.</small></span>
            </label>
            <div id="pe-fields" class="pe-fields ${peEnabled ? '' : 'hidden'}">
              <div class="form-field">
                <label for="pe-dir">جهت شرط</label>
                <select id="pe-dir" class="select-input">
                  <option value="cheaper" ${peDir === 'cheaper' ? 'selected' : ''}>ارزان‌تر از صنعت</option>
                  <option value="expensive" ${peDir === 'expensive' ? 'selected' : ''}>گران‌تر از صنعت</option>
                </select>
              </div>
              <div class="form-field">
                <label for="pe-pct">آستانهٔ نزدیکی به P/E صنعت</label>
                <div class="input-with-unit">
                  <input type="text" id="pe-pct" class="text-input num-input" value="${esc(inputNumberValue(pePct))}" inputmode="decimal" autocomplete="off" placeholder="مثلاً ۱۰" aria-describedby="modal-error" />
                  <span class="input-unit">٪</span>
                </div>
                <small class="form-hint">مثال: P/E صنعت ۲۰ و آستانهٔ ۱۰٪ در جهت ارزان‌تر ⇒ P/E بین ۱۸ تا ۲۰ (نزدیک/رسیدن) و ۲۰ تا ۲۲ (عبور نزدیک) هشدار می‌دهد؛ P/E زیر ۱۸ هشدار نزدیکی ندارد.</small>
              </div>
            </div>
          </div>
          <p class="modal-note">${icon('info', 15)} قیمت هدف خرید در این برنامه همان تارگت خرید است، نه میانگین قیمت تمام‌شده. همهٔ قیمت‌ها به ریال هستند.</p>
        </div>
        <div class="modal-actions">
          <button type="submit" class="btn btn-primary">${icon('check', 17)} ذخیرهٔ سهم</button>
          <button type="button" class="btn btn-ghost" data-action="close-modal">انصراف</button>
        </div>
      </form>
    </div>
  </div>`;
}

function renderDeleteModal(modal) {
  const row = modal.row;
  return `<div class="overlay">
    <button type="button" class="overlay-backdrop" data-action="close-modal" aria-label="بستن پنجره"></button>
    <div class="modal modal-small" role="alertdialog" aria-modal="true" aria-labelledby="delete-modal-title">
      <div class="modal-head">
        <div class="confirm-title">
          <span class="confirm-icon">${icon('trash', 22)}</span>
          <h2 id="delete-modal-title">حذف سهم از واچ‌لیست؟</h2>
        </div>
        <button type="button" class="icon-btn" data-action="close-modal" aria-label="بستن">${icon('close', 20)}</button>
      </div>
      <div class="modal-body">
        <p class="confirm-text">نماد <strong>${esc(row.symbol)}</strong> از واچ‌لیست محلی حذف می‌شود. تاریخچهٔ صف و کش‌های محاسباتی این نماد در پایگاه داده باقی می‌ماند و در صورت افزودن مجدد قابل استفاده است.</p>
      </div>
      <div class="modal-actions">
          <button type="button" class="btn btn-danger" data-action="confirm-delete" data-id="${row.id}">${icon('trash', 17)} حذف سهم</button>
          <button type="button" class="btn btn-ghost" data-action="close-modal" data-autofocus>انصراف</button>
      </div>
    </div>
  </div>`;
}

function renderDiagnosticsModal(state) {
  const diag = state.ui.diag || { status: 'loading', result: null };
  let resultHtml = '';
  if (diag.status === 'loading') {
    resultHtml = `<div class="diag-loading" role="status">${icon('refresh', 20, 'spin')} <span>در حال تست اتصال مستقیم مرورگر به CDN بورس…</span></div>`;
  } else if (diag.result?.ok) {
    const r = diag.result;
    resultHtml = `<div class="diag-result diag-success">
      <div class="diag-result-head">${icon('checkCircle', 22)} <strong>اتصال مستقیم و CORS برقرار است</strong></div>
      <p>${esc(r.message)}</p>
      <div class="diag-meta">
        <span>کد وضعیت HTTP: <strong>${esc(String(r.status ?? '—'))}</strong></span>
        <span>زمان پاسخ: <strong>${formatNumber(r.latencyMs)} میلی‌ثانیه</strong></span>
      </div>
      ${r.responseText ? `<div class="diag-sample">پاسخ سرور: <span class="ltr num">${esc(r.responseText)}</span></div>` : ''}
    </div>`;
  } else if (diag.result) {
    const r = diag.result;
    resultHtml = `<div class="diag-result diag-failure">
      <div class="diag-result-head">${icon('alert', 22)} <strong>تست اتصال ناموفق بود</strong></div>
      <p>${esc(r.message)}</p>
      ${r.hint ? `<p class="diag-hint">${esc(r.hint)}</p>` : ''}
      <div class="diag-meta">
        <span>مرحله: <strong>${r.stage === 'http' ? 'پاسخ HTTP' : 'درخواست شبکه/CORS'}</strong></span>
        ${r.status ? `<span>کد وضعیت HTTP: <strong>${esc(String(r.status))}</strong></span>` : ''}
        <span>زمان پاسخ: <strong>${formatNumber(r.latencyMs)} میلی‌ثانیه</strong></span>
      </div>
    </div>`;
  }
  return `<div class="overlay">
    <button type="button" class="overlay-backdrop" data-action="close-modal" aria-label="بستن پنجره"></button>
    <div class="modal modal-diagnostics" role="dialog" aria-modal="true" aria-labelledby="diag-modal-title">
      <div class="modal-head">
        <div>
          <h2 id="diag-modal-title">تشخیص اتصال</h2>
          <p>تست مستقیم دریافت زمان از CDN بورس برای بررسی دسترسی و CORS</p>
        </div>
        <button type="button" class="icon-btn" data-action="close-modal" aria-label="بستن">${icon('close', 20)}</button>
      </div>
      <div class="modal-body">
        ${resultHtml}
        <div class="diag-info-grid">
          <div class="diag-api-url"><span>نشانی پایهٔ API</span><strong class="ltr num">${esc(API_CONFIG.BASE_URL)}</strong></div>
          <div><span>وضعیت شبکه</span><strong>${state.offline ? 'آفلاین' : 'آنلاین'}</strong></div>
          <div><span>ذخیره‌سازی محلی</span><strong>${esc(storageLabel(state.storage))}</strong></div>
          <div><span>وضعیت نصب PWA</span><strong>${state.standalone ? 'حالت مستقل (نصب‌شده)' : 'مرورگر'}</strong></div>
        </div>
        ${
          diag.summary
            ? `<section class="diag-summary" aria-label="خلاصهٔ تشخیص">
                <div class="diag-summary-head">
                  <h3>${icon('info', 16)} خلاصهٔ وضعیت برنامه</h3>
                  <button type="button" class="btn btn-ghost diag-copy-btn" data-action="copy-diagnostics">${icon('copy', 15)} کپی متن تشخیص</button>
                </div>
                <div class="diag-info-grid">
                  ${(diag.summary.rows || [])
                    .map(
                      (row) => `<div><span>${esc(row.label)}</span><strong>${esc(row.value)}</strong></div>`,
                    )
                    .join('')}
                </div>
              </section>`
            : ''
        }
        <div class="diag-guide">
          <h3>${icon('info', 16)} اگر تست ناموفق بود</h3>
          <ul>
            <li>اتصال اینترنت، تحریم یا VPN را بررسی کنید؛ CDN بورس به برخی IPهای خارجی خطای ۴۰۳ یا قطعی می‌دهد.</li>
            <li>اگر پیام خطای شبکه/CORS دیدید، مرورگر اجازهٔ خواندن پاسخ را نداده است. همهٔ نشانی‌ها در فایل <span class="ltr">src/api.js</span> متمرکز است؛ با تغییر نشانی پایه به یک واسط سازگار با CORS و build دوباره، برنامه بدون تغییر سایر بخش‌ها کار می‌کند.</li>
            <li>این برنامه از هیچ CORS proxy عمومی و ناشناس استفاده نمی‌کند.</li>
          </ul>
        </div>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" data-action="retry-diagnostics" ${diag.status === 'loading' ? 'disabled' : ''} ${diag.status === 'loading' ? '' : 'data-autofocus'}>${icon('refresh', 17)} تست مجدد</button>
        <button type="button" class="btn btn-ghost" data-action="close-modal">بستن</button>
      </div>
    </div>
  </div>`;
}

function renderBackupImportModal(modal) {
  const draft = modal.draft || null;
  const error = modal.error || '';
  const summary = draft?.summary;
  return `<div class="overlay">
    <button type="button" class="overlay-backdrop" data-action="close-modal" aria-label="بستن پنجره"></button>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="backup-modal-title">
      <div class="modal-head">
        <div>
          <h2 id="backup-modal-title">بازیابی از فایل پشتیبان</h2>
          <p>فایل پشتیبانی که با «پشتیبان‌گیری» ساخته شده را انتخاب کنید. پیش از اعمال، خلاصهٔ تغییرات نمایش داده می‌شود.</p>
        </div>
        <button type="button" class="icon-btn" data-action="close-modal" aria-label="بستن">${icon('close', 20)}</button>
      </div>
      <div class="modal-body">
        <div id="backup-error" class="form-error" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</div>
        <div class="form-field">
          <label for="backup-file">فایل پشتیبان (JSON)</label>
          <input type="file" id="backup-file" accept="application/json,.json" aria-describedby="backup-error" data-autofocus />
          <p class="field-hint">خروجی سیستمی برنامه؛ محتوای فایل پیش از اعمال به‌طور کامل اعتبارسنجی می‌شود.</p>
        </div>
        ${
          draft && summary
            ? `<div class="backup-preview" id="backup-preview">
                <p class="backup-file-name">${icon('info', 15)} فایل: <strong class="ltr">${esc(draft.fileName)}</strong></p>
                <ul class="backup-summary-list">
                  <li>واچ‌لیست: ${formatNumber(summary.add)} افزوده، ${formatNumber(summary.update)} به‌روزرسانی${
                    draft.replaceWatchlist
                      ? `، ${formatNumber(summary.remove)} حذف`
                      : `، ${formatNumber(summary.keepExisting)} سهم فعلی حفظ می‌شود`
                  }</li>
                  <li>تنظیمات: ${formatNumber(summary.settingsCount)} مورد</li>
                  <li>قواعد: ${formatNumber(summary.rulesCount)} مورد</li>
                </ul>
                <label class="check-row" for="backup-replace">
                  <input type="checkbox" id="backup-replace" ${draft.replaceWatchlist ? 'checked' : ''} />
                  <span class="check-box" aria-hidden="true">${icon('check', 14)}</span>
                  <span class="check-text"><strong>جایگزینی کامل واچ‌لیست</strong><small>در حالت پیش‌فرض، سهم‌های فایل اضافه یا به‌روزرسانی می‌شوند و سهم‌های فعلی دیگر حفظ می‌شوند. با این گزینه، واچ‌لیست فعلی کاملاً با فایل جایگزین می‌شود.</small></span>
                </label>
                <button type="button" class="btn btn-primary" data-action="confirm-backup-import">${icon('check', 17)} اعمال بازیابی</button>
              </div>`
            : ''
        }
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-action="close-modal">بستن</button>
      </div>
    </div>
  </div>`;
}

export function renderModalOverlay(state) {
  const modal = state.ui.modal;
  if (!modal) return '';
  if (modal.type === 'stockForm') return renderStockFormModal(modal);
  if (modal.type === 'confirmDelete') return renderDeleteModal(modal);
  if (modal.type === 'diagnostics') return renderDiagnosticsModal(state);
  if (modal.type === 'backupImport') return renderBackupImportModal(modal);
  return '';
}

function filterFieldLabel(field, state) {
  return typeof field.label_fa === 'function' ? field.label_fa(state) : field.label_fa;
}

function renderFilterFieldInput(filter, field, value, state) {
  const id = `f-${filter.id}-${field.name}`;
  const label = filterFieldLabel(field, state);
  const current = value?.[field.name];

  if (field.type === 'select') {
    return `<div class="form-field">
      <label for="${esc(id)}">${esc(label)}</label>
      <select id="${esc(id)}" class="select-input" aria-describedby="filter-error">
        ${(field.options || [])
          .map(
            (option) =>
              `<option value="${esc(option.value)}" ${option.value === current ? 'selected' : ''}>${esc(option.label_fa)}</option>`,
          )
          .join('')}
      </select>
    </div>`;
  }

  if (field.type === 'sector') {
    const options = getSectorOptions(state);
    const selected = String(current ?? '');
    if (selected && !options.some((option) => option.code === selected)) {
      options.push({ code: selected, label: `صنعت ${selected}` });
    }
    return `<div class="form-field">
      <label for="${esc(id)}">${esc(label)}</label>
      <select id="${esc(id)}" class="select-input" aria-describedby="filter-error">
        <option value="">${esc(field.placeholder || 'انتخاب کنید…')}</option>
        ${options
          .map(
            (option) =>
              `<option value="${esc(option.code)}" ${option.code === selected ? 'selected' : ''}>${esc(option.label)}</option>`,
          )
          .join('')}
      </select>
    </div>`;
  }

  return `<div class="form-field">
    <label for="${esc(id)}">${esc(label)}</label>
    <div class="input-with-unit">
      <input id="${esc(id)}" class="text-input num-input" type="text" inputmode="decimal" autocomplete="off" value="${esc(inputNumberValue(current))}" placeholder="${esc(field.placeholder || '')}" aria-describedby="filter-error" />
      ${field.unit ? `<span class="input-unit">${esc(field.unit)}</span>` : ''}
    </div>
  </div>`;
}

function renderFilterFields(filter, value, state) {
  const enabled = !!value?.enabled;
  const base = `f-${filter.id}`;
  const fields = Array.isArray(filter.fields) ? filter.fields : [];
  const fieldsHtml = fields.length
    ? `<div class="filter-fields"><div class="${fields.length > 1 ? 'form-grid-2' : ''}">${fields
        .map((field) => renderFilterFieldInput(filter, field, value, state))
        .join('')}</div></div>`
    : '';

  return `<div class="filter-group ${enabled ? 'filter-enabled' : ''}" data-filter-group="${esc(filter.id)}">
    <span class="filter-state-tag" aria-hidden="true">فعال</span>
    <label class="filter-toggle" for="${base}-enabled">
      <input type="checkbox" id="${base}-enabled" ${enabled ? 'checked' : ''} />
      <span class="check-box" aria-hidden="true">${icon('check', 14)}</span>
      <span class="check-text"><strong>${esc(filter.label_fa)}</strong><small>${esc(filter.description_fa)}</small></span>
    </label>
    ${fieldsHtml}
  </div>`;
}

function renderFilterSheet(state) {
  const draft = state.radarDraft || createRadarDraft(state.radarState.filters, state.settings);
  const sort = state.radarState.sort || { field: '', dir: '' };
  const selectedSort = RADAR_SORT_OPTIONS.find((option) => option.id === sort.field) || null;
  const dir = sort.dir || selectedSort?.defaultDir || 'asc';
  return `<div class="overlay">
    <button type="button" class="overlay-backdrop" data-action="close-sheet" aria-label="بستن پنل فیلتر"></button>
    <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="filter-sheet-title">
      <div class="sheet-handle" aria-hidden="true"></div>
      <div class="sheet-head">
        <div>
          <h2 id="filter-sheet-title">فیلتر و مرتب‌سازی رادار</h2>
          <p>تا وقتی دکمهٔ «اعمال» را نزنید، هیچ فیلتر یا مرتب‌سازی تغییر نمی‌کند.</p>
        </div>
        <button type="button" class="icon-btn" data-action="close-sheet" aria-label="بستن" data-autofocus>${icon('close', 20)}</button>
      </div>
      <form id="radar-filter-form" data-form="radar-filter" novalidate>
        <div class="sheet-body">
          <div id="filter-error" class="form-error" role="alert" hidden></div>
          ${RADAR_FILTERS.map((filter) => renderFilterFields(filter, draft[filter.id], state)).join('')}
          <div class="filter-group">
            <div class="filter-group-title">${icon('filter', 17)} مرتب‌سازی</div>
            <div class="form-grid-2">
              <div class="form-field">
                <label for="filter-sort-field">مرتب‌سازی بر اساس</label>
                <select id="filter-sort-field" class="select-input" data-sort-field>
                  <option value="" ${!selectedSort ? 'selected' : ''}>پیش‌فرض (الفبایی نماد)</option>
                  ${RADAR_SORT_OPTIONS.map((option) => `<option value="${esc(option.id)}" ${selectedSort?.id === option.id ? 'selected' : ''}>${esc(option.label_fa)}</option>`).join('')}
                </select>
              </div>
              <div class="form-field">
                <label for="filter-sort-dir">جهت مرتب‌سازی</label>
                <select id="filter-sort-dir" class="select-input">
                  <option value="asc" ${dir === 'asc' ? 'selected' : ''}>صعودی</option>
                  <option value="desc" ${dir === 'desc' ? 'selected' : ''}>نزولی</option>
                </select>
              </div>
            </div>
          </div>
        </div>
        <div class="sheet-actions">
          <button type="submit" class="btn btn-primary" id="apply-filter-btn">${icon('check', 17)} اعمال</button>
          <button type="button" class="btn btn-ghost" data-action="reset-radar-filters">پاک کردن فیلترها</button>
        </div>
      </form>
    </div>
  </div>`;
}

export function renderSheetOverlay(state) {
  if (state.ui.sheet === 'radarFilter') return renderFilterSheet(state);
  return '';
}
