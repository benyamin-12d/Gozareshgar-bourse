# معماری Bourse PWA

این سند وضعیت فعلی معماری را توصیف می‌کند. دلیل انتخاب‌ها در [`DECISIONS.md`](./DECISIONS.md)، رویه‌های توسعه و آزمون در [`DEVELOPMENT.md`](./DEVELOPMENT.md) و قواعد الزامی مشارکت در [`../AGENTS.md`](../AGENTS.md) آمده است.

## ۱. محدوده و اصول

- برنامه یک PWA کاملاً استاتیک و محلی برای پایش بورس تهران و فرابورس است: واچ‌لیست، گزارش روزانه، رادار بازار، مدیریت سهام و شرایط گزارش.
- هیچ بک‌اند، حساب کاربری، همگام‌سازی، Push، Telegram یا Excel وجود ندارد. ویرایشگر JSON کاربری هم وجود ندارد و فایل پشتیبان‌گیری صرفاً خروجی سیستمی برنامه است.
- داده‌های برنامه فقط در SQLite محلی مرورگر (OPFS با fallback به IndexedDB) ذخیره می‌شوند؛ استفاده از `localStorage`/`sessionStorage` برای دادهٔ برنامه ممنوع است.
- هیچ CORS proxy عمومی استفاده نمی‌شود؛ تنها منبع شبکه `https://cdn.tsetmc.com/api` است که با `VITE_API_BASE_URL` یا `API_CONFIG` قابل تغییر است.
- رابط کاربری بدون فریم‌ورک و با قالب‌های رشته‌ای سمت کلاینت ساخته می‌شود. بازنویسی UI با React/Vue/Svelte در محدودهٔ تصمیم فعلی نیست.

## ۲. نقشهٔ کد

```text
index.html, manifest.webmanifest, sw? (تولید در dist/sw.js)
src/
  main.js                 # ثبت SW + بنر به‌روزرسانی + startApp
  app.js                  # composition root نازک + gate چندتب + تزریق وابستگی startApp
  config.js               # API_CONFIG و APP_INFO
  api.js                  # تنها ماژول مجاز به fetch؛ صف هم‌زمانی/retry/429
  types.js, env.d.ts      # typedefهای JSDoc
  app/
    store.js              # state پایدار + setState/mutate/subscribe
    initialState.js       # shape کامل state (از جمله isIOS)
    platform.js           # detectIOS در لایهٔ app
    core.js               # helperهای مشترک (زمان، session date، resolve)
    recompute.js          # محاسبهٔ report و radar
    jobRunner.js          # single-flight، cooldown/backoff، pending rerun، progress
    jobConfig.js          # ثابت‌های frozen زمان‌بندی/cooldown/throttle jobها
    renderScheduler.js    # ادغام rAF و تعویق هنگام باز بودن overlay
    tabCoordinator.js     # Web Locks + BroadcastChannel برای تک‌نویسنده (با pagehide/pageshow)
    focusManager.js       # focus trap، inert پس‌زمینه، بازگشت فوکوس
    swUpdate.js           # reducer/کنترلر به‌روزرسانی SW
    errorReporting.js     # مدیریت خطاهای سراسری بدون صفحهٔ سفید (نوشتن در store)
    diagnostics.js        # خلاصهٔ تشخیص و متن قابل کپی
    contracts.js          # قرارداد factoryها و تزریق وابستگی (مستند)
    container.js          # سیم‌کشی سرویس‌ها (store/state به همهٔ factoryها)
    services/             # market, session, catalog, watchlist, sector, volume, queue, maintenance
    view.js, actions.js   # رندر (با renderScheduler) و رویدادهای DOM (نوشتن state با store)
  db/                     # worker.js, client.js, repository.js, migrations.js, migrate.js, sql.js
  domain/                 # منطق خالص: normalize, marketTime, session, metrics, catalog,
                          # queueHistory, volumeHistory, change, backup, watchlistValidation
  conditions/             # registry (قواعد/فیلترها/تنظیمات) + engine
  ui/                     # قالب‌های رشته‌ای نماها/overlayها
  utils/                  # format (کش Intl)، html
  workers/                # queueBackfillWorker.js + backfillRpcHost.js (RPC به صف API)
scripts/
  generate-sw.mjs + sw-template.mjs   # سیاست SW و نسخهٔ هش محتوا
  chrome-path.mjs                     # تشخیص مشترک Chrome برای E2E و smoke
  check-unused-exports.mjs            # بررسی exportهای بدون مصرف
  e2e.mjs, e2e-live.mjs, smoke.mjs, check-bundle.mjs
tests/
  unit/DB (Vitest), fixtures (tests/e2e/fixtures), helpers/domStubs.js, helpers/sqliteTestAdapter.js
  testهای سرویس/عملکرد، e2e/scenarios/*.mjs
deploy/_headers.example
```

