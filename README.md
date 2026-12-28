# گزارش‌گر بورس (Bourse PWA)

PWA فارسی، آفلاین و کاملاً محلی برای پایش بورس تهران و فرابورس: واچ‌لیست، گزارش روزانه، رادار بازار، مدیریت سهام و شرایط گزارش.

- بدون بک‌اند، بدون حساب کاربری، بدون همگام‌سازی و بدون Push/Telegram/Excel.
- داده‌ها فقط در SQLite محلی مرورگر (OPFS با fallback به IndexedDB) ذخیره می‌شوند؛ هیچ داده‌ای در `localStorage` یا `sessionStorage` نگهداری نمی‌شود.
- هیچ CORS proxy عمومی استفاده نمی‌شود؛ تنها منبع شبکه `https://cdn.tsetmc.com/api` است (قابل تغییر با `VITE_API_BASE_URL`).
- ویرایشگر JSON کاربری وجود ندارد؛ فایل پشتیبان‌گیری صرفاً خروجی سیستمی برنامه است.

برای جزئیات معماری، قواعد مشارکت و دستورها به [`AGENTS.md`](./AGENTS.md) مراجعه کنید.

## پیش‌نیازها

- Node.js **24** یا بالاتر (برای `node:sqlite` در آزمون‌ها و ابزارهای build)
- npm (همراه Node)
- برای E2E: Google Chrome نصب‌شده (یا متغیر `CHROME_PATH`)

## شروع سریع

```bash
npm ci
npm run dev        # توسعه روی http://localhost:5173
npm run build      # ساخت تولیدی در dist/
npm run preview    # سرو ساخت تولیدی روی http://localhost:4173
```

## اسکریپت‌ها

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

## معماری

