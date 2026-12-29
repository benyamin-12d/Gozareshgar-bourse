# توسعه و آزمون

این راهنما دستورها، پیکربندی ساخت و رویه‌های افزودن قابلیت را توضیح می‌دهد. معماری در [`ARCHITECTURE.md`](./ARCHITECTURE.md)، دلیل تصمیم‌ها در [`DECISIONS.md`](./DECISIONS.md) و قواعد الزامی مشارکت در [`../AGENTS.md`](../AGENTS.md) است.

## ۱. پیش‌نیازها

- Node.js **24** یا بالاتر (برای `node:sqlite` در آزمون‌ها و ابزارهای build)
- npm (همراه Node)
- برای E2E: Google Chrome نصب‌شده (یا متغیر `CHROME_PATH`)

## ۲. شروع سریع

```bash
npm ci
npm run dev        # توسعه روی http://localhost:5173
npm run build      # ساخت تولیدی در dist/
npm run preview    # سرو ساخت تولیدی روی http://localhost:4173
```

## ۳. اسکریپت‌ها

| اسکریپت | کار |
|---|---|
| `npm run dev` | سرور توسعه Vite |
| `npm run build` | build تولیدی + تولید `dist/sw.js` با نسخهٔ محتوامحور |
| `npm run preview` | پیش‌نمایش `dist/` |
| `npm test` | آزمون‌های واحد و پایگاه داده (Vitest + `node:sqlite`) |
| `npm run test:watch` | اجرای پیوستهٔ آزمون‌ها |
| `npm run test:coverage` | گزارش پوشش با آستانه‌های اجباری (`@vitest/coverage-v8`) |
| `npm run test:e2e` | E2E قطعی/آفلاین با fixtureهای ثابت و Chrome سیستمی |
| `npm run test:e2e:live` | اسموک اختیاری علیه TSETMC واقعی (پیش‌فرض غیرمسدودکننده؛ `APP_URL` را تنظیم کنید) |
| `npm run lint` | ESLint 9 (شامل قواعد معماری و floating promises) |
| `npm run format` / `format:check` | Prettier |
| `npm run typecheck` | `tsc --noEmit` با `checkJs` افزایشی |
| `npm run check:exports` | بررسی exportهای نام‌دار بدون مصرف در `src` (`scripts/check-unused-exports.mjs`) |
| `npm run check` | lint + format:check + typecheck + test + check:exports |
| `npm run smoke` | اسموک دستی علیه `APP_URL` (نیازمند build با `VITE_E2E_HOOKS=1`) |
| `npm run size` | بررسی بودجهٔ حجم بسته (JS gzip ≤ 180KB، CSS gzip ≤ 45KB) |
| `npm run icons` | بازتولید آیکون‌ها |

## ۴. پیکربندی و ساخت

- نشانی API: متغیر محیطی `VITE_API_BASE_URL` (پیش‌فرض `https://cdn.tsetmc.com/api`) یا ویرایش `API_CONFIG` در `src/config.js`. مقادیر timeout/هم‌زمانی/retry/cooldown نیز همان‌جاست.
- **hook تست**: `window.__bourseTest` فقط وقتی `import.meta.env.DEV` یا `VITE_E2E_HOOKS=1` باشد ساخته می‌شود. build تولیدی عادی این رشته‌ها را ندارد (CI با grep بررسی می‌کند).
- برای ساخت بستهٔ E2E: `VITE_E2E_HOOKS=1 npx vite build && node scripts/generate-sw.mjs`.
- `npm run test:e2e` خودش build تستی را می‌سازد، `vite preview` را روی پورت آزاد اجرا می‌کند و با Chrome سیستمی سناریوها را با fixtureهای ثابت اجرا می‌کند؛ هیچ درخواست واقعی TSETMC انجام نمی‌شود.
- تشخیص مسیر Chrome در `scripts/chrome-path.mjs` بین E2E و smoke مشترک است: `CHROME_PATH` ← مسیرهای سیستمی هر OS ← `channel: 'chrome'`. در `smoke.mjs` هیچ مسیر hardcode وجود ندارد.
- `npm run test:e2e` را می‌توان با `E2E_SKIP_BUILD=1` (استفاده از dist موجود) و `SCENARIO=<name>` (فیلتر سناریو) اجرا کرد.
- `allowedHosts: true` در Vite فقط برای راحتی تست روی شبکهٔ محلی است؛ در شبکه‌های نامطمئن آن را محدود کنید.
- در CI ابتدا build تولیدی ساخته می‌شود و بررسی hook/license و بودجهٔ حجم (`npm run size`) **قبل از** E2E (که build تستی می‌سازد) اجرا می‌شود؛ `check:exports` نیز در CI و `npm run check` هست.