## ۳. جریان داده و وضعیت

- `createStore` یک شیء state پایدار نگه می‌دارد. `setState(patch)` فقط برای تغییرات سطح بالا notify می‌کند و `mutate((draft) => ...)` برای تغییرات تودرتو (مانند `Map`/`Set`) یک‌بار notify می‌کند. نام callback همیشه `draft` است.
- `createAppServices` در `container.js` همهٔ سرویس‌ها را می‌سازد و `store`/`state` و وابستگی‌ها را به factoryها تزریق می‌کند. `startApp` فقط `createDbClient`، `createRepository`، `api`، `isOnline` و `coordinator` را می‌پذیرد.
- سرویس‌ها `state` را فقط برای خواندن به‌کار می‌برند؛ هر تغییر باید از gateway/store انجام شود تا subscriberها (رندر و آزمون‌ها) مطلع شوند.
- `view.js` رندر را با `createRenderScheduler` ادغام می‌کند: rAFها coalesce می‌شوند و رندر هنگام باز بودن overlay به تعویق می‌افتد. rAF دستی اضافه نمی‌شود.
- `actions.js` رویدادهای DOM را با delegation مدیریت می‌کند و فقط از طریق store یا سرویس‌ها state را تغییر می‌دهد.
- `errorReporting.js` خطاهای سراسری را در `store.setState({ lastInternalError })` ثبت می‌کند و به‌صورت toast غیرمسدودکننده نشان می‌دهد؛ بخش تشخیص نیز آن‌ها را نمایش می‌دهد.

## ۴. مرزهای لایه‌ها (اعمال‌شده با ESLint)

- **Pure**: `src/domain/**`، `src/utils/**` و `src/conditions/**` نباید `ui/`، `app/`، `db/` یا `api.js` را import کنند و به هیچ global مرورگر/پلتفرم (`window`، `document`، `navigator`، `fetch`، `setTimeout`، `URL`، `localStorage` و ...) دسترسی ندارند.
- **UI**: `src/ui/**` نباید `api.js`، `db/`، `app/` یا `workers/` را import کند و به globalهای مرورگر/پلتفرم دسترسی ندارد. UI فقط قالب رشته‌ای برمی‌گرداند؛ DOM فقط در `src/app/` و `src/main.js` است. اطلاعات پلتفرم (مثل `isIOS`) در `src/app/platform.js` یا `initialState` محاسبه و روی state پاس داده می‌شود.
- **شبکه**: فقط `src/api.js` مجاز به فراخوانی `fetch` (و استفاده از `navigator`) است. worker بک‌فیل از طریق `backfillRpcHost` پیام می‌فرستد و میزبان (`queueService`) با `api.requestUrl` پاسخ می‌دهد. سازندهٔ URL بک‌فیل (`queueBackfillUrls`) از `container.js` تزریق می‌شود.
- **سرویس‌ها**: `src/app/services/**` نباید `app.js`، `ui/` یا `db/` را مستقیم import کند و فقط از وابستگی‌های تزریق‌شده استفاده می‌کند.
- **نوشتن state**: در `src/app/**` و `src/app.js` فقط `store.setState` یا `store.mutate` مجاز است. انتساب مستقیم `state.x =`، `state.x +=`، `delete state.x` و تغییر مجموعه‌های تودرتو (`state.map.set(...)`) با قاعدهٔ `local/no-direct-state-mutation` ممنوع است؛ `store.js` و `initialState.js` مستثنا هستند.
- **async**: فراخوانی‌های async بدون await باید با `void` یا `.catch(...)` همراه باشند؛ قاعدهٔ `local/no-floating-promises` فهرست توابع شناخته‌شده را بررسی می‌کند (فهرست در `eslint.config.js`).
- **نوع‌ها**: `tsc --noEmit` ماژول‌های app (از جمله `app.js`، `main.js`، `actions.js`، `view.js`، `contracts.js`، `platform.js`، `jobConfig.js` و سرویس‌ها) را پوشش می‌دهد. `src/ui/**` عمداً فعلاً از typecheck خارج است (مهاجرت تدریجی UI) و این استثنا در `tsconfig.json`/`DEVELOPMENT.md` مستند شده است. در فایل‌های پوشش‌داده‌شده `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck` ممنوع است.
- **exportها**: هر export نام‌دار بدون import در `src` با `npm run check:exports` گزارش می‌شود؛ helperهای صرفاً تستی در allowlist مستند `scripts/check-unused-exports.mjs` قرار می‌گیرند.

