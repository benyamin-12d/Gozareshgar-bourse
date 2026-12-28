# AGENTS.md — راهنمای مشارکت‌کننده و عامل‌ها

این فایل تنها مرجع لازم برای اجرای gates، رعایت قواعد معماری و افزودن قابلیت‌های جدید است.

## دستورهای اصلی

```bash
npm ci
npm run lint            # ESLint 9 flat + قواعد معماری و floating promises
npm run format:check    # Prettier
npm run typecheck       # tsc --noEmit (checkJs افزایشی)
npm test                # Vitest: واحد، DB با node:sqlite، سرویس‌ها
npm run test:coverage   # آستانه‌های پوشش اجباری
npm run build           # build تولیدی + dist/sw.js
npm run test:e2e        # E2E قطعی/آفلاین (خودش build تستی + preview + Chrome می‌سازد)
npm run size            # بودجهٔ حجم (JS gzip ≤ 180KB، CSS gzip ≤ 45KB)
npm run check           # lint + format:check + typecheck + test
```

- Node ≥ 24 الزامی است (`node:sqlite`).
- E2E روی CI به Chrome نیاز دارد؛ محلی `CHROME_PATH` یا Chrome سیستمی کافی است.
- build تستی: `VITE_E2E_HOOKS=1 npx vite build && node scripts/generate-sw.mjs` → `window.__bourseTest` فقط در همین حالت یا حالت DEV وجود دارد. build تولیدی عادی نباید این رشته‌ها را داشته باشد (CI grep می‌کند).
- `npm run test:e2e` را می‌توان با `E2E_SKIP_BUILD=1` (استفاده از dist موجود) و `SCENARIO=<name>` (فیلتر سناریو) اجرا کرد.

## قواعد معماری (اعمال‌شده با ESLint)

- **Pure**: `src/domain/**`، `src/utils/**`، `src/conditions/registry.js` و `engine.js` نباید `ui/`، `app/`، `db/`، `api.js` را import کنند و به DOM دسترسی ندارند.
- **UI**: `src/ui/**` نباید `api.js`، `db/`، `app/`، `workers/` را import کند. UI فقط قالب رشته‌ای برمی‌گرداند؛ DOM فقط در `src/app/` و `src/main.js`.
- **شبکه**: فقط `src/api.js` حق فراخوانی `fetch` دارد. worker بک‌فیل از طریق `backfillRpcHost` پیام می‌فرستد و میزبان (queueService) با `api.requestUrl` پاسخ می‌دهد.
- **سرویس‌ها**: `src/app/services/**` نباید `app.js`، `ui/` یا `db/` را مستقیم import کند؛ وابستگی‌ها از `container.js` تزریق می‌شوند.
- **بدون localStorage/sessionStorage** برای دادهٔ برنامه؛ فقط SQLite محلی.
- برای فراخوانی‌های async بدون await از `void` یا `.catch(...)` استفاده کنید؛ قاعدهٔ `local/no-floating-promises` فهرست توابع ناشناخته را می‌گیرد (فهرست در `eslint.config.js`).
- `src/app.js` باید composition root نازک بماند (< ~۴۰۰ خط، عملاً ~۲۰۰)؛ منطق دامنه/jobها در سرویس‌هاست.

## افزودن قاعده/فیلتر/تنظیم جدید

1. **تنظیم**: در `SETTING_PARAMS` در `src/conditions/registry.js` تعریف کنید (key، label_fa، type، default، min/max). `defaultSettings` و `normalizeSettingValue` خودکار مشتق می‌شوند؛ UI شرایط و پشتیبان‌گیری از همان منبع می‌خوانند.
2. **قاعده**: در `RULES` رجیستری定義 کنید: `id`، `title_fa`، `description_fa`، `severity`، `enabledByDefault`، `params`، `evaluate(stock, settings, ctx)` و در صورت نیاز `badge`/`message`. موتور و UI خودکار آن را نمایش می‌دهند. تست در `tests/conditions.test.js`/`registryExtra.test.js` اضافه کنید.
3. **فیلتر رادار**: در `RADAR_FILTERS` تعریف کنید (`validate`، `describe`، `evaluate`، `fields`، `defaults`). `createDefaultRadarFilters` و `createRadarDraft` خودکار از فیلدها استفاده می‌کنند. برای برچسب صنعت از `buildSectorLabelMap`/`sectorLabel` استفاده کنید (در رندر رادار، map یک‌بار ساخته و پاس داده می‌شود).
4. قواعد/فیلترها در `tests/fixtures.test.js` و سناریوهای E2E باید بدون خطا پارس/رندر شوند.

## پایگاه داده و مایگریشن

