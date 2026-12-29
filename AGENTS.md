# AGENTS.md — راهنمای عامل‌ها و مشارکت‌کنندگان

این فایل قرارداد سریع و قواعد سخت کار روی پروژه است. جزئیات معماری، دلیل تصمیم‌ها و رویه‌های کامل در مستندات است:

- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — معماری، داده، SW، چند تب، استقرار
- [`docs/DECISIONS.md`](./docs/DECISIONS.md) — تصمیم‌ها و دلیل آن‌ها
- [`docs/DEVELOPMENT.md`](./docs/DEVELOPMENT.md) — دستورها، آزمون‌ها، E2E و رویه‌های افزودن قابلیت
- [`docs/README.md`](./docs/README.md) — فهرست مستندات

## قواعد سخت

- **محدودهٔ محصول:** PWA استاتیک، فارسی، آفلاین و کاملاً محلی. بدون بک‌اند، حساب کاربری، همگام‌سازی، Push، Telegram، Excel، CORS proxy عمومی یا ویرایشگر JSON کاربری. پشتیبان‌گیری فقط خروجی سیستمی JSON است.
- **ذخیره‌سازی:** فقط SQLite محلی (`wa-sqlite` در worker؛ OPFS با fallback به IndexedDB). استفاده از `localStorage`/`sessionStorage` برای دادهٔ برنامه ممنوع است.
- **فریم‌ورک و وابستگی:** مهاجرت به React/Vue/Svelte یا Tailwind در محدودهٔ فعلی نیست. تنها وابستگی runtime `wa-sqlite` است؛ وابستگی جدید نیازمند تأیید صریح است.
- **Pure:** `src/domain/**`، `src/utils/**`، `src/conditions/**` نباید `ui/`، `app/`، `db/` یا `api.js` را import کنند و به هیچ global مرورگر/پلتفرم (`window`، `document`، `navigator`، `fetch`، `setTimeout`، `URL`، `localStorage` و ...) دسترسی ندارند.
- **UI:** `src/ui/**` نباید `api.js`، `db/`، `app/` یا `workers/` را import کند و به globalهای مرورگر/پلتفرم دسترسی ندارد. UI فقط قالب رشته‌ای برمی‌گرداند؛ DOM فقط در `src/app/` و `src/main.js` است. اطلاعات پلتفرم (مثل `isIOS`) در `src/app/platform.js` یا `initialState` محاسبه و روی state پاس داده می‌شود.
- **شبکه:** فقط `src/api.js` حق فراخوانی `fetch` (و استفاده از `navigator`) دارد. worker بک‌فیل از طریق `backfillRpcHost` پیام می‌فرستد و میزبان (`queueService`) با `api.requestUrl` پاسخ می‌دهد. سازندهٔ URL بک‌فیل (`queueBackfillUrls`) از `container.js` تزریق می‌شود.
- **سرویس‌ها:** `src/app/services/**` نباید `app.js`، `ui/` یا `db/` را مستقیم import کند؛ وابستگی‌ها از `container.js` تزریق می‌شوند و همهٔ factoryها `store`/`state` را می‌گیرند. `state` فقط برای خواندن است؛ تغییر را به gateway/store بسپارید.
- **نوشتن state:** در `src/app/**` و `src/app.js` فقط `store.setState(patch)` یا `store.mutate((draft) => { ... })` مجاز است. انتساب مستقیم `state.x =`، `state.x +=`، `delete state.x` و تغییر مجموعه‌های تودرتو (`state.map.set(...)`) با قاعدهٔ `local/no-direct-state-mutation` ممنوع است؛ فقط `store.js` و `initialState.js` مستثنا هستند. callback را همیشه `draft` نام‌گذاری کنید.
- **async:** فراخوانی‌های async بدون await را با `void` یا `.catch(...)` همراه کنید؛ `local/no-floating-promises` فهرست شناخته‌شده را بررسی می‌کند (فهرست در `eslint.config.js`).
- **jobها:** زمان‌بندی/cooldown/throttle در `src/app/jobConfig.js` به‌صورت ثابت frozen است؛ jobهای کاتالوگ/واچ‌لیست/صنعت/حجم/تاریخ‌های معاملاتی از `createJobRunner` استفاده می‌کنند. `state.jobs.<name>` برای سازگاری `waitIdle`/E2E حفظ می‌شود. `maybeRetryOfficialDaily` توالی تأخیر اختصاصی خود را دارد.
- **رندر:** `src/app/view.js` از `createRenderScheduler` استفاده می‌کند؛ rAF دستی اضافه نکنید.
- **ترکیب برنامه:** `src/app.js` باید composition root نازک بماند (< ~۴۰۰ خط، عملاً ~۲۰۰). `startApp` فقط `createDbClient`، `createRepository`، `api`، `isOnline` و `coordinator` را تزریق می‌پذیرد.
- **تایپ‌چک:** `tsc --noEmit` ماژول‌های app (از جمله `app.js`، `main.js`، `actions.js`، `view.js`، `contracts.js`، `platform.js`، `jobConfig.js` و سرویس‌ها) را پوشش می‌دهد. `src/ui/**` عمداً فعلاً خارج از typecheck است. در فایل‌های پوشش‌داده‌شده `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck` ممنوع است؛ از JSDoc و type guard واقعی استفاده کنید.
- **exportها:** `npm run check:exports` هر export نام‌دار بدون import در `src` را می‌گیرد؛ نماد داخلی را export نکنید و helper صرفاً تستی را در allowlist مستند `scripts/check-unused-exports.mjs` بگذارید.
- **مایگریشن:** مایگریشن‌ها در `src/db/migrations.js` فقط افزودنی‌اند؛ مایگریشن منتشرشده ویرایش نمی‌شود. هر تغییر Repository/مایگریشن باید آزمون `node:sqlite` در `tests/db.test.js` یا `tests/backupRepo.test.js` داشته باشد.
- **fixtureها:** مسیر `tests/e2e/fixtures/` را جابه‌جا نکنید؛ این انحراف عمدی از `tests/fixtures/` است. fixtureها ثابت/مصنوعی‌اند و نباید `Date.now()`/`Math.random()` داشته باشند. قرارداد در `tests/e2e/fixtures/README.md`.