## ۵. jobها و زمان‌بندی

- زمان‌بندی‌ها، cooldownها و throttleها در `src/app/jobConfig.js` به‌صورت ثابت‌های frozen تعریف می‌شوند و از magic number در سرویس‌ها پرهیز می‌شود.
- jobهای کاتالوگ، واچ‌لیست، صنعت، حجم و تاریخ‌های معاملاتی از `createJobRunner` استفاده می‌کنند: single-flight، cooldown با clock تزریقی، pending re-run با ادغام options، گزارش پیشرفت و نگهداری `state.jobs.<name>` برای سازگاری `waitIdle`/E2E.
- `maybeRetryOfficialDaily` توالی تأخیر اختصاصی خود را دارد و در کد با کامنت توضیح داده شده است.
- `npm run test:e2e` برای همگام‌سازی از `state.jobs` و hookهای تست استفاده می‌کند؛ در تولید این hookها وجود ندارند.

## ۶. ذخیره‌سازی و طرح پایگاه داده (نسخهٔ ۴)

- SQLite با `wa-sqlite` در `src/db/worker.js` اجرا می‌شود. مسیر اصلی ذخیره‌سازی OPFS (`AccessHandlePoolVFS`) است و در صورت عدم دسترسی یا خطا به VFS مبتنی بر IndexedDB (`IDBBatchAtomicVFS`) برمی‌گردد. درخواست‌های DB از صفحه با `DbClient` و پیام worker سریال می‌شوند.
- مایگریشن‌ها در `src/db/migrations.js` با `PRAGMA user_version` اجرا می‌شوند و هر مایگریشن تراکنشی/برگشت‌پذیر است. مایگریشن‌های منتشرشده ویرایش نمی‌شوند؛ تغییر جدید با نسخهٔ بالاتر اضافه می‌شود.
- جدول‌ها:
  - `watchlist` (نماد یکتا NOCASE، تارگت‌ها، توضیح، شرط P/E اختصاصی)
  - `settings`، `rule_toggles`
  - `daily_volume` (حجم و close روزانه؛ سقف ۱۲۰ روز)
  - `queue_daily_history` (پیک/اپیزود صف خرید و فروش روزانه؛ منبع live یا historical)
  - `sector_pe_cache`، `snapshot_cache`، `price_history_cache`، `real_flow_cache`، `instrument_info_cache`
  - جدول قدیمی `queue_history` در مایگریشن v3 منتقل و در v4 حذف می‌شود.
- سیاست نگهداری (`maintenanceService`، روزی یک‌بار بر اساس تاریخ تهران):
  - `price_history_cache`، `real_flow_cache` و `instrument_info_cache` برای نمادهای **غیر واچ‌لیست** و قدیمی‌تر از ۳۰ روز حذف می‌شوند؛ دادهٔ نمادهای واچ‌لیست هرگز حذف نمی‌شود.
  - `queue_daily_history` به ۲۴۰ تاریخ معاملاتی اخیر هرس می‌شود.
  - `daily_volume` سقف ۱۲۰ روز خود را دارد و `sector_pe_cache` حفظ می‌شود.
- کوئری‌های دامنه در `Repository` هستند و SQLهای مشترک worker/آزمون‌ها در `src/db/sql.js` قرار دارند.
- هر تغییر Repository/مایگریشن باید آزمون `node:sqlite` در `tests/db.test.js` یا `tests/backupRepo.test.js` داشته باشد.

## ۷. جلسهٔ بازار و منابع داده

