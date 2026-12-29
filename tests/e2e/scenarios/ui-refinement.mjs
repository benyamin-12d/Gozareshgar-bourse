import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const SHOT_DIR = join(process.cwd(), 'test-results');
const SETTLE_MS = 350;
// Baseline measured on 2026-12-29 (raw pre-U2/U3/U7): populated daily 390 scrollHeight = 4537px.
// Target = raw baseline minus 120px, matching the U7 requirement of a >=120px reduction once
// queue help is collapsed. Tolerant of a few px rounding; U2/U3/U7 combined must stay at/below it.
const DAILY_HEIGHT_TARGET_390 = 4417;
const ACCENT_RGB = { r: 15, g: 138, b: 122 };
function parseRgb(value) {
  if (!value) return null;
  const match = String(value).match(/rgba?\(([^)]+)\)/);
  if (!match) return null;
  const parts = match[1]
    .split(/[,\s/]+/)
    .filter(Boolean)
    .map(Number);
  if (parts.length < 3 || parts.some((part) => !Number.isFinite(part))) return null;
  return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
}

function colorDelta(first, second) {
  if (!first || !second) return 0;
  return Math.abs(first.r - second.r) + Math.abs(first.g - second.g) + Math.abs(first.b - second.b);
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function round(value, digits = 1) {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function stockCardLocator(page, symbol) {
  return page
    .locator('.stock-card')
    .filter({
      has: page.locator('.symbol', { hasText: new RegExp(`^\\s*${escapeRegex(symbol)}\\s*$`) }),
    })
    .first();
}

function radarCardLocator(page, symbol) {
  return page
    .locator('.radar-card')
    .filter({
      has: page.locator('.symbol', { hasText: new RegExp(`^\\s*${escapeRegex(symbol)}\\s*$`) }),
    })
    .first();
}

function settle(page, ms = SETTLE_MS) {
  return page.waitForTimeout(ms);
}

async function snap(page, name, options = {}) {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOT_DIR, `${name}.png`), ...options });
}

async function snapLocator(locator, name) {
  mkdirSync(SHOT_DIR, { recursive: true });
  await locator.screenshot({ path: join(SHOT_DIR, `${name}.png`) });
}

async function waitForToastsClear(page) {
  try {
    await page.waitForFunction(() => !document.querySelector('#toast-root .toast'), null, {
      timeout: 8000,
      polling: 100,
    });
  } catch {
    // A lingering toast should not block captures; guardrails report dedicated toast checks.
  }
}

async function waitForToastVisible(page, includes = '') {
  await page.waitForFunction(
    (needle) => {
      const toast = document.querySelector('#toast-root .toast');
      if (!toast) return false;
      return needle ? (toast.innerText || '').includes(needle) : true;
    },
    includes,
    { timeout: 5000, polling: 50 },
  );
}

async function clearOverlays(page) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if ((await page.locator('#modal-root .modal, #sheet-root .sheet').count()) === 0) return;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(80);
  }
}

async function seedStock(ctx, spec) {
  const { page } = ctx;
  await ctx.nav('manage');
  await page.waitForFunction(() => window.__bourseTest?.state?.ready && !window.__bourseTest.state.ui.modal);
  const addSelector = (await page.locator('.page-heading [data-action="add-stock"]').count())
    ? '.page-heading [data-action="add-stock"]'
    : '.empty-state [data-action="add-stock"]';
  await page.click(addSelector);
  await page.waitForSelector('#modal-root .modal');
  await page.fill('#stock-symbol', spec.symbol);
  await page.waitForSelector('#symbol-suggestions .suggestion-item');
  await page.click(`#symbol-suggestions [data-action="pick-symbol"][data-symbol="${spec.symbol}"]`);
  if (spec.buy !== undefined) await page.fill('#stock-buy', String(spec.buy));
  if (spec.sale !== undefined) await page.fill('#stock-sale', String(spec.sale));
  if (spec.note !== undefined) await page.fill('#stock-note', spec.note);
  if (spec.pe) {
    await page.check('#pe-enabled');
    await page.selectOption('#pe-dir', spec.pe.dir);
    await page.fill('#pe-pct', String(spec.pe.pct));
  }
  await page.click('#stock-form button[type="submit"]');
  await page.waitForSelector('#modal-root .modal', { state: 'detached' });
  await page.waitForFunction(
    (targetSymbol) => window.__bourseTest.state.watchlist.some((row) => row.symbol === targetSymbol),
    spec.symbol,
  );
  const insCode = await page.evaluate((targetSymbol) => {
    const current = window.__bourseTest.state;
    return current.stocksBySymbol.get(targetSymbol)?.insCode ?? null;
  }, spec.symbol);
  if (!insCode) throw new Error(`stock ${spec.symbol} not resolved from stocksBySymbol`);
  await ctx.waitWatchlistIdle(String(insCode));
}

async function measureHeader(page) {
  return page.evaluate(() => {
    const parseColor = (value) => {
      const match = value && value.match(/rgba?\(([^)]+)\)/);
      if (!match) return null;
      const parts = match[1]
        .split(/[,\s/]+/)
        .filter(Boolean)
        .map(Number);
      if (parts.length < 3) return null;
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
    };
    const toLinear = (channel) => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (color) =>
      0.2126 * toLinear(color.r) + 0.7152 * toLinear(color.g) + 0.0722 * toLinear(color.b);
    const contrast = (first, second) => {
      const firstLum = luminance(first);
      const secondLum = luminance(second);
      const lighter = Math.max(firstLum, secondLum);
      const darker = Math.min(firstLum, secondLum);
      return (lighter + 0.05) / (darker + 0.05);
    };
    const header = document.querySelector('#app-header');
    const headerStyle = header ? getComputedStyle(header) : null;
    const headerBgBase = headerStyle ? parseColor(headerStyle.backgroundColor) : null;
    const gradientStops = [];
    if (headerStyle) {
      for (const match of (headerStyle.backgroundImage || '').matchAll(/rgba?\(([^)]+)\)/g)) {
        const parts = match[1]
          .split(/[,\s/]+/)
          .filter(Boolean)
          .map(Number);
        if (parts.length >= 3) {
          gradientStops.push({
            r: parts[0],
            g: parts[1],
            b: parts[2],
            a: parts.length > 3 ? parts[3] : 1,
          });
        }
      }
    }
    let headerBg = headerBgBase && headerBgBase.a > 0.1 ? headerBgBase : null;
    const opaqueStops = gradientStops.filter((stop) => stop.a > 0.1);
    if (opaqueStops.length) {
      headerBg = {
        r: opaqueStops.reduce((sum, stop) => sum + stop.r, 0) / opaqueStops.length,
        g: opaqueStops.reduce((sum, stop) => sum + stop.g, 0) / opaqueStops.length,
        b: opaqueStops.reduce((sum, stop) => sum + stop.b, 0) / opaqueStops.length,
        a: 1,
      };
    }
    if (!headerBg) headerBg = { r: 13, g: 59, b: 69, a: 1 };
    const buttons = [...document.querySelectorAll('.header-btn')].map((button) => {
      const style = getComputedStyle(button);
      const color = parseColor(style.color);
      const background = parseColor(style.backgroundColor);
      const svg = button.querySelector('svg');
      const rect = button.getBoundingClientRect();
      return {
        action: button.dataset.action || '',
        color: style.color,
        background: style.backgroundColor,
        borderColor: style.borderTopColor,
        bgAlpha: background ? background.a : 0,
        whiteish: Boolean(color && color.r >= 235 && color.g >= 235 && color.b >= 235),
        contrast: color ? contrast(color, headerBg) : 0,
        bgOpaqueEnough: Boolean(background && background.a >= 0.04),
        iconVisible: Boolean(svg) && rect.width > 0 && rect.height > 0,
        width: rect.width,
        height: rect.height,
      };
    });
    return {
      headerBg,
      headerBackgroundImage: headerStyle?.backgroundImage || '',
      buttons,
    };
  });
}

async function measureSummary(page) {
  return page.evaluate(() => {
    const grid = document.querySelector('.summary-grid');
    const tiles = grid ? [...grid.querySelectorAll('.summary-tile')] : [];
    const gridRect = grid ? grid.getBoundingClientRect() : null;
    const important = document.querySelector('.important-alerts-block');
    const alertCard = document.querySelector('.alert-card');
    const alertTarget = important || alertCard;
    const alertRect = alertTarget ? alertTarget.getBoundingClientRect() : null;
    const reportCounts = window.__bourseTest.state.report?.counts || {};
    const countKeys = [
      'total',
      'positive',
      'negative',
      'buyQueues',
      'sellQueues',
      'warnings',
      'alerts',
      'nearSale',
      'nearBuy',
    ];
    const countsPresent = countKeys.every((key) => Number.isFinite(Number(reportCounts[key])));
    const gridText = grid ? grid.innerText || '' : '';
    const tokens = ['سهم', 'مثبت', 'منفی', 'صف', 'خرید', 'فروش', 'هشدار', 'اخطار', 'نزدیک'];
    const missingTokens = tokens.filter((token) => !gridText.includes(token));
    const formatter = new Intl.NumberFormat('fa-IR');
    const visibleCountKeys = countKeys.filter((key) => key !== 'total');
    const missingCountValues = visibleCountKeys.filter((key) => {
      const formatted = formatter.format(Number(reportCounts[key]));
      return !gridText.includes(formatted);
    });
    const headGrouped =
      tiles.length > 0 &&
      tiles.every((tile) => {
        const head = tile.querySelector('.summary-head');
        return Boolean(head && head.querySelector('.summary-icon') && head.querySelector('.summary-label'));
      });
    const tilePositions = tiles.map((tile) => {
      const rect = tile.getBoundingClientRect();
      return { top: Math.round(rect.top), left: Math.round(rect.left) };
    });
    return {
      tileCount: tiles.length,
      gridHeight: gridRect ? gridRect.height : null,
      alertTop: alertRect ? alertRect.top : null,
      alertKind: important ? 'important-alerts-block' : alertCard ? 'alert-card' : null,
      countsPresent,
      counts: Object.fromEntries(countKeys.map((key) => [key, reportCounts[key]])),
      missingTokens,
      missingCountValues,
      headGrouped,
      hasTotal: Boolean(grid?.querySelector('.summary-total')),
      rows: new Set(tilePositions.map((position) => position.top)).size,
      cols: new Set(tilePositions.map((position) => position.left)).size,
      tileTexts: tiles.map((tile) => (tile.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 90)),
      scrollY: window.scrollY,
    };
  });
}

