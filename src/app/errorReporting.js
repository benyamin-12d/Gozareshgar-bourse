/**
 * نصب شنونده‌های سراسری خطا برای جلوگیری از صفحهٔ سفید.
 * خطا ثبت می‌شود (برای بخش تشخیص) و یک اعلان غیرمسدودکننده نمایش داده می‌شود.
 * `store` مسیر اصلی نوشتن است؛ `state` فقط برای سازگاری تست‌های قدیمی نگه داشته شده است.
 * @param {{state?: any, store?: any, showToast: (message: string, tone?: string) => void, target?: any, now?: () => Date}} options
 */
export function installErrorHandlers({
  state,
  store,
  showToast,
  target = globalThis.window,
  now = () => new Date(),
}) {
  if (!target || typeof target.addEventListener !== 'function') return () => {};
  let lastNotified = { message: '', at: 0 };

  function record(source, error) {
    const message =
      typeof error === 'string' ? error : error?.message || error?.reason?.message || 'خطای ناشناخته';
    const at = now();
    const lastInternalError = {
      source,
      message: String(message).slice(0, 500),
      at: at instanceof Date ? at.toISOString() : String(at),
    };
    if (store?.setState) store.setState({ lastInternalError });
    else if (state) Object.assign(state, { lastInternalError });
    const stamp = at instanceof Date ? at.getTime() : Date.now();
    if (message === lastNotified.message && stamp - lastNotified.at < 5000) return;
    lastNotified = { message, at: stamp };
    try {
      showToast('خطای غیرمنتظره‌ای رخ داد؛ برنامه به کار خود ادامه می‌دهد.', 'error');
    } catch {
      // Showing a notice must never throw.
    }
  }

  const onError = (event) => {
    const error = event?.error ?? event?.message ?? 'خطای اسکریپت';
    if (error?.name === 'AbortError') return;
    record('error', error);
  };
  const onRejection = (event) => {
    const reason = event?.reason ?? 'Promise rejected';
    if (reason?.name === 'AbortError') return;
    record('unhandledrejection', reason);
  };

  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener?.('error', onError);
    target.removeEventListener?.('unhandledrejection', onRejection);
  };
}