## دستورهای اصلی

```bash
npm ci
npm run check         # lint + format:check + typecheck + test + check:exports
npm run test:coverage # آستانه‌های پوشش اجباری
npm run build         # build تولیدی + dist/sw.js
npm run test:e2e      # E2E قطعی/آفلاین (build تستی + preview + Chrome)
npm run size          # بودجهٔ حجم (JS gzip ≤ 180KB، CSS gzip ≤ 45KB)
```

- Node ≥ 24 الزامی است (`node:sqlite`). E2E محلی به Chrome یا `CHROME_PATH` نیاز دارد؛ `scripts/chrome-path.mjs` بین E2E و smoke مشترک است.
- build تستی با `VITE_E2E_HOOKS=1 npx vite build && node scripts/generate-sw.mjs` ساخته می‌شود؛ `window.__bourseTest` فقط در DEV یا همین حالت وجود دارد و build تولیدی نباید رشته‌های hook را داشته باشد. `npm run test:e2e` با `E2E_SKIP_BUILD=1` و `SCENARIO=<name>` قابل تنظیم است.
- CI ابتدا build تولیدی و بررسی hook/license/`npm run size` را اجرا می‌کند، سپس E2E با build تستی.
- جزئیات اسکریپت‌ها، پوشش، پیکربندی، آزمون‌ها و رویه‌های افزودن rule/filter/job در [`docs/DEVELOPMENT.md`](./docs/DEVELOPMENT.md) است.

## کار موازی، commit و نکات تکمیلی

- یک مالک برای هر فایل؛ subagentها نباید خارج از مسیر تعیین‌شده ویرایش کنند. فایل‌های مشترک (`package.json`، `vite.config.js`، `scripts/e2e.mjs`، `README.md`، `AGENTS.md`، `docs/**`، `eslint.config.js`) یک مالک در هر موج دارند.
- ویرایش‌های ترتیبی داخل `src/app.js` یا `src/app/actions.js` را به مالک اصلی بسپارید؛ ماژول‌ها و تست‌های جدید برای کار موازی مناسب‌اند. fixtureها و typedefهای `src/types.js` قرارداد مشترک‌اند؛ تغییرشان هماهنگی می‌خواهد. ابهام/خطای قرارداد را گزارش کنید و قرارداد مشترک را یک‌طرفه نشکنید.
- هر تغییر باید با `npm run check` و در صورت لمس رفتار زمان اجرا با `npm run test:e2e` سبز باشد.
- پیام commit کوتاه و نوع‌دار: `fix:`، `feat:`، `test:`، `refactor:`، `docs:`، `chore:`. commitهای کوچک و قابل بازبینی؛ `dist/`، `node_modules/` و `test-results/` کامیت نشود. پیش از commit `git status`/`git diff` را ببینید.
- `window.__bourseTest.state` در DEV/E2E خواندنی است. خطاهای سراسری در `errorReporting.js` با `store.setState({ lastInternalError })` ثبت و به‌صورت toast نمایش داده می‌شوند. SW با `swUpdate.js` مدیریت می‌شود: نصب اولیه auto-activate، به‌روزرسانی با تأیید کاربر و `SKIP_WAITING`؛ `skipWaiting` اجباری در install اضافه نکنید.