async function measureManage(page) {
  return page.evaluate(() => {
    const table = document.querySelector('.manage-table');
    const wrap = document.querySelector('.manage-table-wrap');
    const headers = [...document.querySelectorAll('.manage-table thead th')];
    const rows = [...document.querySelectorAll('.manage-table tbody tr')];
    const headerMetrics = headers.map((th) => {
      const rect = th.getBoundingClientRect();
      const style = getComputedStyle(th);
      return {
        text: th.textContent.trim(),
        clientWidth: th.clientWidth,
        scrollWidth: th.scrollWidth,
        width: rect.width,
        height: rect.height,
        fontSize: parseFloat(style.fontSize),
        visible:
          rect.width > 2 &&
          rect.height > 2 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          !th.closest('.sr-only') &&
          style.clip !== 'rect(0px, 0px, 0px, 0px)',
      };
    });
    const headerOverflow = headerMetrics.filter(
      (metric) => metric.visible && metric.scrollWidth > metric.clientWidth + 1,
    );
    const firstRow = rows[0] || null;
    const cells = firstRow ? [...firstRow.querySelectorAll('td')] : [];
    const cellInfo = cells.map((td) => {
      const style = getComputedStyle(td);
      const before = getComputedStyle(td, '::before');
      let pseudo = before.content || '';
      if (pseudo === 'none' || pseudo === 'normal') pseudo = '';
      if (
        (pseudo.startsWith('"') && pseudo.endsWith('"')) ||
        (pseudo.startsWith("'") && pseudo.endsWith("'"))
      ) {
        pseudo = pseudo.slice(1, -1);
      }
      const rect = td.getBoundingClientRect();
      return {
        dataLabel: td.getAttribute('data-label') || '',
        text: (td.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 100),
        beforeContent: pseudo,
        beforeDisplay: before.display,
        visible:
          rect.width > 1 && rect.height > 1 && style.display !== 'none' && style.visibility !== 'hidden',
      };
    });
    const labelsNeeded = ['قیمت هدف خرید', 'قیمت هدف فروش', 'توضیحات', 'عملیات'];
    const labelChecks = Object.fromEntries(
      labelsNeeded.map((label) => {
        const inVisibleText = cellInfo.some((cell) => cell.visible && cell.text.includes(label));
        const inVisiblePseudo = cellInfo.some(
          (cell) => cell.visible && cell.beforeDisplay !== 'none' && cell.beforeContent.includes(label),
        );
        const hasDataAttr = cellInfo.some((cell) => cell.dataLabel.includes(label));
        return [
          label,
          {
            exposed: inVisibleText || inVisiblePseudo,
            inVisibleText,
            inVisiblePseudo,
            hasDataAttr,
          },
        ];
      }),
    );
    const rowRect = firstRow ? firstRow.getBoundingClientRect() : null;
    const actionButtons = firstRow
      ? [...firstRow.querySelectorAll('[data-action="edit-stock"], [data-action="delete-stock"]')].map(
          (button) => {
            const rect = button.getBoundingClientRect();
            return {
              action: button.dataset.action || '',
              left: rect.left,
              top: rect.top,
              right: rect.right,
              bottom: rect.bottom,
              width: rect.width,
              height: rect.height,
            };
          },
        )
      : [];
    const editButton = actionButtons.find((button) => button.action === 'edit-stock') || null;
    const deleteButton = actionButtons.find((button) => button.action === 'delete-stock') || null;
    let actionMetrics = null;
    if (editButton && deleteButton) {
      const verticalOverlap = Math.max(
        0,
        Math.min(editButton.bottom, deleteButton.bottom) - Math.max(editButton.top, deleteButton.top),
      );
      const horizontalOverlap = Math.max(
        0,
        Math.min(editButton.right, deleteButton.right) - Math.max(editButton.left, deleteButton.left),
      );
      const horizontalGap =
        editButton.right <= deleteButton.left
          ? deleteButton.left - editButton.right
          : deleteButton.right <= editButton.left
            ? editButton.left - deleteButton.right
            : 0;
      actionMetrics = {
        verticalOverlap,
        horizontalOverlap,
        horizontalGap,
        sameRow: verticalOverlap > Math.min(editButton.height, deleteButton.height) * 0.5,
        each44:
          editButton.width >= 43.5 &&
          editButton.height >= 43.5 &&
          deleteButton.width >= 43.5 &&
          deleteButton.height >= 43.5,
        edit: { width: editButton.width, height: editButton.height },
        delete: { width: deleteButton.width, height: deleteButton.height },
      };
    }
    return {
      thCount: headers.length,
      tdCount: cells.length,
      rowCount: rows.length,
      headerOverflowCount: headerOverflow.length,
      headerOverflow: headerOverflow.map((metric) => ({
        text: metric.text,
        scrollWidth: metric.scrollWidth,
        clientWidth: metric.clientWidth,
      })),
      headerMetrics,
      docWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
      tableScroll: table ? { clientWidth: table.clientWidth, scrollWidth: table.scrollWidth } : null,
      wrapScroll: wrap ? { clientWidth: wrap.clientWidth, scrollWidth: wrap.scrollWidth } : null,
      rowHeight: rowRect ? rowRect.height : null,
      labels: labelChecks,
      cells: cellInfo,
      actions: actionMetrics,
    };
  });
}

async function measureRadarCards(page) {
  return page.evaluate(() => {
    return [...document.querySelectorAll('.radar-card')].map((card) => {
      const symbol = card.querySelector('.symbol')?.textContent.trim() || '';
      const badges = [...card.querySelectorAll('.badge')].map((badge) =>
        (badge.innerText || badge.textContent || '').trim(),
      );
      const buttons = [...card.querySelectorAll('button')].map((button) => ({
        text: (button.innerText || button.textContent || '').replace(/\s+/g, ' ').trim(),
        action: button.dataset.action || '',
        dataSymbol: button.dataset.symbol || '',
        dataId: button.dataset.id || '',
      }));
      return {
        symbol,
        hasBadge: badges.some((text) => text.includes('در واچ‌لیست')),
        hasEdit: buttons.some((button) => button.text.includes('ویرایش در واچ‌لیست')),
        hasAdd: buttons.some((button) => button.text.includes('افزودن به واچ‌لیست')),
        buttons,
      };
    });
  });
}

async function inspectStockModal(page) {
  return page.evaluate(() => {
    const current = window.__bourseTest.state;
    const modal = current.ui.modal;
    const readValue = (id) => document.getElementById(id)?.value ?? null;
    const toNumber = (value) => {
      const normalized = String(value ?? '')
        .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
        .replace(/[٬,،\s\u200c]/g, '');
      const match = normalized.match(/-?\d+(?:\.\d+)?/);
      return match ? Number(match[0]) : null;
    };
    return {
      modalType: modal?.type ?? null,
      mode: modal?.mode ?? null,
      title: (document.querySelector('#stock-modal-title')?.textContent || '').trim(),
      symbol: readValue('stock-symbol'),
      buy: toNumber(readValue('stock-buy')),
      sale: toNumber(readValue('stock-sale')),
      note: readValue('stock-note') || '',
      peEnabled: Boolean(document.getElementById('pe-enabled')?.checked),
      peDir: readValue('pe-dir'),
      pePct: toNumber(readValue('pe-pct')),
      toastText: (document.querySelector('#toast-root')?.innerText || '').trim(),
    };
  });
}

async function measureToastOverlay(page, width, name) {
  return page.evaluate(
    ({ caseWidth, caseName }) => {
      const toast = document.querySelector('#toast-root .toast');
      const actions = document.querySelector('#modal-root .modal-actions, #sheet-root .sheet-actions');
      const closeButton = document.querySelector(
        '#modal-root .modal-head [data-action="close-modal"], #sheet-root .sheet-head [data-action="close-sheet"]',
      );
      const toastRoot = document.querySelector('#toast-root');
      const overlay = document.querySelector('#modal-root .overlay, #sheet-root .overlay');
      const rectOf = (element) => {
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        return {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        };
      };
      const intersection = (first, second) => {
        if (!first || !second) return null;
        const widthOverlap = Math.max(
          0,
          Math.min(first.right, second.right) - Math.max(first.left, second.left),
        );
        const heightOverlap = Math.max(
          0,
          Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top),
        );
        return widthOverlap * heightOverlap;
      };
      const toastRect = rectOf(toast);
      const actionsRect = rectOf(actions);
      const closeRect = rectOf(closeButton);
      const style = toast ? getComputedStyle(toast) : null;
      return {
        name: caseName,
        width: caseWidth,
        toastRect,
        actionsRect,
        closeRect,
        intersection: intersection(toastRect, actionsRect),
        closeIntersection: intersection(toastRect, closeRect),
        visible: Boolean(
          toast &&
          toastRect &&
          toastRect.width > 0 &&
          toastRect.height > 0 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          Number(style.opacity) > 0,
        ),
        text: (toast?.innerText || '').trim(),
        fontSize: style ? parseFloat(style.fontSize) : 0,
        toastRootZ: toastRoot ? getComputedStyle(toastRoot).zIndex : null,
        overlayZ: overlay ? getComputedStyle(overlay).zIndex : null,
      };
    },
    { caseWidth: width, caseName: name },
  );
}

