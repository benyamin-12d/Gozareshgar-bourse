const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export function getFocusableElements(root) {
  if (!root) return [];
  return [...root.querySelectorAll(FOCUSABLE_SELECTOR)].filter((element) => {
    if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') return false;
    if (element.closest('[hidden]')) return false;
    if (typeof element.getClientRects === 'function' && element.getClientRects().length === 0) {
      return false;
    }
    return true;
  });
}

/**
 * مدیریت فوکوس دیالوگ‌ها/شیت‌ها: فوکوس اولیه، حبس Tab، inert پس‌زمینه و بازگشت فوکوس.
 * @param {{documentRef?: any}} [options]
 */
export function createFocusManager({ documentRef = globalThis.document } = {}) {
  let active = false;
  let activeRoot = null;
  let previousFocus = null;
  let inerted = [];
  let keydownHandler = null;

  function applyBackgroundInert(root) {
    if (!documentRef) return;
    if (inerted.length > 0) clearBackgroundInert();
    const candidates = [
      'app-header',
      'view-root',
      'app-footer',
      'bottom-nav',
      'update-banner',
      'tab-gate',
      'modal-root',
      'sheet-root',
    ];
    const nextInerted = [];
    for (const id of candidates) {
      const element = documentRef.getElementById(id);
      if (!element || element === root || element.contains(root) || root?.contains(element)) continue;
      nextInerted.push({
        element,
        hadInert: element.hasAttribute('inert'),
        previousAriaHidden: element.getAttribute('aria-hidden'),
      });
      if (!element.hasAttribute('inert')) element.setAttribute('inert', '');
      element.setAttribute('aria-hidden', 'true');
    }
    inerted = nextInerted;
  }

  function clearBackgroundInert() {
    for (const entry of inerted) {
      if (!entry.hadInert) entry.element.removeAttribute('inert');
      if (entry.previousAriaHidden === null) entry.element.removeAttribute('aria-hidden');
      else entry.element.setAttribute('aria-hidden', entry.previousAriaHidden);
    }
    inerted = [];
  }

  function focusElement(element) {
    if (!element || typeof element.focus !== 'function') return false;
    try {
      element.focus({ preventScroll: true });
      return true;
    } catch {
      try {
        element.focus();
        return true;
      } catch {
        return false;
      }
    }
  }

  function focusInitial(root, preferredFocusId = null) {
    if (!root) return;
    if (preferredFocusId) {
      const preferred = documentRef.getElementById(preferredFocusId);
      if (preferred && root.contains(preferred) && focusElement(preferred)) return;
    }
    const auto = root.querySelector('[data-autofocus]');
    if (auto && focusElement(auto)) return;
    const focusables = getFocusableElements(root);
    if (focusables.length > 0) {
      focusElement(focusables[0]);
      return;
    }
    if (!root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');
    focusElement(root);
  }

  function onKeyDown(event) {
    if (!active || !activeRoot || event.key !== 'Tab') return;
    const focusables = getFocusableElements(activeRoot);
    if (focusables.length === 0) {
      event.preventDefault();
      focusElement(activeRoot);
      return;
    }
    const current = documentRef.activeElement;
    const index = focusables.indexOf(current);
    const atStart = index <= 0;
    const atEnd = index === -1 || index === focusables.length - 1;
    if (event.shiftKey) {
      if (atStart) {
        event.preventDefault();
        focusElement(focusables[focusables.length - 1]);
      }
    } else if (atEnd) {
      event.preventDefault();
      focusElement(focusables[0]);
    }
  }

  function deactivate() {
    if (!active) return;
    active = false;
    activeRoot = null;
    if (keydownHandler && documentRef?.removeEventListener) {
      documentRef.removeEventListener('keydown', keydownHandler, true);
    }
    keydownHandler = null;
    clearBackgroundInert();
    const restore = previousFocus;
    previousFocus = null;
    if (
      restore &&
      typeof restore.focus === 'function' &&
      (restore.isConnected === undefined || restore.isConnected)
    ) {
      try {
        restore.focus({ preventScroll: true });
      } catch {
        try {
          restore.focus();
        } catch {
          // ignore
        }
      }
    }
  }

  /**
   * همگام‌سازی با وضعیت رندر فعلی؛ پس از هر بار رندر overlayها صدا زده می‌شود.
   * @param {{root?: any, preferredFocusId?: string|null}} [options]
   */
  function sync({ root = null, preferredFocusId = null } = {}) {
    if (!root) {
      deactivate();
      return;
    }
    if (!active) {
      active = true;
      activeRoot = root;
      previousFocus =
        documentRef.activeElement && documentRef.activeElement !== documentRef.body
          ? documentRef.activeElement
          : null;
      if (documentRef?.addEventListener) {
        keydownHandler = onKeyDown;
        documentRef.addEventListener('keydown', keydownHandler, true);
      }
      applyBackgroundInert(root);
      focusInitial(root, preferredFocusId);
      return;
    }
    activeRoot = root;
    applyBackgroundInert(root);
    if (preferredFocusId) {
      const preferred = documentRef.getElementById(preferredFocusId);
      if (preferred && root.contains(preferred) && focusElement(preferred)) return;
    }
    const current = documentRef.activeElement;
    if (!current || !root.contains(current)) {
      focusInitial(root, null);
    }
  }

  function reset() {
    if (active) {
      if (keydownHandler && documentRef?.removeEventListener) {
        documentRef.removeEventListener('keydown', keydownHandler, true);
      }
      clearBackgroundInert();
    }
    active = false;
    activeRoot = null;
    previousFocus = null;
    keydownHandler = null;
  }

  return {
    sync,
    reset,
    deactivate,
    isActive: () => active,
    getActiveRoot: () => activeRoot,
  };
}