- مایگریشن‌ها در `src/db/migrations.js` فقط افزودنی باشند؛ هر مایگریشن `version` صعودی و `sql` دارد و در `runMigrations` تراکنشی اجرا می‌شود (`PRAGMA user_version`).
- هیچ‌وقت مایگریشن منتشرشده را ویرایش نکنید؛ مایگریشن جدید اضافه کنید.
- کوئری‌های دامنه در `Repository` باشند و SQLهای مشترک worker/تست‌ها در `src/db/sql.js`.
- هر تغییر Repository/مایگریشن باید تست `node:sqlite` در `tests/db.test.js` یا `tests/backupRepo.test.js` داشته باشد.
- سیاست نگهداری: کش‌های غیرواچ‌لیست قدیمی‌تر از ۳۰ روز و صف قدیمی‌تر از ۲۴۰ تاریخ حذف می‌شوند؛ دادهٔ واچ‌لیست حفظ می‌شود.

## E2E و fixtureها

- fixtureها در `tests/e2e/fixtures/` ثابت و مصنوعی/پاک‌سازی‌شده‌اند؛ هیچ `Date.now()`/`Math.random()` در آن‌ها نباشد. جزئیات در `tests/e2e/fixtures/README.md`.
- سناریوها در `tests/e2e/scenarios/*.mjs` با خروجی `default { name, run(ctx), state? }`. runner همهٔ درخواست‌های TSETMC را با `tests/e2e/fixtureServer.js` پاسخ می‌دهد و درخواست‌های ناشناخته را abort می‌کند. ساعت مرورگر روی `2026-12-23T06:30Z` (یا `now` سناریو) ثابت می‌شود.
- برای سناریوی جدید از `_helpers.mjs` یا helperهای `ctx` استفاده کنید و هیچ درخواست واقعی شبکه نفرستید.
- سناریوهای موجود: open-market, closed-session, closing-fallback, stale-session, halted-catalog, queue-backfill, rate-limit-recovery, offline, multi-tab, backup-restore, keyboard, accessibility.
- `tests/e2e/scenarios/accessibility.mjs` با `axe-core` صفر تخلف serious/critical و حداقل هدف لمسی ۴۴px را بررسی می‌کند؛ تغییرات UI را با آن بسنجید.

## تزریق وابستگی و تست سرویس‌ها

- `createAppServices({ store, api, createWorker, isOnline })` در `src/app/container.js` همهٔ سرویس‌ها را می‌سازد؛ تست‌ها از `tests/helpers/appHarness.js` با `NodeSqliteAdapter` + `createApiClient` fixture + DOM stub استفاده می‌کنند.
- `jobRunner` و `renderScheduler` و `tabCoordinator` و `swUpdate` و `focusManager` کاملاً injectable هستند؛ منطق زمان‌بندی/قفل را با fake clock/channel تست کنید.
- برای تست‌های سرویس، `state.ready=false` باعث می‌شود refreshMarket jobهای پس‌زمینه را شروع نکند (مگر در تست‌های job که ready=true و kick مستقیم صدا زده می‌شود).

## سیاست مالکیت فایل برای کار موازی/subagent

- یک مالک برای هر فایل؛ subagentها نباید خارج از مسیر تعیین‌شده ویرایش کنند.
- فایل‌های مشترک (`package.json`، `vite.config.js`، `scripts/e2e.mjs`، `README.md`، `eslint.config.js`) یک مالک در هر موج دارند.
- ویرایش‌های ترتیبی داخل `src/app.js` یا `src/app/actions.js` را به مالک اصلی بسپارید؛ ماژول‌ها و تست‌های جدید برای کار موازی مناسب‌اند.
- fixtureها و typedefهای `src/types.js` قرارداد خواندنی مشترک‌اند؛ تغییر آن‌ها هماهنگی می‌خواهد.
- هر تغییر باید با `npm run check` و در صورت لمس رفتار زمان اجرا با `npm run test:e2e` سبز باشد.
- خطا/ابهام در قراردادها را گزارش کنید؛ قرارداد مشترک را یک‌طرفه نشکنید.

## سبک commit

- پیام‌های کوتاه و نوع‌دار: `fix: ...`، `feat: ...`، `test: ...`، `refactor: ...`، `docs: ...`، `chore: ...`.
- commitهای کوچک و قابل بازبینی؛ هیچ فایل build/secrets (`dist/`, `node_modules/`, `test-results/`) کامیت نشود.
- پیش از commit: `git status`/`git diff` را ببینید و سپس `npm run check` (و در صورت نیاز E2E) را اجرا کنید.

## آزمون‌های hook و خطا

- برای E2E/توسعه: `window.__bourseTest.state` خواندنی است؛ در تولید وجود ندارد.
- خطاهای سراسری در `src/app/errorReporting.js` ثبت می‌شوند (`state.lastInternalError`) و به‌صورت toast غیرمسدودکننده نمایش داده می‌شوند؛ بخش تشخیص آن‌ها را نشان می‌دهد.
- SW را با `swUpdate.js` مدیریت کنید: نصب اولیه auto-activate است؛ به‌روزرسانی نیازمند تأیید کاربر (بنر) و `SKIP_WAITING` است. `skipWaiting` اجباری در install اضافه نکنید.