async function measureQueueHelp(page) {
  return page.evaluate(() => {
    const details = document.querySelector('details.queue-history-help');
    const legacyHelp = details || document.querySelector('.queue-history-help');
    const summary = details ? details.querySelector(':scope > summary') : null;
    const summaryRect = summary ? summary.getBoundingClientRect() : null;
    const helpText = legacyHelp ? legacyHelp.innerText || '' : '';
    const helpFont = legacyHelp ? parseFloat(getComputedStyle(legacyHelp).fontSize) : null;
    const documentHeight = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
    const ctaCards = [...document.querySelectorAll('.stock-card')]
      .map((card) => {
        const cta = card.querySelector('[data-action="start-queue-backfill"]');
        if (!cta) return null;
        const rect = cta.getBoundingClientRect();
        const style = getComputedStyle(cta);
        return {
          symbol: (card.querySelector('.symbol')?.textContent || '').trim(),
          height: rect.height,
          width: rect.width,
          background: style.backgroundColor,
          color: style.color,
          borderColor: style.borderTopColor,
          text: (cta.innerText || '').replace(/\s+/g, ' ').trim(),
          action: cta.dataset.action || '',
          insCode: cta.dataset.insCode || '',
        };
      })
      .filter(Boolean);
    return {
      detailsExists: Boolean(details),
      detailsOpen: details ? details.open : null,
      summaryRectHeight: summaryRect ? summaryRect.height : null,
      summaryText: (summary?.innerText || '').replace(/\s+/g, ' ').trim(),
      helpTextLength: helpText.trim().length,
      helpFont,
      docHeight: documentHeight,
      ctaCards,
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
    };
  });
}

async function measureExpandedHelp(page) {
  return page.evaluate(() => {
    const details = document.querySelector('details.queue-history-help');
    if (!details) return { open: null, minFont: null, textLength: 0, examples: [] };
    const items = [];
    const walker = document.createTreeWalker(details, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const text = (node.nodeValue || '').trim();
      if (text) {
        const parent = node.parentElement;
        if (parent && !parent.closest('summary') && !parent.closest('[hidden], .sr-only')) {
          const style = getComputedStyle(parent);
          if (style.display !== 'none' && style.visibility !== 'hidden') {
            const range = document.createRange();
            range.selectNodeContents(node);
            const rect = parent.getBoundingClientRect();
            const hasTextRect = [...range.getClientRects()].some(
              (item) => item.width > 0.5 && item.height > 0.5,
            );
            if (rect.width > 1 && rect.height > 1 && hasTextRect) {
              items.push({ size: parseFloat(style.fontSize), text: text.slice(0, 40) });
            }
          }
        }
      }
      node = walker.nextNode();
    }
    return {
      open: details.open,
      minFont: items.length ? Math.min(...items.map((item) => item.size)) : null,
      textLength: items.reduce((sum, item) => sum + item.text.length, 0),
      examples: items
        .filter((item) => item.size < 12 - 0.01)
        .slice(0, 3)
        .map((item) => `${item.size}px «${item.text}»`),
    };
  });
}

async function measureConditions(page) {
  return page.evaluate(() => {
    const panels = [...document.querySelectorAll('#view-root .panel')];
    const findPanel = (id, childSelector) =>
      document.getElementById(id) || panels.find((panel) => panel.querySelector(childSelector)) || null;
    const settingsPanel = findPanel('conditions-thresholds', '.settings-list');
    const rulesPanel = findPanel('conditions-rules', '.rules-list');
    const visiblePanel = (panel) => {
      if (!panel) return false;
      const rect = panel.getBoundingClientRect();
      const style = getComputedStyle(panel);
      return (
        rect.width > 1 &&
        rect.height > 1 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        !panel.hidden
      );
    };
    const stickyAncestor = (element) => {
      let cursor = element;
      while (cursor && cursor !== document.documentElement) {
        if (getComputedStyle(cursor).position === 'sticky') return cursor;
        cursor = cursor.parentElement;
      }
      return null;
    };
    const linkInfo = (link) => {
      if (!link) return null;
      const rect = link.getBoundingClientRect();
      const style = getComputedStyle(link);
      link.focus({ preventScroll: true });
      return {
        href: link.getAttribute('href'),
        text: (link.innerText || link.textContent || '').replace(/\s+/g, ' ').trim(),
        width: rect.width,
        height: rect.height,
        top: rect.top,
        tabIndex: link.tabIndex,
        focused: document.activeElement === link,
        tag: link.tagName,
        visible:
          rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden',
      };
    };
    const thresholdsLink = document.querySelector('#view-root a[href="#conditions-thresholds"]');
    const rulesLink = document.querySelector('#view-root a[href="#conditions-rules"]');
    const thresholdsBar = thresholdsLink ? stickyAncestor(thresholdsLink) : null;
    const rulesBar = rulesLink ? stickyAncestor(rulesLink) : null;
    const bar = thresholdsBar || rulesBar;
    const barRect = bar ? bar.getBoundingClientRect() : null;
    const barStyle = bar ? getComputedStyle(bar) : null;
    const viewText = document.querySelector('#view-root')?.innerText || '';
    return {
      settingsPanel: {
        exists: Boolean(settingsPanel),
        id: settingsPanel?.id || '',
        visible: visiblePanel(settingsPanel),
        top: settingsPanel ? settingsPanel.getBoundingClientRect().top : null,
      },
      rulesPanel: {
        exists: Boolean(rulesPanel),
        id: rulesPanel?.id || '',
        visible: visiblePanel(rulesPanel),
        top: rulesPanel ? rulesPanel.getBoundingClientRect().top : null,
      },
      thresholdsLink: linkInfo(thresholdsLink),
      rulesLink: linkInfo(rulesLink),
      bar: bar
        ? {
            height: barRect.height,
            width: barRect.width,
            top: barRect.top,
            bottom: barRect.bottom,
            position: barStyle.position,
            visible:
              barRect.width > 0 &&
              barRect.height > 0 &&
              barStyle.display !== 'none' &&
              barStyle.visibility !== 'hidden',
          }
        : null,
      barOk: Boolean(bar && thresholdsBar === bar && rulesBar === bar),
      settingsCount: document.querySelectorAll('#view-root [data-setting]').length,
      ruleCards: document.querySelectorAll('#view-root .rule-card').length,
      switches: document.querySelectorAll('#view-root [data-action="toggle-rule"]').length,
      textareas: document.querySelectorAll('#view-root textarea').length,
      forbidden: /تلگرام|اکسل|JSON|json|xlsx|ویرایشگر|افزونه/i.test(viewText),
      scrollY: window.scrollY,
      innerHeight: window.innerHeight,
    };
  });
}

async function measureConditionsScroll(page) {
  return page.evaluate(() => {
    const panels = [...document.querySelectorAll('#view-root .panel')];
    const settingsPanel =
      document.getElementById('conditions-thresholds') ||
      panels.find((panel) => panel.querySelector('.settings-list')) ||
      null;
    const rulesPanel =
      document.getElementById('conditions-rules') ||
      panels.find((panel) => panel.querySelector('.rules-list')) ||
      null;
    const visiblePanel = (panel) => {
      if (!panel) return false;
      const rect = panel.getBoundingClientRect();
      const style = getComputedStyle(panel);
      return (
        rect.width > 1 &&
        rect.height > 1 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        !panel.hidden
      );
    };
    return {
      scrollY: window.scrollY,
      settingsTop: settingsPanel ? settingsPanel.getBoundingClientRect().top : null,
      rulesTop: rulesPanel ? rulesPanel.getBoundingClientRect().top : null,
      settingsVisible: visiblePanel(settingsPanel),
      rulesVisible: visiblePanel(rulesPanel),
      innerHeight: window.innerHeight,
    };
  });
}

async function measureFilterGroups(page) {
  return page.evaluate(() => {
    const groups = [...document.querySelectorAll('.filter-group[data-filter-group]')].map((group) => {
      const input = group.querySelector('input[type="checkbox"]');
      const style = getComputedStyle(group);
      const rect = group.getBoundingClientRect();
      return {
        id: group.getAttribute('data-filter-group') || '',
        checked: Boolean(input?.checked),
        hasEnabledClass: group.classList.contains('filter-enabled'),
        className: String(group.className || ''),
        background: style.backgroundColor,
        borderTopColor: style.borderTopColor,
        borderBottomColor: style.borderBottomColor,
        color: style.color,
        boxShadow: style.boxShadow,
        outline: style.outline,
        text: (group.innerText || '').replace(/\s+/g, ' ').trim(),
        visible:
          rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden',
      };
    });
    return {
      groups,
      enabled: groups.find((group) => group.hasEnabledClass || group.checked) || null,
      disabled: groups.find((group) => !group.hasEnabledClass && !group.checked) || null,
      peGap: groups.find((group) => group.id === 'pe_gap') || null,
    };
  });
}

async function measureFilterSheetOverflow(page) {
  return page.evaluate(() => {
    const sheet = document.querySelector('#sheet-root .sheet');
    const body = sheet ? sheet.querySelector('.sheet-body') : null;
    const rect = sheet ? sheet.getBoundingClientRect() : null;
    return {
      docWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
      sheetRect: rect ? { left: rect.left, right: rect.right, width: rect.width, height: rect.height } : null,
      sheetScrollWidth: sheet ? sheet.scrollWidth : null,
      sheetClientWidth: sheet ? sheet.clientWidth : null,
      bodyScrollWidth: body ? body.scrollWidth : null,
      bodyClientWidth: body ? body.clientWidth : null,
    };
  });
}

