import { formatPrice } from '../utils/format.js';
import { esc, icon } from '../utils/html.js';

function storageLabel(mode) {
  if (mode === 'opfs') return 'OPFS (فایل خصوصی مرورگر)';
  if (mode === 'indexeddb') return 'IndexedDB';
  return 'در حال آماده‌سازی';
}

function isIOSDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function renderManageView(state) {
  const rows = state.watchlist;
  const table = rows.length
    ? `<div class="manage-table-wrap">
        <table class="manage-table">
          <thead>
            <tr>
              <th scope="col">نماد</th>
              <th scope="col">قیمت هدف خرید</th>
              <th scope="col">قیمت هدف فروش</th>
              <th scope="col">توضیحات</th>
              <th scope="col">عملیات</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (row) => `<tr>
              <td class="col-symbol"><strong>${esc(row.symbol)}</strong></td>
              <td class="col-price">${row.buy_price > 0 ? `<span class="num">${formatPrice(row.buy_price)}</span>` : '<span class="muted">—</span>'}</td>
              <td class="col-price">${row.sale_price > 0 ? `<span class="num">${formatPrice(row.sale_price)}</span>` : '<span class="muted">—</span>'}</td>
              <td class="col-note">${row.note ? esc(row.note) : '<span class="muted">—</span>'}</td>
              <td class="col-actions">
                <div class="row-actions">
                  <button type="button" class="icon-btn small" data-action="edit-stock" data-id="${row.id}" aria-label="ویرایش ${esc(row.symbol)}" title="ویرایش">${icon('edit', 17)}</button>
                  <button type="button" class="icon-btn small danger" data-action="delete-stock" data-id="${row.id}" aria-label="حذف ${esc(row.symbol)}" title="حذف">${icon('trash', 17)}</button>
                </div>
              </td>
            </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>`
    : `<section class="empty-state compact">
        <span class="empty-icon">${icon('manage', 32)}</span>
        <h2>هنوز سهمی ثبت نشده است</h2>
        <p>سهم‌های موردنظرتان را با قیمت هدف خرید، قیمت هدف فروش و توضیحات اضافه کنید. ثبت اطلاعات کاملاً محلی است و بدون اینترنت هم کار می‌کند.</p>
        <div class="empty-actions">
          <button type="button" class="btn btn-primary" data-action="add-stock">${icon('plus', 18)} افزودن سهم</button>
        </div>
      </section>`;

  return `<div class="view">
    <div class="page-heading">
      <div>
        <h2>مدیریت سهام</h2>
        <p>قیمت هدف خرید در این برنامه «تارگت خرید» است، نه میانگین قیمت تمام‌شده. همهٔ قیمت‌ها به ریال هستند.</p>
      </div>
      ${rows.length ? `<button type="button" class="btn btn-primary" data-action="add-stock">${icon('plus', 18)} افزودن سهم</button>` : ''}
    </div>
    ${table}
    <section class="backup-panel" aria-label="پشتیبان‌گیری و بازیابی">
      <div class="backup-panel-text">
        <strong>پشتیبان‌گیری و بازیابی</strong>
        <span>واچ‌لیست، تنظیمات و وضعیت قواعد را در یک فایل JSON ذخیره کنید یا از فایل پشتیبان بازیابی کنید. همه‌چیز محلی می‌ماند.</span>
      </div>
      <div class="backup-actions">
        <button type="button" class="btn btn-ghost" data-action="export-backup">${icon('database', 17)} پشتیبان‌گیری</button>
        <button type="button" class="btn btn-ghost" data-action="import-backup">${icon('refresh', 17)} بازیابی از فایل پشتیبان</button>
      </div>
    </section>
    <div class="storage-note">
      ${icon('database', 18)}
      <div>
        <strong>ذخیره‌سازی محلی: ${esc(storageLabel(state.storage))}</strong>
        <span>واچ‌لیست، تنظیمات و هشدارها فقط در SQLite همین دستگاه ذخیره می‌شوند و بین دستگاه‌ها همگام نمی‌شوند. هیچ حسابی لازم نیست.</span>
        ${isIOSDevice() ? '<span class="ios-note">در iPhone و iPad، حالت مرور خصوصی یا پاک‌کردن داده‌های سایت ممکن است حافظهٔ محلی را پاک کند؛ در صورت نیاز از واچ‌لیست خود یادداشت بردارید.</span>' : ''}
      </div>
    </div>
  </div>`;
}
