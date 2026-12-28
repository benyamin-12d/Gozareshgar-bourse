import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const AXE_SOURCE = readFileSync(join(process.cwd(), 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
const VIEWS = ['daily', 'radar', 'manage', 'conditions'];

async function runAxe(page) {
  const result = await page.evaluate(async () => {
    return window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
  });
  return result.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.slice(0, 3).map((node) => ({
        target: node.target.join(' '),
        summary: node.failureSummary,
        html: node.html.slice(0, 160),
      })),
    }));
}

export default {
  name: 'accessibility',
  timeoutMs: 120000,
  state: { overview: 'open', dailyMode: 'complete' },
  async run(ctx) {
    const { page, assert, pass } = ctx;
    await ctx.gotoApp();
    await ctx.waitIdle({ requireDerived: true });
    await page.addStyleTag({
      content:
        '*, *::before, *::after { animation-duration: 0.001ms !important; animation-delay: 0s !important; transition: none !important; }',
    });

    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 840 });
      if (!(await page.evaluate(() => Boolean(window.axe)))) {
        await page.addScriptTag({ content: AXE_SOURCE });
      }
      for (const view of VIEWS) {
        await ctx.nav(view);
        const violations = await runAxe(page);
        assert(
          violations.length === 0,
          `axe serious/critical at ${width}px view=${view}: ${JSON.stringify(violations)}`,
        );
      }
      await ctx.screenshot(`a11y-${width}`);

      // Open add-stock modal and check.
      await ctx.nav('manage');
      await page.click('[data-action="add-stock"]');
      await page.waitForSelector('#modal-root .modal');
      const modalViolations = await runAxe(page);
      assert(
        modalViolations.length === 0,
        `axe serious/critical with modal at ${width}px: ${JSON.stringify(modalViolations)}`,
      );
      await ctx.closeModal();

      // Open filter sheet and check.
      await ctx.nav('radar');
      await page.click('[data-action="open-radar-filter"]');
      await page.waitForSelector('#sheet-root .sheet');
      const sheetViolations = await runAxe(page);
      assert(
        sheetViolations.length === 0,
        `axe serious/critical with filter sheet at ${width}px: ${JSON.stringify(sheetViolations)}`,
      );
      await ctx.closeSheet();

      const smallTargets = [];
      for (const view of VIEWS) {
        await ctx.nav(view);
        const small = await page.evaluate(() =>
          [
            ...document.querySelectorAll(
              'button, [role="button"], a[href], select, .check-row, .filter-toggle',
            ),
          ]
            .filter((element) => {
              if (element.closest('[hidden]')) return false;
              const rect = element.getBoundingClientRect();
              if (rect.width <= 0 || rect.height <= 0) return false;
              const style = getComputedStyle(element);
              if (style.visibility === 'hidden' || style.display === 'none') return false;
              return rect.height < 43.5;
            })
            .map((element) => ({
              tag: element.tagName,
              cls: element.className,
              id: element.id,
              height: Math.round(element.getBoundingClientRect().height),
              text: (element.innerText || element.getAttribute('aria-label') || '').trim().slice(0, 30),
            })),
        );
        if (small.length > 0) smallTargets.push({ view, small });
      }
      assert(smallTargets.length === 0, `touch targets below 44px: ${JSON.stringify(smallTargets)}`);
      pass(
        `axe zero serious/critical violations and 44px touch targets at ${width}px (4 views + modal + filter sheet)`,
      );
    }
  },
};