async function measureCopyButton(page) {
  return page.evaluate(() => {
    const button = document.querySelector('[data-action="copy-diagnostics"]');
    if (!button) return { exists: false };
    const svg = button.querySelector('svg');
    const html = svg ? svg.innerHTML : '';
    const shapes = svg ? [...svg.querySelectorAll('path, rect, circle, polyline, line, polygon')] : [];
    const checkSignatures = ['M20 6L9 17l-5-5', 'M8.5 12.5l2.5 2.5 4.5-5'];
    return {
      exists: true,
      text: (button.innerText || '').replace(/\s+/g, ' ').trim(),
      svgExists: Boolean(svg),
      shapeCount: shapes.length,
      hasRect: Boolean(svg?.querySelector('rect')),
      html: html.slice(0, 240),
      isCheck: checkSignatures.some((signature) => html.includes(signature)),
    };
  });
}

async function auditTypography(page) {
  return page.evaluate(() => {
    const bannedSelector = '.sr-only, [hidden], script, style, noscript, template';
    const clippedByStyle = (style) =>
      style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clipPath === 'inset(50%)';
    const items = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const raw = node.nodeValue || '';
      if (raw.trim()) {
        const parent = node.parentElement;
        if (parent && !parent.closest(bannedSelector)) {
          const style = getComputedStyle(parent);
          if (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            style.visibility !== 'collapse' &&
            Number(style.opacity) !== 0 &&
            !clippedByStyle(style)
          ) {
            const range = document.createRange();
            range.selectNodeContents(node);
            const textRects = [...range.getClientRects()].filter(
              (rect) => rect.width > 0.5 && rect.height > 0.5,
            );
            const parentRect = parent.getBoundingClientRect();
            if (textRects.length > 0 && parentRect.width >= 1 && parentRect.height >= 1) {
              const interactiveElement = parent.closest(
                'button, a[href], [role="button"], label.check-row, .filter-toggle',
              );
              const bottomNav = Boolean(parent.closest('.bottom-nav'));
              const bodyCopy = parent.closest(
                '.alert-message, .rule-card p, .setting-row p, .field-hint, .form-hint, .modal-note, .storage-note, .queue-history-help, .notice, .empty-state p, .page-heading p, .radar-hint, .modal-head p, .sheet-head p, .diag-guide li, .diag-result p, .diag-hint, .check-text small, .queue-history-line, .queue-change-line, .confirm-text, .backup-panel-text span, .storage-note span',
              );
              items.push({
                size: parseFloat(style.fontSize),
                text: raw.trim().replace(/\s+/g, ' ').slice(0, 48),
                interactive: Boolean(interactiveElement) && !bottomNav,
                bodyCopy: Boolean(bodyCopy),
                tableHeader: Boolean(parent.closest('.manage-table thead th')),
                radarMetric: Boolean(parent.closest('.radar-metric .label')),
              });
            }
          }
        }
      }
      node = walker.nextNode();
    }
    const examples = (list) => [...new Set(list.map((item) => `${item.size}px «${item.text}»`))].slice(0, 3);
    const minimumSize = (list) => (list.length ? Math.min(...list.map((item) => item.size)) : null);
    const small = items.filter((item) => item.size < 11 - 0.01);
    const interactiveSmall = items.filter((item) => item.interactive && item.size < 12 - 0.01);
    const bodyCopySmall = items.filter((item) => item.bodyCopy && item.size < 12 - 0.01);
    const tableHeaders = items.filter((item) => item.tableHeader);
    const tableHeaderSmall = tableHeaders.filter((item) => item.size < 11 - 0.01);
    const radarMetrics = items.filter((item) => item.radarMetric);
    const radarMetricSmall = radarMetrics.filter((item) => item.size < 11 - 0.01);
    return {
      totalTextNodes: items.length,
      smallCount: small.length,
      smallMin: minimumSize(small),
      smallExamples: examples(small),
      interactiveBelow12Count: interactiveSmall.length,
      interactiveExamples: examples(interactiveSmall),
      bodyCopyBelow12Count: bodyCopySmall.length,
      bodyCopyMin: minimumSize(bodyCopySmall),
      bodyCopyExamples: examples(bodyCopySmall),
      tableHeaderPresent: tableHeaders.length > 0,
      tableHeaderMin: minimumSize(tableHeaders),
      tableHeaderBelow11Count: tableHeaderSmall.length,
      radarMetricPresent: radarMetrics.length > 0,
      radarMetricMin: minimumSize(radarMetrics),
      radarMetricBelow11Count: radarMetricSmall.length,
    };
  });
}