- **باز**: اسنپ‌شات زنده (`GetMarketOverview` + `GetMarketWatch`) با وضعیت «زنده».
- **بسته**: فایل رسمی روزانه (`GetInstrmentsHistoryInDay`) منبع اصلی است؛ اگر فایل رسمی ناقص/منتشرنشده باشد، برای نمادهای واچ‌لیست از `GetClosingPriceInfo` استفاده می‌شود و اعلان مربوط نمایش داده می‌شود؛ تلاش مجدد خودکار با backoff زمان‌بندی می‌شود.
- **تاریخ فعالیت جدیدتر بدون معامله**: تاریخ واقعی آخرین جلسه انتخاب می‌شود و پیام «ممکن است آخرین جلسهٔ بازار نباشد» فقط برای کهنگی واقعی نمایش داده می‌شود.
- **تاریخ‌های معاملاتی** از `GetIndexB2History` با fallback به کش یا تاریخ‌های موجود.
- **کاتالوگ نمادهای متوقف**: از `GetInstrumentStateTop` + اطلاعات ابزار + تاریخچهٔ قیمت (با P/E و میانگین حجم ۲۰ روزه) ساخته می‌شود.
- **تاریخچهٔ صف**: worker با تقویم معاملاتی، پنجرهٔ ۳۰ روزه (قابل تنظیم) را با `GetStaticThreshold` و `BestLimits/{code}/{date}` بازسازی می‌کند؛ همهٔ درخواست‌ها از صف API با حداکثر **۳ درخواست هم‌زمان** عبور می‌کنند.
- تغییرات N روزه (روزانه و رادار) از تابع مشترک `computeChangeFromCloses` استفاده می‌کنند.

## ۸. Service Worker و به‌روزرسانی

- `dist/sw.js` به‌صورت خودکار از `scripts/sw-template.mjs` ساخته می‌شود؛ نسخهٔ کش `bourse-pwa-<SHA-256 کوتاه نام+محتوای همهٔ فایل‌های precache>` است.
- سیاست fetch:
  - فایل‌های precached: cache-first (با `ignoreVary` برای هاست‌های استاتیک)؛
  - navigation: network-first با fallback به shell کش‌شده؛
  - هر same-origin GET دیگر (از جمله API/proxy/JSON): **network-only و هرگز کش نمی‌شود**؛
  - cross-origin: بدون دخالت SW.
- نصب اولیه بدون `skipWaiting` اجباری انجام می‌شود. اگر نسخهٔ جدید در انتظار باشد، بنر «نسخهٔ جدید آماده است — به‌روزرسانی» نمایش داده می‌شود؛ با تأیید کاربر `SKIP_WAITING` ارسال و پس از `controllerchange` یک‌بار reload می‌شود.
- `registration.update()` هنگام بازگشت visibility و حداکثر ساعتی یک‌بار فراخوانی می‌شود.
- SW فقط فایل‌های precache و shell را کش می‌کند؛ پاسخ‌های API عمداً هیچ‌وقت توسط SW کش نمی‌شوند.

## ۹. چند تب (تک‌نویسنده)

- رهبر با Web Locks (`bourse-pwa-leader`) انتخاب می‌شود و با BroadcastChannel (`bourse-pwa`) هماهنگ می‌ماند.
- تب غیررهبر SQLite را باز نمی‌کند، job اجرا نمی‌کند و شبکه نمی‌زند؛ صفحهٔ مسدودکننده با پیام «برنامه در تب دیگری باز است» و دکمه‌های «استفاده در این تب» / «بستن» نمایش داده می‌شود.
- با درخواست takeover، رهبر قبلی DB را می‌بندد، تایمرها را متوقف می‌کند و کنترل به تب جدید منتقل می‌شود. با بسته‌شدن رهبر، قفل آزاد و تب منتظر خودکار رهبر می‌شود.
- اگر Web Locks نباشد، انتخاب با heartbeat روی BroadcastChannel انجام می‌شود؛ اگر هیچ‌کدام نباشد، هشدار یک‌باره دربارهٔ چند تب نمایش داده می‌شود.
- `tabCoordinator` رویدادهای `pagehide`/`pageshow` (bfcache) را مدیریت می‌کند: صفحهٔ معلق در حین probe رهبر نمی‌شود و در بازگشت، انتخاب یا ادامهٔ رهبری انجام می‌شود.

## ۱۰. تشخیص، پشتیبان‌گیری و بازیابی