## ۵. آزمون‌ها و کیفیت

- **واحد/DB**: Vitest با `node:sqlite` واقعی برای مایگریشن‌ها و Repository؛ سرویس‌ها و actionها با API fixture و DOM stub سبک (`tests/helpers/domStubs.js`) بدون jsdom تست می‌شوند.
- **آستانه‌های پوشش** در `vitest.config.js`: سراسری خطوط ≥ ۷۰٪، statements ≥ ۷۰٪، branch ≥ ۶۰٪، functions ≥ ۶۰٪؛ `src/domain/**` و `src/conditions/**` خطوط ≥ ۸۵٪؛ `src/utils/**` خطوط ≥ ۸۰٪؛ `src/db/repository.js`، `migrations.js` و `sql.js` خطوط ≥ ۹۰٪؛ `src/app/actions.js` خطوط ≥ ۶۰٪؛ `queueService`، `marketService` و `watchlistService` هرکدام خطوط ≥ ۷۵٪.
- **تایپ‌چک**: `tsc --noEmit` ماژول‌های app (از جمله `app.js`، `main.js`، `actions.js`، `view.js`، `contracts.js`، `platform.js`، `jobConfig.js` و سرویس‌ها) را پوشش می‌دهد؛ `src/ui/**` عمداً فعلاً از typecheck خارج است (مهاجرت تدریجی UI) و این استثنا در `tsconfig.json`/همین مستند ذکر شده است. در فایل‌های پوشش‌داده‌شده هیچ `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck` وجود ندارد.
- **fixtureها**: fixtureهای E2E در `tests/e2e/fixtures/` قرار دارند (انحراف عمدی از مسیر اصلی spec یعنی `tests/fixtures/`) و قرارداد آن‌ها در `tests/e2e/fixtures/README.md` است.
- **E2E قطعی**: سناریوها در `tests/e2e/scenarios/`: بازار باز، جلسهٔ بسته، fallback اطلاعات پایانی، جلسهٔ کهنه، کاتالوگ متوقف‌ها، بک‌فیل صف + سقف هم‌زمانی ۳، بازیابی ۴۲۹، ذخیره/بازیابی تنظیمات و پشتیبان، چند تب، آفلاین از SW، دسترسی‌پذیری با axe و ناوبری کیبورد.
- **اسموک زنده (اختیاری)**: `npm run test:e2e:live` با `APP_URL` به سروری که با `VITE_E2E_HOOKS=1` build شده اشاره می‌کند؛ غیرمسدودکننده و برای بررسی CORS/دادهٔ واقعی.
- **بررسی exportها**: `npm run check:exports` با Node built-ins هر export نام‌دار بدون import در `src` را گزارش می‌کند (default exportها فعلاً نادیده گرفته می‌شوند؛ جزئیات heuristic در `scripts/check-unused-exports.mjs`). helperهای صرفاً تستی در allowlist مستند همان اسکریپت قرار می‌گیرند.

## ۶. افزودن قاعده، فیلتر یا تنظیم جدید