export default {
  name: 'ui-refinement',
  timeoutMs: 240000,
  state: { overview: 'open', dailyMode: 'complete' },
  async run(ctx) {
    const { page } = ctx;
    const failures = [];
    const flowErrors = [];
    const toastCases = [];
    let dailyHeight390 = null;

    const check = (id, condition, detail) => {
      if (condition) ctx.pass(id, detail);
      else failures.push(`${id} — ${detail}`);
    };

    const attempt = async (label, fn) => {
      try {
        return await fn();
      } catch (error) {
        flowErrors.push(`${label}: ${error?.message || String(error)}`);
        console.error(`  UI-REFINEMENT step failed: ${label}: ${error?.message || String(error)}`);
        return null;
      }
    };

    await ctx.gotoApp();
    await ctx.waitIdle({ requireDerived: true });
    await waitForToastsClear(page);

    // ------------------------------------------------------------------
    // Empty watchlist states at 390x844
    // ------------------------------------------------------------------
    await attempt('empty state captures', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await ctx.nav('daily');
      await page.waitForSelector('.empty-state');
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await snap(page, 'ui-empty-daily-390');

      await ctx.nav('manage');
      await page.waitForSelector('.empty-state');
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await snap(page, 'ui-empty-manage-390');

      await ctx.nav('radar');
      await page.waitForSelector('.radar-card');
      await ctx.waitIdle({ requireDerived: true });
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await snap(page, 'ui-empty-radar-390');
    });

    // ------------------------------------------------------------------
    // Seed deterministic 4-stock watchlist through the UI
    // ------------------------------------------------------------------
    const stockSpecs = [
      {
        symbol: 'فولاد',
        buy: 5800,
        sale: 6350,
        note: 'یادداشت آزمایشی',
        pe: { dir: 'expensive', pct: 10 },
      },
      { symbol: 'فملی', buy: 11400, sale: 12400, note: 'تارگت خرید و فروش فملی' },
      { symbol: 'خساپا', buy: 2000, sale: 2250, note: 'پیگیری صف فروش' },
      { symbol: 'خودرو' },
    ];
    for (const spec of stockSpecs) {
      await attempt(`seed ${spec.symbol}`, async () => {
        await seedStock(ctx, spec);
      });
      if ((await page.locator('#modal-root .modal').count()) > 0) {
        await attempt(`close modal after ${spec.symbol} seed failure`, () => clearOverlays(page));
      }
    }
    if (flowErrors.length === 0) {
      await attempt('settle watchlist after seeding', async () => {
        await ctx.waitIdle({ requireDerived: true });
        await waitForToastsClear(page);
      });
      const seeded = await page.evaluate(() => {
        const current = window.__bourseTest.state;
        return {
          count: current.watchlist.length,
          rows: current.watchlist.map((row) => ({
            symbol: row.symbol,
            buy: row.buy_price,
            sale: row.sale_price,
            note: row.note || '',
            peDir: row.pe_cond_dir,
            pePct: row.pe_cond_pct,
          })),
        };
      });
      check(
        'setup: 4-stock watchlist seeded through UI',
        seeded.count === 4 &&
          seeded.rows.some(
            (row) =>
              row.symbol === 'فولاد' && row.buy === 5800 && row.sale === 6350 && row.peDir === 'expensive',
          ) &&
          seeded.rows.some((row) => row.symbol === 'خودرو' && !row.buy && !row.sale),
        JSON.stringify(seeded),
      );
    } else {
      failures.push(`setup: seeding interrupted before completion — ${flowErrors.join(' | ')}`);
    }

    // ------------------------------------------------------------------
    // Populated 390x844 captures
    // ------------------------------------------------------------------
    await attempt('daily 390 captures', async () => {
      await ctx.nav('daily');
      await page.waitForFunction(() => document.querySelectorAll('.stock-card').length === 4);
      await ctx.waitIdle({ requireDerived: true });
      await waitForToastsClear(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await snap(page, 'ui-daily-390');
      await snap(page, 'ui-daily-390-full', { fullPage: true });
      await snapLocator(page.locator('.app-header').first(), 'ui-el-header-390');
      await snapLocator(page.locator('.summary-grid').first(), 'ui-el-summary-390');
      await snapLocator(page.locator('.alert-card').first(), 'ui-el-alert-card-390');
      await snapLocator(stockCardLocator(page, 'فولاد'), 'ui-el-stock-card-390');
      await snapLocator(page.locator('.queue-history-help').first(), 'ui-el-queue-help-390');
      await snapLocator(page.locator('#app-footer').first(), 'ui-el-footer-390');
      await page.setViewportSize({ width: 760, height: 844 });
      await page.waitForTimeout(200);
      await page.evaluate(() => window.scrollTo(0, 0));
      await snap(page, 'ui-daily-760');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(150);
      await page.evaluate(() => window.scrollTo(0, 0));
    });

    await attempt('radar 390 captures', async () => {
      await ctx.nav('radar');
      await page.waitForSelector('.radar-card');
      await ctx.waitIdle({ requireDerived: true });
      await waitForToastsClear(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await snap(page, 'ui-radar-390');
      await snapLocator(radarCardLocator(page, 'فولاد'), 'ui-el-radar-card-watched-390');
      await snapLocator(radarCardLocator(page, 'کگل'), 'ui-el-radar-card-unwatched-390');
      await page.evaluate(() => window.scrollTo(0, 0));
    });

    await attempt('manage 390 captures', async () => {
      await ctx.nav('manage');
      await page.waitForSelector('.manage-table');
      await waitForToastsClear(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await snap(page, 'ui-manage-390');
      await snapLocator(page.locator('.manage-table-wrap').first(), 'ui-el-manage-table-390');
      await page.evaluate(() => window.scrollTo(0, 0));
    });

    await attempt('conditions 390 captures', async () => {
      await ctx.nav('conditions');
      await page.waitForSelector('.settings-list');
      await waitForToastsClear(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await snap(page, 'ui-conditions-390');

      const rulesLink = page.locator('#view-root a[href="#conditions-rules"]').first();
      if ((await page.locator('#view-root a[href="#conditions-rules"]').count()) > 0) {
        await rulesLink.click();
      } else if ((await page.locator('#view-root .rules-list').count()) > 0) {
        await page
          .locator('#view-root .rules-list')
          .first()
          .evaluate((element) => element.closest('.panel')?.scrollIntoView({ block: 'start' }));
      }
      await page.waitForTimeout(400);
      await snap(page, 'ui-conditions-rules-390');
      await page.evaluate(() => window.scrollTo(0, 0));
    });

    // ------------------------------------------------------------------
    // Overlay captures at 390x844 (settled normal states first)
    // ------------------------------------------------------------------
    await attempt('add modal 390 capture', async () => {
      await clearOverlays(page);
      await ctx.nav('manage');
      await page.waitForSelector('.manage-table');
      await waitForToastsClear(page);
      await page.click('.page-heading [data-action="add-stock"]');
      await page.waitForSelector('#modal-root .modal');
      await settle(page);
      await snap(page, 'ui-add-modal-390');
    });
    await clearOverlays(page);

    await attempt('edit modal 390 capture', async () => {
      await ctx.nav('manage');
      await page.waitForSelector('.manage-table');
      await waitForToastsClear(page);
      await page.click('.manage-table [data-action="edit-stock"]');
      await page.waitForSelector('#modal-root .modal');
      await settle(page);
      await snap(page, 'ui-edit-modal-390');
    });
    await clearOverlays(page);

    await attempt('filter sheet 390 captures', async () => {
      await ctx.nav('radar');
      await page.waitForSelector('.radar-card');
      await waitForToastsClear(page);
      await page.click('.page-heading [data-action="open-radar-filter"]');
      await page.waitForSelector('#sheet-root .sheet');
      await settle(page);
      await snap(page, 'ui-filter-sheet-390');
      await page.check('#f-pe_gap-enabled');
      await page.waitForTimeout(250);
      await snap(page, 'ui-filter-sheet-enabled-390');
    });
    await clearOverlays(page);

    await attempt('diagnostics 390 captures', async () => {
      await ctx.nav('conditions');
      await page.waitForSelector('.settings-list');
      await waitForToastsClear(page);
      await page.click('.diagnostic-card [data-action="open-diagnostics"]');
      await page.waitForSelector('#modal-root .modal');
      await page.waitForFunction(() => window.__bourseTest.state.ui.diag?.status === 'done', null, {
        timeout: 20000,
        polling: 100,
      });
      await page.waitForSelector('[data-action="copy-diagnostics"]');
      await settle(page);
      await snap(page, 'ui-diagnostics-390');

      await page.click('[data-action="copy-diagnostics"]');
      await waitForToastVisible(page, 'کپی');
      await settle(page);
      await snap(page, 'ui-diagnostics-copy-toast-390');
      toastCases.push(await measureToastOverlay(page, 390, 'ui-diagnostics-copy-toast-390'));
    });
    await clearOverlays(page);

    await attempt('edit save toast 390 capture', async () => {
      await ctx.nav('manage');
      await page.waitForSelector('.manage-table');
      await waitForToastsClear(page);
      await page.click('.manage-table [data-action="edit-stock"]');
      await page.waitForSelector('#modal-root .modal');
      await page.click('#stock-form button[type="submit"]');
      await page.waitForSelector('#modal-root .modal', { state: 'detached' });
      await waitForToastVisible(page, 'ویرایش');
      await page.click('.manage-table [data-action="edit-stock"]');
      await page.waitForSelector('#modal-root .modal');
      await settle(page);
      await snap(page, 'ui-edit-save-toast-390');
      toastCases.push(await measureToastOverlay(page, 390, 'ui-edit-save-toast-390'));
    });
    await clearOverlays(page);

    await attempt('filter sheet toast 390 capture', async () => {
      await ctx.nav('conditions');
      await page.waitForSelector('.settings-list');
      const ruleToggle = '[data-action="toggle-rule"][data-rule-id="near_buy_above"]';
      await page.click(ruleToggle);
      await page.waitForFunction(() => window.__bourseTest.state.toggles.near_buy_above === false);
      await page.click(ruleToggle);
      await page.waitForFunction(() => window.__bourseTest.state.toggles.near_buy_above === true);
      await waitForToastVisible(page, 'قاعده فعال شد');
      await ctx.nav('radar');
      await page.waitForSelector('.radar-card');
      await page.click('.page-heading [data-action="open-radar-filter"]');
      await page.waitForSelector('#sheet-root .sheet');
      await settle(page);
      await snap(page, 'ui-filter-sheet-toast-390');
      toastCases.push(await measureToastOverlay(page, 390, 'ui-filter-sheet-toast-390'));
    });
    await clearOverlays(page);
    await waitForToastsClear(page);

    // ------------------------------------------------------------------
    // Desktop 1180x900 captures
    // ------------------------------------------------------------------
    await page.setViewportSize({ width: 1180, height: 900 });
    await page.waitForTimeout(150);

    await attempt('daily 1180 capture', async () => {
      await ctx.nav('daily');
      await page.waitForFunction(() => document.querySelectorAll('.stock-card').length === 4);
      await ctx.waitIdle({ requireDerived: true });
      await waitForToastsClear(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await snap(page, 'ui-daily-1180');
    });

    await attempt('manage 1180 capture', async () => {
      await ctx.nav('manage');
      await page.waitForSelector('.manage-table');
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await snap(page, 'ui-manage-1180');
    });

    await attempt('radar 1180 capture', async () => {
      await ctx.nav('radar');
      await page.waitForSelector('.radar-card');
      await ctx.waitIdle({ requireDerived: true });
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await snap(page, 'ui-radar-1180');
    });

    await attempt('conditions 1180 capture', async () => {
      await ctx.nav('conditions');
      await page.waitForSelector('.settings-list');
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await snap(page, 'ui-conditions-1180');
    });

    await attempt('add modal 1180 capture', async () => {
      await clearOverlays(page);
      await ctx.nav('manage');
      await page.waitForSelector('.manage-table');
      await waitForToastsClear(page);
      await page.click('.page-heading [data-action="add-stock"]');
      await page.waitForSelector('#modal-root .modal');
      await settle(page);
      await snap(page, 'ui-add-modal-1180');
    });
    await clearOverlays(page);

    await attempt('edit modal + save toast 1180 captures', async () => {
      await ctx.nav('manage');
      await page.waitForSelector('.manage-table');
      await waitForToastsClear(page);
      await page.click('.manage-table [data-action="edit-stock"]');
      await page.waitForSelector('#modal-root .modal');
      await settle(page);
      await snap(page, 'ui-edit-modal-1180');
      await page.click('#stock-form button[type="submit"]');
      await page.waitForSelector('#modal-root .modal', { state: 'detached' });
      await waitForToastVisible(page, 'ویرایش');
      await page.click('.manage-table [data-action="edit-stock"]');
      await page.waitForSelector('#modal-root .modal');
      await settle(page);
      await snap(page, 'ui-edit-save-toast-1180');
      toastCases.push(await measureToastOverlay(page, 1180, 'ui-edit-save-toast-1180'));
    });
    await clearOverlays(page);
    await waitForToastsClear(page);

    await attempt('filter sheet 1180 capture', async () => {
      await ctx.nav('radar');
      await page.waitForSelector('.radar-card');
      await page.click('.page-heading [data-action="open-radar-filter"]');
      await page.waitForSelector('#sheet-root .sheet');
      await settle(page);
      await snap(page, 'ui-filter-sheet-1180');
    });
    await clearOverlays(page);

    await attempt('diagnostics 1180 captures', async () => {
      await ctx.nav('conditions');
      await page.waitForSelector('.settings-list');
      await waitForToastsClear(page);
      await page.click('.diagnostic-card [data-action="open-diagnostics"]');
      await page.waitForSelector('#modal-root .modal');
      await page.waitForFunction(() => window.__bourseTest.state.ui.diag?.status === 'done', null, {
        timeout: 20000,
        polling: 100,
      });
      await page.waitForSelector('[data-action="copy-diagnostics"]');
      await settle(page);
      await snap(page, 'ui-diagnostics-1180');
      await page.click('[data-action="copy-diagnostics"]');
      await waitForToastVisible(page, 'کپی');
      await settle(page);
      await snap(page, 'ui-diagnostics-copy-toast-1180');
      toastCases.push(await measureToastOverlay(page, 1180, 'ui-diagnostics-copy-toast-1180'));
    });
    await clearOverlays(page);

    await attempt('filter sheet toast 1180 capture', async () => {
      await ctx.nav('conditions');
      await page.waitForSelector('.settings-list');
      const ruleToggle = '[data-action="toggle-rule"][data-rule-id="near_buy_above"]';
      await page.click(ruleToggle);
      await page.waitForFunction(() => window.__bourseTest.state.toggles.near_buy_above === false);
      await page.click(ruleToggle);
      await page.waitForFunction(() => window.__bourseTest.state.toggles.near_buy_above === true);
      await waitForToastVisible(page, 'قاعده فعال شد');
      await ctx.nav('radar');
      await page.waitForSelector('.radar-card');
      await page.click('.page-heading [data-action="open-radar-filter"]');
      await page.waitForSelector('#sheet-root .sheet');
      await settle(page);
      await snap(page, 'ui-filter-sheet-toast-1180');
      toastCases.push(await measureToastOverlay(page, 1180, 'ui-filter-sheet-toast-1180'));
    });
    await clearOverlays(page);
    await waitForToastsClear(page);

    // ------------------------------------------------------------------
    // Guardrails: U1 header contrast (390 and 1180)
    // ------------------------------------------------------------------
    for (const width of [390, 1180]) {
      await attempt(`U1 header guardrail @${width}`, async () => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await page.waitForSelector('#app-header .header-btn');
        const metrics = await measureHeader(page);
        const buttonsOk = metrics.buttons.length >= 2;
        const allWhite = buttonsOk && metrics.buttons.every((button) => button.whiteish);
        const allBackground = buttonsOk && metrics.buttons.every((button) => button.bgOpaqueEnough);
        const allContrast = buttonsOk && metrics.buttons.every((button) => button.contrast >= 3);
        const allIcons = buttonsOk && metrics.buttons.every((button) => button.iconVisible);
        const summary = metrics.buttons.map((button) => ({
          action: button.action,
          color: button.color,
          background: button.background,
          contrast: round(button.contrast, 2),
          whiteish: button.whiteish,
          bgAlpha: button.bgAlpha,
          iconVisible: button.iconVisible,
        }));
        check(
          `U1 header action icon contrast @${width}`,
          allWhite && allBackground && allContrast && allIcons,
          `buttons=${JSON.stringify(summary)} headerBg=${JSON.stringify(metrics.headerBg)}`,
        );
      });
    }

    // ------------------------------------------------------------------
    // Guardrails: U2 daily summary consolidation @390 populated
    // ------------------------------------------------------------------
    await attempt('U2 summary guardrail', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await ctx.nav('daily');
      await page.waitForSelector('.stock-card');
      await page.waitForSelector('.summary-grid');
      await waitForToastsClear(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(200);
      const metrics = await measureSummary(page);
      check(
        'U2 daily summary 4 tiles & alert above fold @390',
        metrics.tileCount === 4 &&
          metrics.gridHeight !== null &&
          metrics.gridHeight <= 190 &&
          metrics.alertTop !== null &&
          metrics.alertTop <= 430 &&
          metrics.countsPresent &&
          metrics.missingTokens.length === 0 &&
          metrics.missingCountValues.length === 0 &&
          metrics.headGrouped &&
          metrics.hasTotal === false &&
          metrics.rows === 2 &&
          metrics.cols === 2,
        JSON.stringify({
          tileCount: metrics.tileCount,
          gridHeight: round(metrics.gridHeight, 1),
          alertTop: round(metrics.alertTop, 1),
          alertKind: metrics.alertKind,
          countsPresent: metrics.countsPresent,
          missingTokens: metrics.missingTokens,
          missingCountValues: metrics.missingCountValues,
          headGrouped: metrics.headGrouped,
          hasTotal: metrics.hasTotal,
          rows: metrics.rows,
          cols: metrics.cols,
          counts: metrics.counts,
        }),
      );

      await page.setViewportSize({ width: 760, height: 844 });
      await page.waitForTimeout(150);
      const medium = await measureSummary(page);
      check(
        'U2 summary split into 2 rows below 800px @760',
        medium.tileCount === 4 && medium.rows === 2 && medium.cols === 2,
        JSON.stringify({ width: 760, tileCount: medium.tileCount, rows: medium.rows, cols: medium.cols }),
      );

      await page.setViewportSize({ width: 800, height: 844 });
      await page.waitForTimeout(150);
      const wide = await measureSummary(page);
      check(
        'U2 summary 4 columns at 800px+ @800',
        wide.tileCount === 4 && wide.rows === 1 && wide.cols === 4,
        JSON.stringify({ width: 800, tileCount: wide.tileCount, rows: wide.rows, cols: wide.cols }),
      );
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(150);
    });

    // ------------------------------------------------------------------
    // Guardrails: U4 manage responsive rows
    // ------------------------------------------------------------------
    for (const width of [390, 360, 1180]) {
      await attempt(`U4 manage guardrail @${width}`, async () => {
        await page.setViewportSize({ width, height: width === 1180 ? 900 : 844 });
        await ctx.nav('manage');
        await page.waitForSelector('.manage-table');
        await page.waitForTimeout(150);
        const metrics = await measureManage(page);
        const baseOk = metrics.thCount === 5 && metrics.tdCount === 5 && metrics.headerOverflowCount === 0;
        if (width === 1180) {
          const actionsOk =
            metrics.actions?.sameRow === true &&
            metrics.actions?.horizontalOverlap <= 0.5 &&
            metrics.actions?.each44 === true;
          const rowHeightOk = metrics.rowHeight !== null && metrics.rowHeight <= 84;
          check(
            `U4 manage desktop table @${width}`,
            baseOk && actionsOk && rowHeightOk,
            JSON.stringify({
              thCount: metrics.thCount,
              tdCount: metrics.tdCount,
              headerOverflowCount: metrics.headerOverflowCount,
              headerOverflow: metrics.headerOverflow,
              rowHeight: round(metrics.rowHeight, 1),
              actions: metrics.actions,
              docWidth: metrics.docWidth,
              innerWidth: metrics.innerWidth,
            }),
          );
        } else {
          const labelsOk = ['قیمت هدف خرید', 'قیمت هدف فروش', 'توضیحات', 'عملیات'].every(
            (label) => metrics.labels[label]?.exposed,
          );
          const overflowOk =
            metrics.docWidth <= width + 1 &&
            metrics.bodyWidth <= width + 1 &&
            (!metrics.wrapScroll || metrics.wrapScroll.scrollWidth <= metrics.wrapScroll.clientWidth + 1) &&
            (!metrics.tableScroll || metrics.tableScroll.scrollWidth <= metrics.tableScroll.clientWidth + 1);
          const actionsOk =
            metrics.actions?.sameRow === true &&
            metrics.actions?.each44 === true &&
            (metrics.actions?.horizontalOverlap ?? 1) <= 0.5 &&
            metrics.actions?.horizontalGap >= 0 &&
            metrics.actions?.horizontalGap <= 24;
          check(
            `U4 manage mobile rows/labels/actions @${width}`,
            baseOk && labelsOk && overflowOk && actionsOk,
            JSON.stringify({
              thCount: metrics.thCount,
              tdCount: metrics.tdCount,
              headerOverflowCount: metrics.headerOverflowCount,
              headerOverflow: metrics.headerOverflow,
              labels: metrics.labels,
              actions: metrics.actions,
              rowHeight: round(metrics.rowHeight, 1),
              docWidth: metrics.docWidth,
              bodyWidth: metrics.bodyWidth,
              innerWidth: metrics.innerWidth,
              tableScroll: metrics.tableScroll,
              wrapScroll: metrics.wrapScroll,
            }),
          );
        }
      });
    }

    // ------------------------------------------------------------------
    // Guardrails: U5 radar watched-stock edit action
    // ------------------------------------------------------------------
    await attempt('U5 radar actions guardrail', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await ctx.nav('radar');
      await page.waitForSelector('.radar-card');
      await ctx.waitIdle({ requireDerived: true });
      await waitForToastsClear(page);
      const cards = await measureRadarCards(page);
      const watchedSymbols = ['فولاد', 'فملی', 'خساپا', 'خودرو'];
      const cardIssues = [];
      for (const card of cards) {
        const shouldWatch = watchedSymbols.includes(card.symbol);
        if (shouldWatch) {
          if (!card.hasBadge || !card.hasEdit || card.hasAdd) {
            cardIssues.push(
              `${card.symbol}: badge=${card.hasBadge}, edit=${card.hasEdit}, add=${card.hasAdd}`,
            );
          }
        } else if (card.hasBadge || card.hasEdit || !card.hasAdd) {
          cardIssues.push(`${card.symbol}: badge=${card.hasBadge}, edit=${card.hasEdit}, add=${card.hasAdd}`);
        }
        if (card.hasEdit && card.hasAdd) cardIssues.push(`${card.symbol}: shows both edit and add`);
      }
      const missingWatched = watchedSymbols.filter((symbol) => !cards.some((card) => card.symbol === symbol));
      check(
        'U5 radar watched cards show badge + edit (not add), unwatched show add',
        cards.length > 0 && missingWatched.length === 0 && cardIssues.length === 0,
        `cards=${cards.length}, missingWatched=${JSON.stringify(missingWatched)}, issues=${JSON.stringify(cardIssues.slice(0, 6))}`,
      );

      const watchedCard = radarCardLocator(page, 'فولاد');
      const watchEditButton = watchedCard.locator('button', { hasText: 'ویرایش در واچ‌لیست' });
      if ((await watchEditButton.count()) > 0) {
        await attempt('U5 watched edit click', async () => {
          await watchEditButton.first().click();
          await page.waitForSelector('#modal-root .modal');
          await page.waitForTimeout(120);
          const info = await inspectStockModal(page);
          check(
            'U5 watched edit opens prefilled edit modal without duplicate toast',
            info.modalType === 'stockForm' &&
              info.mode === 'edit' &&
              info.title.includes('ویرایش') &&
              info.symbol === 'فولاد' &&
              info.buy === 5800 &&
              info.sale === 6350 &&
              info.note.includes('یادداشت آزمایشی') &&
              info.peEnabled === true &&
              info.peDir === 'expensive' &&
              info.pePct === 10 &&
              !/قبل|از قبل|ویرایش باز شد/.test(info.toastText),
            JSON.stringify(info),
          );
        });
      } else {
        failures.push(
          'U5 watched edit opens prefilled edit modal without duplicate toast — button «ویرایش در واچ‌لیست» missing in فولاد radar card',
        );
      }
      await clearOverlays(page);

      const unwatchedCard = radarCardLocator(page, 'کگل');
      const addFromRadarButton = unwatchedCard.locator('button', {
        hasText: 'افزودن به واچ‌لیست',
      });
      if ((await addFromRadarButton.count()) > 0) {
        await attempt('U5 unwatched add click', async () => {
          await addFromRadarButton.first().click();
          await page.waitForSelector('#modal-root .modal');
          await page.waitForTimeout(100);
          const info = await inspectStockModal(page);
          await clearOverlays(page);
          check(
            'U5 unwatched add opens add modal prefilled with symbol',
            info.modalType === 'stockForm' &&
              info.mode === 'add' &&
              info.title.includes('افزودن') &&
              info.symbol === 'کگل',
            JSON.stringify(info),
          );
        });
      } else {
        failures.push(
          'U5 unwatched add opens add modal prefilled with symbol — add button missing in کگل radar card',
        );
      }
      await clearOverlays(page);
      const watchlistCount = await page.evaluate(() => window.__bourseTest.state.watchlist.length);
      check(
        'U5 watchlist unchanged after radar edit/add interactions',
        watchlistCount === 4,
        `watchlist=${watchlistCount}`,
      );
    });

    // ------------------------------------------------------------------
    // Guardrails: U6 toast clearance over overlay actions
    // ------------------------------------------------------------------
    await attempt('U6 toast overlay guardrail', async () => {
      const badCases = toastCases.filter(
        (item) =>
          !item ||
          item.intersection === null ||
          item.closeIntersection === null ||
          item.intersection >= 1 ||
          item.closeIntersection >= 1 ||
          !item.visible ||
          !item.text ||
          item.fontSize < 11 - 0.01,
      );
      const summary = toastCases.map((item) => ({
        name: item.name,
        width: item.width,
        intersection: round(item.intersection, 1),
        closeIntersection: round(item.closeIntersection, 1),
        toastBottom: round(item.toastRect?.bottom, 1),
        actionsTop: round(item.actionsRect?.top, 1),
        closeTop: round(item.closeRect?.top, 1),
        visible: item.visible,
        fontSize: item.fontSize,
        text: item.text,
      }));
      check(
        'U6 toast does not cover modal/sheet actions or close button @390/1180',
        toastCases.length >= 6 && badCases.length === 0,
        `cases=${JSON.stringify(summary)}`,
      );
    });

    // ------------------------------------------------------------------
    // Guardrails: U7 collapsible queue help + backfill CTA hierarchy
    // ------------------------------------------------------------------
    await attempt('U7 queue help guardrail', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await ctx.nav('daily');
      await page.waitForSelector('.stock-card');
      await waitForToastsClear(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(150);
      const metrics = await measureQueueHelp(page);
      dailyHeight390 = metrics.docHeight;
      check(
        'U7 queue help is details.queue-history-help collapsed with >=44px summary',
        metrics.detailsExists &&
          metrics.detailsOpen === false &&
          metrics.summaryRectHeight !== null &&
          metrics.summaryRectHeight >= 43.5 &&
          /تاریخچه/.test(metrics.summaryText),
        JSON.stringify({
          detailsExists: metrics.detailsExists,
          detailsOpen: metrics.detailsOpen,
          summaryHeight: round(metrics.summaryRectHeight, 1),
          summaryText: metrics.summaryText.slice(0, 90),
          legacyHelpFont: metrics.helpFont,
        }),
      );
      if (metrics.detailsExists) {
        await attempt('U7 expand queue help click', async () => {
          await page.click('details.queue-history-help > summary');
          await page.waitForTimeout(180);
          const expanded = await measureExpandedHelp(page);
          check(
            'U7 queue help expands with readable >=12px content',
            expanded.open === true &&
              expanded.textLength > 0 &&
              expanded.minFont !== null &&
              expanded.minFont >= 12 - 0.01,
            JSON.stringify(expanded),
          );
          if ((await page.locator('details.queue-history-help').count()) > 0) {
            await page.click('details.queue-history-help > summary').catch(() => {});
            await page.waitForTimeout(100);
          }
        });
      } else {
        failures.push(
          'U7 queue help expands with readable >=12px content — details.queue-history-help missing',
        );
      }
      check(
        'U7 populated daily document height @390 meets collapsed-help target',
        metrics.docHeight <= DAILY_HEIGHT_TARGET_390,
        `scrollHeight=${metrics.docHeight}, target<=${DAILY_HEIGHT_TARGET_390}, baselineMeasured=${dailyHeight390}`,
      );

      const ctaCard = metrics.ctaCards.find((card) => card.symbol === 'خودرو') || metrics.ctaCards[0] || null;
      const ctaBg = parseRgb(ctaCard?.background);
      const solidAccent = Boolean(
        ctaBg &&
        ctaBg.a > 0.5 &&
        Math.abs(ctaBg.r - ACCENT_RGB.r) <= 12 &&
        Math.abs(ctaBg.g - ACCENT_RGB.g) <= 12 &&
        Math.abs(ctaBg.b - ACCENT_RGB.b) <= 12,
      );
      check(
        'U7 backfill CTA present, >=44px, secondary styling (not solid accent)',
        Boolean(ctaCard) &&
          ctaCard.action === 'start-queue-backfill' &&
          ctaCard.height >= 43.5 &&
          ctaCard.text.length > 0 &&
          !solidAccent,
        JSON.stringify({
          symbol: ctaCard?.symbol,
          height: round(ctaCard?.height, 1),
          background: ctaCard?.background,
          color: ctaCard?.color,
          border: ctaCard?.borderColor,
          solidAccent,
          text: ctaCard?.text?.slice(0, 90),
          availableCards: metrics.ctaCards.map((card) => card.symbol),
        }),
      );
    });

    // ------------------------------------------------------------------
    // Guardrails: U8 conditions quick-jump navigation
    // ------------------------------------------------------------------
    await attempt('U8 conditions guardrail', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await ctx.nav('conditions');
      await page.waitForSelector('.settings-list');
      await waitForToastsClear(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(200);
      const metrics = await measureConditions(page);
      check(
        'U8 existing conditions invariants (11 settings, 12 rules/switches, no textarea, no forbidden copy)',
        metrics.settingsCount === 11 &&
          metrics.ruleCards === 12 &&
          metrics.switches === 12 &&
          metrics.textareas === 0 &&
          !metrics.forbidden,
        JSON.stringify({
          settings: metrics.settingsCount,
          rules: metrics.ruleCards,
          switches: metrics.switches,
          textareas: metrics.textareas,
          forbidden: metrics.forbidden,
        }),
      );
      const linksOk = Boolean(
        metrics.rulesLink &&
        metrics.thresholdsLink &&
        metrics.rulesLink.visible &&
        metrics.thresholdsLink.visible &&
        metrics.rulesLink.height >= 43.5 &&
        metrics.thresholdsLink.height >= 43.5 &&
        metrics.rulesLink.tabIndex >= 0 &&
        metrics.thresholdsLink.tabIndex >= 0 &&
        metrics.rulesLink.focused &&
        metrics.thresholdsLink.focused &&
        /قواعد/.test(metrics.rulesLink.text) &&
        /آستانه/.test(metrics.thresholdsLink.text),
      );
      const barOk = Boolean(
        metrics.bar &&
        metrics.barOk &&
        metrics.bar.position === 'sticky' &&
        metrics.bar.height <= 56 + 0.5 &&
        metrics.bar.visible &&
        metrics.bar.top >= -2 &&
        metrics.bar.top <= 844 * 0.5,
      );
      const panelsOk =
        metrics.settingsPanel.exists &&
        metrics.settingsPanel.visible &&
        metrics.rulesPanel.exists &&
        metrics.rulesPanel.visible;
      check(
        'U8 conditions jump bar sticky <=56px with 44px focusable anchor links',
        linksOk && barOk && panelsOk,
        JSON.stringify({
          bar: metrics.bar,
          barOk: metrics.barOk,
          thresholdsLink: metrics.thresholdsLink,
          rulesLink: metrics.rulesLink,
          settingsPanel: metrics.settingsPanel,
          rulesPanel: metrics.rulesPanel,
        }),
      );

      if (metrics.rulesLink && metrics.thresholdsLink) {
        await attempt('U8 anchor click rules', async () => {
          await page.click('#view-root a[href="#conditions-rules"]');
          await page.waitForTimeout(300);
          const afterRules = await measureConditionsScroll(page);
          check(
            'U8 rules link lands rules panel top in 0..150px',
            afterRules.rulesTop !== null &&
              afterRules.rulesTop >= -2 &&
              afterRules.rulesTop <= 150 &&
              afterRules.rulesVisible,
            JSON.stringify(afterRules),
          );
          await page.click('#view-root a[href="#conditions-thresholds"]');
          await page.waitForTimeout(300);
          const afterThresholds = await measureConditionsScroll(page);
          check(
            'U8 thresholds link returns settings panel into view',
            afterThresholds.settingsTop !== null &&
              afterThresholds.settingsTop >= -2 &&
              afterThresholds.settingsTop <= 200 &&
              afterThresholds.settingsVisible &&
              afterThresholds.scrollY <= afterRules.scrollY + 5,
            JSON.stringify({ afterRules, afterThresholds }),
          );
          await page.evaluate(() => window.scrollTo(0, 0));
        });
      } else {
        failures.push('U8 rules link lands rules panel top in 0..150px — anchor link missing');
        failures.push('U8 thresholds link returns settings panel into view — anchor link missing');
      }
    });

    // ------------------------------------------------------------------
    // Guardrails: U9 filter sheet active state + diagnostics copy icon
    // ------------------------------------------------------------------
    for (const width of [390, 360]) {
      await attempt(`U9 filter sheet guardrail @${width}`, async () => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 780 });
        await ctx.nav('radar');
        await page.waitForSelector('.radar-card');
        await waitForToastsClear(page);
        await page.click('.page-heading [data-action="open-radar-filter"]');
        await page.waitForSelector('#sheet-root .sheet');
        await page.waitForTimeout(250);
        const before = await measureFilterGroups(page);
        const toggle = page.locator('#f-pe_gap-enabled');
        if ((await toggle.count()) === 0) {
          failures.push(`U9 filter sheet active state @${width} — #f-pe_gap-enabled missing`);
          await clearOverlays(page);
          return;
        }
        await page.check('#f-pe_gap-enabled');
        await page.waitForTimeout(250);
        const after = await measureFilterGroups(page);
        const overflow = await measureFilterSheetOverflow(page);
        await clearOverlays(page);

        const enabled = after.enabled;
        const disabled = after.disabled;
        const activeTag = Boolean(enabled?.text?.includes('فعال'));
        const bgDelta = colorDelta(parseRgb(enabled?.background), parseRgb(disabled?.background));
        const borderDelta = Math.max(
          colorDelta(parseRgb(enabled?.borderTopColor), parseRgb(disabled?.borderTopColor)),
          colorDelta(parseRgb(enabled?.borderBottomColor), parseRgb(disabled?.borderBottomColor)),
        );
        const shadowDelta = (enabled?.boxShadow || 'none') !== (disabled?.boxShadow || 'none');
        const distinguishable = activeTag || bgDelta >= 35 || borderDelta >= 60 || shadowDelta;
        const toggleUpdated =
          before.enabled === null &&
          after.enabled?.id === 'pe_gap' &&
          after.enabled?.checked === true &&
          after.enabled?.hasEnabledClass === true;
        const noOverflow =
          overflow.docWidth <= width + 1 &&
          overflow.bodyWidth <= width + 1 &&
          Boolean(overflow.sheetRect) &&
          overflow.sheetRect.left >= -1 &&
          overflow.sheetRect.right <= width + 1 &&
          (overflow.sheetScrollWidth ?? 0) <= (overflow.sheetClientWidth ?? 0) + 1 &&
          (overflow.bodyScrollWidth ?? 0) <= (overflow.bodyClientWidth ?? 0) + 1;
        check(
          `U9 filter active group distinguishable, toggles cleanly, no overflow @${width}`,
          distinguishable && toggleUpdated && noOverflow,
          JSON.stringify({
            activeTag,
            bgDelta,
            borderDelta,
            shadowDelta,
            distinguishable,
            toggleUpdated,
            noOverflow,
            enabled: enabled
              ? {
                  id: enabled.id,
                  background: enabled.background,
                  borderTopColor: enabled.borderTopColor,
                  color: enabled.color,
                  text: enabled.text.slice(0, 90),
                }
              : null,
            disabled: disabled
              ? {
                  id: disabled.id,
                  background: disabled.background,
                  borderTopColor: disabled.borderTopColor,
                  color: disabled.color,
                  text: disabled.text.slice(0, 90),
                }
              : null,
            overflow,
          }),
        );
      });
    }

    await attempt('U9 diagnostics copy icon guardrail', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await ctx.nav('conditions');
      await page.waitForSelector('.settings-list');
      await waitForToastsClear(page);
      await page.click('.diagnostic-card [data-action="open-diagnostics"]');
      await page.waitForSelector('#modal-root .modal');
      await page.waitForFunction(() => window.__bourseTest.state.ui.diag?.status === 'done', null, {
        timeout: 20000,
        polling: 100,
      });
      await page.waitForSelector('[data-action="copy-diagnostics"]');
      const info = await measureCopyButton(page);
      await clearOverlays(page);
      check(
        'U9 diagnostics copy button has copy glyph (not check) and label «کپی متن تشخیص»',
        info.exists &&
          info.text.includes('کپی متن تشخیص') &&
          info.svgExists &&
          !info.isCheck &&
          info.shapeCount >= 2,
        JSON.stringify(info),
      );
    });

    // ------------------------------------------------------------------
    // Guardrails: U3 typography floor at 390 and 360 (8 states each)
    // ------------------------------------------------------------------
    for (const width of [390, 360]) {
      await attempt(`U3 typography guardrail @${width}`, async () => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 780 });
        await waitForToastsClear(page);
        const audits = [];
        const auditState = async (name, setup) => {
          await attempt(`U3 ${width} ${name} setup`, setup);
          try {
            await page.waitForTimeout(120);
            const audit = await auditTypography(page);
            audits.push({ name, audit });
          } catch (error) {
            flowErrors.push(`U3 ${width} ${name} audit: ${error?.message || String(error)}`);
          } finally {
            await clearOverlays(page);
          }
        };

        await auditState('daily', async () => {
          await ctx.nav('daily');
          await page.waitForSelector('.stock-card');
        });
        await auditState('radar', async () => {
          await ctx.nav('radar');
          await page.waitForSelector('.radar-card');
          await ctx.waitIdle({ requireDerived: true });
        });
        await auditState('manage', async () => {
          await ctx.nav('manage');
          await page.waitForSelector('.manage-table');
        });
        await auditState('conditions', async () => {
          await ctx.nav('conditions');
          await page.waitForSelector('.settings-list');
        });
        await auditState('add-modal', async () => {
          await ctx.nav('manage');
          await page.waitForSelector('.manage-table');
          await page.click('.page-heading [data-action="add-stock"]');
          await page.waitForSelector('#modal-root .modal');
        });
        await auditState('edit-modal', async () => {
          await ctx.nav('manage');
          await page.waitForSelector('.manage-table');
          await page.click('.manage-table [data-action="edit-stock"]');
          await page.waitForSelector('#modal-root .modal');
        });
        await auditState('filter-sheet', async () => {
          await ctx.nav('radar');
          await page.waitForSelector('.radar-card');
          await page.click('.page-heading [data-action="open-radar-filter"]');
          await page.waitForSelector('#sheet-root .sheet');
        });
        await auditState('diagnostics', async () => {
          await ctx.nav('conditions');
          await page.waitForSelector('.settings-list');
          await page.click('.diagnostic-card [data-action="open-diagnostics"]');
          await page.waitForSelector('#modal-root .modal');
          await page.waitForFunction(() => window.__bourseTest.state.ui.diag?.status === 'done', null, {
            timeout: 20000,
            polling: 100,
          });
          await page.waitForSelector('[data-action="copy-diagnostics"]');
        });

        const issues = [];
        for (const entry of audits) {
          const audit = entry.audit;
          const parts = [];
          if (audit.smallCount > 0) {
            parts.push(
              `${audit.smallCount} visible text nodes <11px (min ${audit.smallMin}px; e.g. ${audit.smallExamples.join(' | ')})`,
            );
          }
          if (audit.interactiveBelow12Count > 0) {
            parts.push(
              `${audit.interactiveBelow12Count} interactive labels <12px (e.g. ${audit.interactiveExamples.join(' | ')})`,
            );
          }
          if (audit.bodyCopyBelow12Count > 0) {
            parts.push(
              `${audit.bodyCopyBelow12Count} key body-copy nodes <12px (min ${audit.bodyCopyMin}px; e.g. ${audit.bodyCopyExamples.join(' | ')})`,
            );
          }
          if (audit.tableHeaderPresent && audit.tableHeaderBelow11Count > 0) {
            parts.push(
              `${audit.tableHeaderBelow11Count} visible table headers <11px (min ${audit.tableHeaderMin}px)`,
            );
          }
          if (audit.radarMetricPresent && audit.radarMetricBelow11Count > 0) {
            parts.push(
              `${audit.radarMetricBelow11Count} radar metric labels <11px (min ${audit.radarMetricMin}px)`,
            );
          }
          if (parts.length > 0) issues.push(`${entry.name}: ${parts.join('; ')}`);
        }
        check(
          `U3 typography floor @${width} across 8 states`,
          audits.length === 8 && issues.length === 0,
          audits.length === 8
            ? issues.join(' || ')
            : `only ${audits.length}/8 states audited; ${issues.join(' || ')}`,
        );
      });
    }

    // ------------------------------------------------------------------
    // Invariants: 360px no horizontal overflow across all views
    // ------------------------------------------------------------------
    await attempt('360 overflow invariant', async () => {
      await page.setViewportSize({ width: 360, height: 780 });
      const overflowViews = [];
      for (const view of ['daily', 'radar', 'manage', 'conditions']) {
        await ctx.nav(view);
        await page.waitForTimeout(150);
        const dims = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          bodyWidth: document.body.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        if (dims.scrollWidth > 361 || dims.bodyWidth > 361) {
          overflowViews.push({ view, ...dims });
        }
      }
      check(
        'Invariants: no horizontal overflow @360 across all views',
        overflowViews.length === 0,
        JSON.stringify({ overflowViews }),
      );
    });

    const allFailures = [...flowErrors.map((item) => `FLOW: ${item}`), ...failures];
    if (allFailures.length > 0) {
      throw new Error(
        `UI refinement guardrail failures (${allFailures.length}):\n- ${allFailures.join('\n- ')}`,
      );
    }
    ctx.pass('ui-refinement scenario completed with all guardrails green');
  },
};
