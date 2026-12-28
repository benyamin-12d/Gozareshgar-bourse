/**
 * میزبان پیام‌های RPC ورکر بک‌فیل صف.
 * ورکر خودش fetch نمی‌کند؛ هر درخواست از طریق requestUrl (کلاینت api با صف/retry/cooldown)
 * روی رشتهٔ اصلی اجرا می‌شود. این ماژول هیچ دسترسی شبکه‌ای مستقیم ندارد.
 */
/**
 * @param {{requestUrl: (url: string, options?: {timeoutMs?: number}) => Promise<any>, isActive?: () => boolean}} options
 */
export function createBackfillRpcHost({ requestUrl, isActive = () => true }) {
  if (typeof requestUrl !== 'function') {
    throw new TypeError('requestUrl is required');
  }
  return {
    async handleMessage(worker, message) {
      if (message?.type !== 'fetch') return false;
      const requestId = message.requestId;
      const reply = (payload) => {
        if (!isActive()) return;
        try {
          worker.postMessage({ type: 'fetchResult', requestId, ...payload });
        } catch {
          // ورکر در حال بسته شدن است؛ پاسخ نادیده گرفته می‌شود.
        }
      };
      if (!isActive()) return true;
      try {
        const payload = await requestUrl(message.url, { timeoutMs: message.timeoutMs });
        reply({ ok: true, payload });
      } catch (error) {
        reply({
          ok: false,
          error: {
            message: error?.message || String(error),
            code: error?.code ?? null,
            status: error?.status ?? null,
          },
        });
      }
      return true;
    },
  };
}