```text
index.html, manifest.webmanifest, sw? (تولید در dist/sw.js)
src/
  main.js                 # ثبت SW + بنر به‌روزرسانی + startApp
  app.js                  # composition root نازک + gate چندتب + تزریق وابستگی startApp
  config.js               # API_CONFIG و APP_INFO
  api.js                  # تنها ماژول مجاز به fetch؛ صف هم‌زمانی/retry/429
  types.js, env.d.ts      # typedefهای JSDoc
  app/
    store.js              # state پایدار + setState/mutate/update/subscribe
    initialState.js       # shape کامل state (از جمله isIOS)
    platform.js           # detectIOS در لایهٔ app
    core.js               # helperهای مشترک (زمان، session date، resolve)
    recompute.js          # محاسبهٔ report و radar
    jobRunner.js          # single-flight، cooldown/backoff، pending rerun، progress
    jobConfig.js          # ثابت‌های frozen زمان‌بندی/cooldown jobها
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

قواعد معماری (توسط ESLint اعمال می‌شوند):
- `domain/`، `conditions/` و `utils/` نباید `ui/`، `app/`، `db/` یا `api.js` را import کنند و به هیچ global مرورگر/پلتفرم (`document`، `window`، `navigator`، `fetch`، `setTimeout`، `URL`، `localStorage` و ...) دسترسی ندارند (`no-restricted-globals`).
- `ui/` نباید `api.js`، `db/`، `app/` یا `workers/` را import کند و به globalهای مرورگر/پلتفرم دسترسی ندارد؛ UI فقط قالب رشته‌ای برمی‌گرداند و اطلاعات پلتفرم (مثل `isIOS`) از state می‌آید.
- فقط `src/api.js` مجاز به فراخوانی `fetch` (و استفاده از `navigator`) برای TSETMC است؛ worker بک‌فیل از طریق پیام RPC و `api.requestUrl` (با صف/retry/cooldown) درخواست می‌زند.
- سرویس‌ها فقط از dependency تزریق‌شده استفاده می‌کنند و نباید `app.js`/`ui`/`db` را مستقیم import کنند.
- نوشتن state فقط از طریق `store.setState(...)` یا `store.mutate((draft) => ...)` مجاز است؛ انتساب مستقیم `state.x =` و تغییر مجموعه‌های تودرتو با قاعدهٔ `local/no-direct-state-mutation` در `src/app/**` و `src/app.js` ممنوع است (فایل‌های `store.js` و `initialState.js` مستثنا هستند).
- استفاده از `localStorage`/`sessionStorage` در `src/` ممنوع است.
- فقط `app/` و `main.js` به DOM دسترسی دارند.
- زمان‌بندی/cooldown jobها در `jobConfig.js` تعریف می‌شود؛ jobهای کاتالوگ/واچ‌لیست/صنعت/حجم/تاریخ‌های معاملاتی از `jobRunner` استفاده می‌کنند و `view.js` رندر را با `renderScheduler` ادغام می‌کند.

## ذخیره‌سازی و طرح پایگاه داده (نسخهٔ ۴)

مایگریشن‌ها در `src/db/migrations.js` با `PRAGMA user_version` اجرا می‌شوند و هر مایگریشن تراکنشی/برگشت‌پذیر است:

- `watchlist` (نماد یکتا NOCASE، تارگت‌ها، توضیح، شرط P/E اختصاصی)
- `settings`، `rule_toggles`
- `daily_volume` (حجم و close روزانه؛ سقف ۱۲۰ روز)
- `queue_daily_history` (پیک/اپیزود صف خرید و فروش روزانه؛ منبع live یا historical)
- `sector_pe_cache`، `snapshot_cache`، `price_history_cache`، `real_flow_cache`، `instrument_info_cache`
- جدول قدیمی `queue_history` در مایگریشن v3 منتقل و در v4 حذف می‌شود.

نگهداری داده (`maintenanceService`، روزی یک‌بار بر اساس تاریخ تهران):
- کش‌های `price_history_cache`، `real_flow_cache`، `instrument_info_cache` برای نمادهای **غیر واچ‌لیست** و قدیمی‌تر از ۳۰ روز حذف می‌شوند؛ دادهٔ نمادهای واچ‌لیست هرگز حذف نمی‌شود.
- `queue_daily_history` به ۲۴۰ تاریخ معاملاتی اخیر هرس می‌شود.
- `daily_volume` سقف ۱۲۰ روز خود را دارد و `sector_pe_cache` حفظ می‌شود.

## جلسهٔ بازار و منابع داده

- **باز**: اسنپ‌شات زنده (`GetMarketOverview` + `GetMarketWatch`) با وضعیت «زنده».
- **بسته**: فایل رسمی روزانه (`GetInstrmentsHistoryInDay`) به‌عنوان منبع اصلی؛ اگر فایل رسمی ناقص/منتشرنشده باشد، برای نمادهای واچ‌لیست از `GetClosingPriceInfo` استفاده می‌شود و اعلان مربوط نمایش داده می‌شود؛ تلاش مجدد خودکار با backoff زمان‌بندی می‌شود.
- **تاریخ فعالیت جدیدتر بدون معامله**: تاریخ واقعی آخرین جلسه انتخاب می‌شود و پیام «ممکن است آخرین جلسهٔ بازار نباشد» فقط برای کهنگی واقعی نمایش داده می‌شود.
- **تاریخ‌های معاملاتی** از `GetIndexB2History` با fallback به کش یا تاریخ‌های موجود.
- **کاتالوگ نمادهای متوقف**: از `GetInstrumentStateTop` + اطلاعات ابزار + تاریخچهٔ قیمت (با P/E و میانگین حجم ۲۰ روزه) ساخته می‌شود.
- **تاریخچهٔ صف**: worker با تقویم معاملاتی، پنجرهٔ ۳۰ روزه (قابل تنظیم) را با `GetStaticThreshold` و `BestLimits/{code}/{date}` بازسازی می‌کند؛ همهٔ درخواست‌ها از صف API با حداکثر **۳ درخواست هم‌زمان** عبور می‌کنند.
- تغییرات N روزه (روزانه و رادار) از یک تابع مشترک `computeChangeFromCloses` استفاده می‌کنند.

## Service Worker و به‌روزرسانی

- `dist/sw.js` به‌صورت خودکار از `scripts/sw-template.mjs` ساخته می‌شود؛ نسخهٔ کش `bourse-pwa-<SHA-256 کوتاه نام+محتوای همهٔ فایل‌های precache>` است.
- سیاست fetch:
  - فایل‌های precached: cache-first (با `ignoreVary` برای هاست‌های استاتیک)؛
  - navigation: network-first با fallback به shell کش‌شده؛
  - هر same-origin GET دیگر (از جمله API/proxy/JSON): **network-only و هرگز کش نمی‌شود**؛
  - cross-origin: بدون دخالت SW.
- نصب اولیه بدون `skipWaiting` اجباری انجام می‌شود. اگر نسخهٔ جدید در انتظار باشد، بنر «نسخهٔ جدید آماده است — به‌روزرسانی» نمایش داده می‌شود؛ با تأیید کاربر `SKIP_WAITING` ارسال و پس از `controllerchange` یک‌بار reload می‌شود.
- `registration.update()` هنگام بازگشت visibility و حداکثر ساعتی یک‌بار فراخوانی می‌شود.

## چند تب (تک‌نویسنده)

- رهبر با Web Locks (`bourse-pwa-leader`) انتخاب می‌شود و با BroadcastChannel (`bourse-pwa`) هماهنگ می‌ماند.
- تب غیررهبر SQLite را باز نمی‌کند، job اجرا نمی‌کند و شبکه نمی‌زند؛ صفحهٔ مسدودکننده با پیام «برنامه در تب دیگری باز است» و دکمه‌های «استفاده در این تب» / «بستن» نمایش می‌دهد.
- با درخواست takeover، رهبر قبلی DB را می‌بندد، تایمرها را متوقف می‌کند و کنترل به تب جدید منتقل می‌شود. با بسته‌شدن رهبر، قفل آزاد و تب منتظر خودکار رهبر می‌شود.
- اگر Web Locks نباشد، انتخاب با heartbeat روی BroadcastChannel انجام می‌شود؛ اگر هیچ‌کدام نباشد، هشدار یک‌باره دربارهٔ چند تب نمایش داده می‌شود.

## تشخیص، پشتیبان‌گیری و بازیابی

- **تشخیص**: تست مستقیم CORS به `GetTime` + خلاصهٔ وضعیت (نسخهٔ برنامه، نسخهٔ طرح DB، نسخهٔ SQLite، حافظه و حجم DB، وضعیت SW/کش، منبع و تاریخ جلسه، شمارش واچ‌لیست/کاتالوگ/ردیف‌ها، آخرین موفقیت‌ها و خطاها) + دکمهٔ «کپی متن تشخیص». هیچ دادهٔ حساسی ثبت نمی‌شود.
- **پشتیبان‌گیری**: در «مدیریت سهام» → «پشتیبان‌گیری» یک فایل JSON با ساختار `{format:'bourse-pwa-backup', version:1, exportedAt, watchlist, settings, ruleToggles}` دانلود می‌شود.
- **بازیابی**: انتخاب فایل، اعتبارسنجی کامل (format/version، محدودهٔ تنظیمات با `normalizeSettingValue`، شناسه‌های شناخته‌شدهٔ قواعد، اعتبارسنجی ردیف‌های واچ‌لیست و نرمال‌سازی نماد)، پیش‌نمایش تعداد افزوده/به‌روزرسانی/حذف/حفظ‌شده، سپس اعمال اتمیک در یک تراکنش. پیش‌فرض «ادغام بر اساس نماد» است؛ گزینهٔ «جایگزینی کامل واچ‌لیست» باید صریحاً تیک بخورد. فایل نامعتبر هیچ تغییری در DB ایجاد نمی‌کند.

## پیکربندی و ساخت

- نشانی API: متغیر محیطی `VITE_API_BASE_URL` (پیش‌فرض `https://cdn.tsetmc.com/api`) یا ویرایش `API_CONFIG` در `src/config.js`. مقادیر timeout/هم‌زمانی/retry/cooldown نیز همان‌جاست.
- **hook تست**: `window.__bourseTest` فقط وقتی `import.meta.env.DEV` یا `VITE_E2E_HOOKS=1` باشد ساخته می‌شود. build تولیدی عادی این رشته‌ها را ندارد (CI با grep بررسی می‌کند).
- برای ساخت بستهٔ E2E: `VITE_E2E_HOOKS=1 npx vite build && node scripts/generate-sw.mjs`.
- `npm run test:e2e` خودش build تستی را می‌سازد، `vite preview` را روی پورت آزاد اجرا می‌کند و با Chrome سیستمی (`CHROME_PATH` → مسیرهای سیستمی هر OS → `channel: 'chrome'`) سناریوها را با fixtureهای ثابت اجرا می‌کند؛ هیچ درخواست واقعی TSETMC انجام نمی‌شود. تشخیص مسیر Chrome در `scripts/chrome-path.mjs` بین E2E و smoke مشترک است (در `smoke.mjs` هیچ مسیر hardcode وجود ندارد).
- `allowedHosts: true` در Vite فقط برای راحتی تست روی شبکهٔ محلی است؛ در شبکه‌های نامطمئن آن را محدود کنید.
- در CI ابتدا build تولیدی ساخته می‌شود و بررسی hook/license و بودجهٔ حجم (`npm run size`) **قبل از** E2E (که build تستی می‌سازد) اجرا می‌شود؛ `check:exports` نیز در CI و `npm run check` هست.

## استقرار و امنیت

- برنامه کاملاً استاتیک است (`dist/`). نمونهٔ هدرهای امنیتی و CSP در [`deploy/_headers.example`](./deploy/_headers.example) آمده است (Netlify/Cloudflare Pages). اگر از واسط/proxy سازگار با CORS استفاده می‌کنید، دامنهٔ آن را به `connect-src` اضافه کنید.
- CSP پیشنهادی نیازمند `'wasm-unsafe-eval'` برای SQLite WASM و `style-src 'unsafe-inline'` برای استایل‌های عرض نوار پیشرفت است.
- برای GitHub Pages بدون هدرهای سفارشی، حداقل `base: './'` و مسیر نسبی را در نظر بگیرید؛ CSP را در صورت امکان از طریق پروکسی/CDN اعمال کنید.

## آزمون‌ها و کیفیت

- **واحد/DB**: Vitest با `node:sqlite` واقعی برای مایگریشن‌ها و Repository؛ سرویس‌ها و actionها با API fixture و DOM stub سبک (`tests/helpers/domStubs.js`) بدون jsdom تست می‌شوند؛ پوشش با آستانه‌های سراسری (خطوط ≥ ۷۰٪، statements ≥ ۷۰٪، branch ≥ ۶۰٪، functions ≥ ۶۰٪) و آستانه‌های بالاتر برای `domain`/`conditions`/`utils`/`repository`/`migrations`/`sql`، `actions.js` (خطوط ≥ ۶۰٪) و `queueService`/`marketService`/`watchlistService` (هرکدام خطوط ≥ ۷۵٪) در `vitest.config.js` اعمال می‌شود.
- **تایپ‌چک**: `tsc --noEmit` ماژول‌های app (از جمله `app.js`، `main.js`، `actions.js`، `view.js`، `contracts.js`، `platform.js`، `jobConfig.js` و سرویس‌ها) را پوشش می‌دهد؛ `src/ui/**` عمداً فعلاً از typecheck خارج است (مهاجرت تدریجی UI) و این استثنا در `tsconfig.json`/همین مستند ذکر شده است. در فایل‌های پوشش‌داده‌شده هیچ `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck` وجود ندارد.
- **fixtureها**: fixtureهای E2E در `tests/e2e/fixtures/` قرار دارند (انحراف عمدی از مسیر اصلی spec یعنی `tests/fixtures/`) و قرارداد آن‌ها در `tests/e2e/fixtures/README.md` است.
- **E2E قطعی**: سناریوها در `tests/e2e/scenarios/`: بازار باز، جلسهٔ بسته، fallback اطلاعات پایانی، جلسهٔ کهنه، کاتالوگ متوقف‌ها، بک‌فیل صف + سقف هم‌زمانی ۳، بازیابی ۴۲۹، ذخیره/بازیابی تنظیمات و پشتیبان، چند تب، آفلاین از SW، دسترسی‌پذیری با axe (صفر تخلف serious/critical در ۳۶۰ و ۳۹۰ پیکسل) و ناوبری کیبورد.
- **اسموک زنده (اختیاری)**: `npm run test:e2e:live` با `APP_URL` به سروری که با `VITE_E2E_HOOKS=1` build شده اشاره می‌کند؛ غیرمسدودکننده و برای بررسی CORS/دادهٔ واقعی.
- **بررسی exportها**: `npm run check:exports` با Node built-ins هر export نام‌دار بدون import در `src` را گزارش می‌کند (default exportها فعلاً نادیده گرفته می‌شوند؛ جزئیات heuristic در `scripts/check-unused-exports.mjs`).

## محدودیت‌های شناخته‌شده

- داده‌ها بین دستگاه‌ها/تب‌ها همگام نمی‌شوند (فقط تک‌نویسنده با انتقال دستی کنترل).
- پاک‌شدن داده‌های سایت در iOS/Safari می‌تواند حافظهٔ محلی را از بین ببرد؛ برای پشتیبان‌گیری از گزینهٔ فایل پشتیبان استفاده کنید.
- رادار و برخی قواعد به تاریخچهٔ حجم/قیمت محلی وابسته‌اند؛ تا تکمیل jobها برخی شاخص‌ها «—» هستند.
- SW فقط فایل‌های precache و shell را کش می‌کند؛ پاسخ‌های API عمداً هیچ‌وقت توسط SW کش نمی‌شوند.

## مجوز و اطلاعیه‌ها

- این پروژه تحت مجوز [MIT](./LICENSE) منتشر می‌شود.
- مجوز فونت وزیرمتن (OFL) و `wa-sqlite` (MIT) در [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) و پوشهٔ `public/licenses/` (کپی‌شده در `dist/licenses/`) موجود است.