1. **تنظیم**: در `SETTING_PARAMS` در `src/conditions/registry.js` تعریف کنید (key، label_fa، type، default، min/max). `defaultSettings` و `normalizeSettingValue` خودکار مشتق می‌شوند؛ UI شرایط و پشتیبان‌گیری از همان منبع می‌خوانند.
2. **قاعده**: در `RULES` رجیستری (`src/conditions/registry.js`) تعریف کنید: `id`، `title_fa`، `description_fa`، `severity`، `enabledByDefault`، `params`، `evaluate(stock, settings, ctx)` و در صورت نیاز `badge`/`message`. موتور و UI خودکار آن را نمایش می‌دهند. تست در `tests/conditions.test.js`/`registryExtra.test.js` اضافه کنید.
3. **فیلتر رادار**: در `RADAR_FILTERS` تعریف کنید (`validate`، `describe`، `evaluate`، `fields`، `defaults`). `createDefaultRadarFilters` و `createRadarDraft` خودکار از فیلدها استفاده می‌کنند. برای برچسب صنعت از `buildSectorLabelMap`/`sectorLabel` استفاده کنید (در رندر رادار، map یک‌بار ساخته و پاس داده می‌شود).
4. قواعد/فیلترها در تست‌های fixture و سناریوهای E2E باید بدون خطا پارس/رندر شوند.

## ۷. پایگاه داده و مایگریشن

- مایگریشن‌ها در `src/db/migrations.js` فقط افزودنی باشند؛ هر مایگریشن `version` صعودی و `sql` دارد و در `runMigrations` تراکنشی اجرا می‌شود (`PRAGMA user_version`).
- هیچ‌وقت مایگریشن منتشرشده را ویرایش نکنید؛ مایگریشن جدید اضافه کنید.
- کوئری‌های دامنه در `Repository` باشند و SQLهای مشترک worker/تست‌ها در `src/db/sql.js`.
- هر تغییر Repository/مایگریشن باید تست `node:sqlite` در `tests/db.test.js` یا `tests/backupRepo.test.js` داشته باشد.
- سیاست نگهداری: کش‌های غیرواچ‌لیست قدیمی‌تر از ۳۰ روز و صف قدیمی‌تر از ۲۴۰ تاریخ حذف می‌شوند؛ دادهٔ واچ‌لیست حفظ می‌شود.

## ۸. E2E و fixtureها

- fixtureها در `tests/e2e/fixtures/` ثابت و مصنوعی/پاک‌سازی‌شده‌اند؛ هیچ `Date.now()`/`Math.random()` در آن‌ها نباشد. جزئیات در `tests/e2e/fixtures/README.md`.
- این مسیر یک انحراف عمدی از مسیر اصلی spec (`tests/fixtures/`) است؛ fixtureها را جابه‌جا نکنید و در مستندات به همین مسیر (`tests/e2e/fixtures/`) ارجاع دهید.
- سناریوها در `tests/e2e/scenarios/*.mjs` با خروجی `default { name, run(ctx), state? }`. runner همهٔ درخواست‌های TSETMC را با `tests/e2e/fixtureServer.js` پاسخ می‌دهد و درخواست‌های ناشناخته را abort می‌کند. ساعت مرورگر روی `2026-12-23T06:30Z` (یا `now` سناریو) ثابت می‌شود.
- برای سناریوی جدید از `_helpers.mjs` یا helperهای `ctx` استفاده کنید و هیچ درخواست واقعی شبکه نفرستید.
- سناریوهای موجود: open-market, closed-session, closing-fallback, stale-session, halted-catalog, queue-backfill, rate-limit-recovery, offline, multi-tab, backup-restore, keyboard, accessibility, ui-refinement.
- `tests/e2e/scenarios/accessibility.mjs` با `axe-core` صفر تخلف serious/critical و حداقل هدف لمسی ۴۴px را بررسی می‌کند؛ تغییرات UI را با آن بسنجید.