- **تشخیص**: تست مستقیم CORS به `GetTime` + خلاصهٔ وضعیت (نسخهٔ برنامه، نسخهٔ طرح DB، نسخهٔ SQLite، حافظه و حجم DB، وضعیت SW/کش، منبع و تاریخ جلسه، شمارش واچ‌لیست/کاتالوگ/ردیف‌ها، آخرین موفقیت‌ها و خطاها) + دکمهٔ «کپی متن تشخیص». هیچ دادهٔ حساسی ثبت نمی‌شود.
- **پشتیبان‌گیری**: در «مدیریت سهام» → «پشتیبان‌گیری» یک فایل JSON با ساختار `{format:'bourse-pwa-backup', version:1, exportedAt, watchlist, settings, ruleToggles}` دانلود می‌شود.
- **بازیابی**: انتخاب فایل، اعتبارسنجی کامل (format/version، محدودهٔ تنظیمات با `normalizeSettingValue`، شناسه‌های شناخته‌شدهٔ قواعد، اعتبارسنجی ردیف‌های واچ‌لیست و نرمال‌سازی نماد)، پیش‌نمایش تعداد افزوده/به‌روزرسانی/حذف/حفظ‌شده، سپس اعمال اتمیک در یک تراکنش. پیش‌فرض «ادغام بر اساس نماد» است؛ گزینهٔ «جایگزینی کامل واچ‌لیست» باید صریحاً تیک بخورد. فایل نامعتبر هیچ تغییری در DB ایجاد نمی‌کند.

## ۱۱. پیکربندی، استقرار و امنیت

- نشانی API: `VITE_API_BASE_URL` (پیش‌فرض `https://cdn.tsetmc.com/api`) یا `API_CONFIG` در `src/config.js`. timeout/هم‌زمانی/retry/cooldown نیز همان‌جاست.
- برنامه کاملاً استاتیک است (`dist/`). نمونهٔ هدرهای امنیتی و CSP در [`deploy/_headers.example`](../deploy/_headers.example) آمده است (Netlify/Cloudflare Pages). اگر از واسط/proxy سازگار با CORS استفاده می‌کنید، دامنهٔ آن را به `connect-src` اضافه کنید.
- CSP پیشنهادی نیازمند `'wasm-unsafe-eval'` برای SQLite WASM و `style-src 'unsafe-inline'` برای استایل‌های عرض نوار پیشرفت است.
- برای GitHub Pages بدون هدرهای سفارشی، حداقل `base: './'` و مسیر نسبی را در نظر بگیرید؛ CSP را در صورت امکان از طریق پروکسی/CDN اعمال کنید.
- `allowedHosts: true` در Vite فقط برای راحتی تست روی شبکهٔ محلی است؛ در شبکه‌های نامطمئن آن را محدود کنید.

## ۱۲. آزمون‌پذیری

- تست‌های واقعی SQLite با `node:sqlite` انجام می‌شوند؛ سرویس‌ها و actionها با API fixture و DOM stub سبک بدون jsdom تست می‌شوند. `jobRunner`، `renderScheduler`، `tabCoordinator`، `swUpdate` و `focusManager` injectable هستند و با fake clock/channel یا resolverهای کنترل‌شده آزمون می‌شوند.
- E2E قطعی/آفلاین است و با fixtureهای ثابت در `tests/e2e/fixtures/` و Chrome سیستمی اجرا می‌شود؛ هیچ درخواست واقعی TSETMC انجام نمی‌شود. جزئیات، آستانه‌های پوشش و سناریوها در [`DEVELOPMENT.md`](./DEVELOPMENT.md) است.

## ۱۳. محدودیت‌های شناخته‌شده

- داده‌ها بین دستگاه‌ها/تب‌ها همگام نمی‌شوند؛ فقط تک‌نویسنده با انتقال دستی کنترل وجود دارد.
- پاک‌شدن داده‌های سایت در iOS/Safari می‌تواند حافظهٔ محلی را از بین ببرد؛ برای پشتیبان‌گیری از فایل پشتیبان استفاده کنید.
- رادار و برخی قواعد به تاریخچهٔ حجم/قیمت محلی وابسته‌اند؛ تا تکمیل jobها برخی شاخص‌ها «—» هستند.
- SW پاسخ‌های API را کش نمی‌کند؛ آفلاین بودن یعنی دادهٔ ذخیره‌شده در SQLite و فایل‌های برنامه، نه پاسخ‌های زندهٔ شبکه.
