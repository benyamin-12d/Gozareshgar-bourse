/**
 * زمان‌بند رندر که درخواست‌های متعدد را در یک requestAnimationFrame ادغام می‌کند
 * و وقتی overlay باز است رندر را تا بسته‌شدن آن به تعویق می‌اندازد.
 *
 * @param {{
 *   requestFrame?: (cb: () => void) => number,
 *   cancelFrame?: (id: number) => void,
 *   isOverlayOpen?: () => boolean,
 *   isEnabled?: () => boolean,
 *   render: () => void,
 * }} options
 */
export function createRenderScheduler({
  requestFrame = (cb) => requestAnimationFrame(cb),
  cancelFrame = (id) => cancelAnimationFrame(id),
  isOverlayOpen = () => false,
  isEnabled = () => true,
  render,
} = {}) {
  let frameId = null;
  let pending = false;

  function request() {
    if (!isEnabled()) return false;
    if (isOverlayOpen()) {
      pending = true;
      return false;
    }
    if (frameId !== null) return false;
    frameId = requestFrame(() => {
      frameId = null;
      if (!isEnabled()) return;
      if (isOverlayOpen()) {
        pending = true;
        return;
      }
      render();
    });
    return true;
  }

  function flush() {
    if (!pending) return false;
    if (isOverlayOpen() || !isEnabled()) return false;
    pending = false;
    return request();
  }

  function cancel() {
    if (frameId !== null) {
      try {
        cancelFrame(frameId);
      } catch {
        // ignore cancel errors
      }
    }
    frameId = null;
    pending = false;
  }

  return {
    request,
    flush,
    cancel,
    get pending() {
      return pending;
    },
    get scheduled() {
      return frameId !== null;
    },
  };
}