## ۹. تزریق وابستگی و تست سرویس‌ها

- `createAppServices({ store, api, createWorker, isOnline })` در `src/app/container.js` همهٔ سرویس‌ها را می‌سازد و `store`/`state` را به همهٔ factoryها می‌دهد؛ تست‌ها از `tests/helpers/appHarness.js` با `NodeSqliteAdapter` + `createApiClient` fixture + DOM stub (`tests/helpers/domStubs.js`) استفاده می‌کنند.
- `jobRunner` و `renderScheduler` و `tabCoordinator` و `swUpdate` و `focusManager` کاملاً injectable هستند؛ منطق زمان‌بندی/قفل را با fake clock/channel تست کنید. برای تست jobها از fake timers و resolverهای کنترل‌شده استفاده کنید و هیچ `setTimeout` واقعی طولانی در تست نگذارید.
- برای تست‌های سرویس، `state.ready=false` باعث می‌شود refreshMarket jobهای پس‌زمینه را شروع نکند (مگر در تست‌های job که ready=true و kick مستقیم صدا زده می‌شود).
- `createStore` یک شیء state پایدار برمی‌گرداند؛ `setState` فقط هنگام تغییر سطح بالا notify می‌کند و `mutate` برای تغییرات تودرتو یک‌بار notify می‌کند. تست‌های store notification را با `store.subscribe` بسنجید.

## ۱۰. افزودن job/runner جدید و نوشتن state

1. زمان‌بندی/cooldown/throttle را در `src/app/jobConfig.js` به‌صورت ثابت frozen اضافه کنید و از magic number در سرویس پرهیز کنید.
2. job جدید را با `createJobRunner({ name, failureCooldownMs, initialProgress, onChange, mergeOptions, onActivityChange })` بسازید:
   - single-flight و pending re-run را خود runner مدیریت می‌کند؛ هنگام درخواست در حال اجرا، `run(task, options)` صدا زده می‌شود و `options.force` با OR ادغام می‌شود (`mergeOptions` برای ادغام اختصاصی مثل `minDays = max`).
   - cooldown با `clock` تزریقی در runner اعمال می‌شود؛ `force` بدون شروع اجرای هم‌زمان از cooldown عبور می‌کند.
   - پیشرفت را با `ctx.setProgress({ done, total, message, error })` گزارش دهید و `state.jobs.<name>` را برای سازگاری E2E (`waitIdle`) روی promise/null نگه دارید (`onActivityChange` برای null کردن هنگام idle).
3. هر نوشتن state (از جمله `Map.set`/`Set.add`) را از طریق `store.setState` یا `store.mutate((draft) => ...)` انجام دهید و در تست‌ها `store.subscribe` را برای اطمینان از notify بررسی کنید.
4. در سرویس‌های وابسته به store، `state` را فقط برای خواندن به‌کار ببرید؛ اگر تغییری در state لازم است، gateway را صدا بزنید تا subscriberها (رندر/تست‌ها) مطلع شوند.

## ۱۱. نکات دباگ، خطا و SW

- برای E2E/توسعه: `window.__bourseTest.state` به همان شیء پایدار store خواندنی است؛ در تولید وجود ندارد.
- خطاهای سراسری در `src/app/errorReporting.js` از طریق `store.setState({ lastInternalError })` ثبت می‌شوند (`state.lastInternalError`) و به‌صورت toast غیرمسدودکننده نمایش داده می‌شوند؛ بخش تشخیص آن‌ها را نشان می‌دهد.
- SW را با `swUpdate.js` مدیریت کنید: نصب اولیه auto-activate است؛ به‌روزرسانی نیازمند تأیید کاربر (بنر) و `SKIP_WAITING` است. `skipWaiting` اجباری در install اضافه نکنید.
- قواعد همکاری، مالکیت فایل در کار موازی و سبک commit در [`../AGENTS.md`](../AGENTS.md) آمده است.
