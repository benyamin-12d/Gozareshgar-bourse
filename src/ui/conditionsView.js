import { RULES, SETTING_PARAMS, SETTING_PARAM_MAP } from '../conditions/registry.js';
import { API_CONFIG } from '../config.js';
import { formatNumber } from '../utils/format.js';
import { esc, icon, severityLabel } from '../utils/html.js';

function settingControl(param, value) {
  if (param.type === 'select') {
    return `<select id="setting-${esc(param.key)}" class="select-input" data-setting="${esc(param.key)}" aria-label="${esc(param.label_fa)}">
      ${param.options
        .map(
          (option) =>
            `<option value="${esc(option.value)}" ${option.value === value ? 'selected' : ''}>${esc(option.label_fa)}</option>`,
        )
        .join('')}
    </select>`;
  }
  const displayValue = Number.isFinite(Number(value)) ? formatNumber(Number(value), { max: 2 }) : '';
  return `<div class="input-with-unit">
    <input id="setting-${esc(param.key)}" type="text" class="text-input num-input" data-setting="${esc(param.key)}" value="${esc(displayValue)}" inputmode="decimal" autocomplete="off" spellcheck="false" aria-label="${esc(param.label_fa)}" />
    ${param.unit ? `<span class="input-unit">${esc(param.unit)}</span>` : ''}
  </div>`;
}

function renderSettingsSection(state) {
  return `<section class="panel" id="conditions-thresholds">
    <div class="panel-head">
      <div>
        <h2>آستانه‌ها</h2>
        <p>آستانه‌ها در SQLite ذخیره می‌شوند و بلافاصله روی گزارش روزانه و رادار بازار اثر می‌گذارند.</p>
      </div>
    </div>
    <div class="settings-list">
      ${SETTING_PARAMS.map(
        (param) => `<div class="setting-row">
        <div class="setting-info">
          <label for="setting-${esc(param.key)}">${esc(param.label_fa)}</label>
          <p>${esc(param.description_fa)}</p>
        </div>
        <div class="setting-control">${settingControl(param, state.settings[param.key])}</div>
      </div>`,
      ).join('')}
    </div>
    <div class="save-hint">${icon('checkCircle', 15)} <span>تغییرات معتبر بلافاصله ذخیره می‌شوند؛ مقدار نامعتبر پذیرفته نمی‌شود.</span></div>
  </section>`;
}

function renderRulesSection(state) {
  return `<section class="panel" id="conditions-rules">
    <div class="panel-head">
      <div>
        <h2>قواعد گزارش</h2>
        <p>هر قاعده را می‌توانید جداگانه فعال یا غیرفعال کنید. هشدارها فقط داخل خود برنامه و روی سهم‌های واچ‌لیست نمایش داده می‌شوند.</p>
      </div>
      <span class="count-pill">${formatNumber(RULES.length)} قاعده</span>
    </div>
    <div class="rules-list">
      ${RULES.map((rule) => {
        const enabled = state.toggles[rule.id] !== false;
        const paramLabels = (rule.params || [])
          .map((key) => SETTING_PARAM_MAP.get(key)?.label_fa)
          .filter(Boolean);
        return `<article class="rule-card ${enabled ? '' : 'rule-disabled'}" data-rule-card="${esc(rule.id)}">
          <div class="rule-main">
            <div class="rule-head">
              <h3>${esc(rule.title_fa)}</h3>
              <span class="sev-chip sev-${esc(rule.severity)}">${severityLabel(rule.severity)}</span>
            </div>
            <p>${esc(rule.description_fa)}</p>
            ${paramLabels.length ? `<div class="rule-params">پارامترها: ${esc(paramLabels.join('، '))}</div>` : '<div class="rule-params">آستانهٔ اختصاصی هر سهم در مدیریت سهام تعیین می‌شود.</div>'}
          </div>
          <button type="button" class="switch ${enabled ? 'on' : ''}" role="switch" aria-checked="${enabled}" aria-label="${esc(rule.title_fa)}" data-action="toggle-rule" data-rule-id="${esc(rule.id)}">
            <span class="switch-thumb" aria-hidden="true"></span>
          </button>
        </article>`;
      }).join('')}
    </div>
  </section>`;
}

export function renderConditionsView(state) {
  return `<div class="view">
    <div class="page-heading">
      <div>
        <h2>شرایط گزارش</h2>
        <p>آستانه‌ها و قواعد هشدار را تنظیم کنید؛ نیازی به کدنویسی یا ویرایش فایل نیست.</p>
      </div>
    </div>
    <nav class="conditions-jump" aria-label="پرش سریع به بخش‌های شرایط گزارش">
      <a href="#conditions-thresholds">${icon('conditions', 16)}<span>آستانه‌ها</span></a>
      <a href="#conditions-rules">${icon('checkCircle', 16)}<span>قواعد گزارش</span></a>
    </nav>
    ${renderSettingsSection(state)}
    ${renderRulesSection(state)}
    <section class="panel diagnostic-card">
      <div class="diagnostic-main">
        <span class="diagnostic-icon">${icon('wifi', 22)}</span>
        <div>
          <h2>تشخیص اتصال</h2>
          <p>بررسی می‌کند آیا مرورگر گوشی می‌تواند مستقیماً به CDN بورس درخواست بدهد و پاسخ را بخواند (تست CORS). نشانی پایه: <span class="num ltr">${esc(API_CONFIG.BASE_URL)}</span></p>
        </div>
      </div>
      <button type="button" class="btn btn-outline" data-action="open-diagnostics">${icon('wifi', 17)} اجرای تست اتصال</button>
    </section>
  </div>`;
}
