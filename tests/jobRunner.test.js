import { describe, expect, it, vi } from 'vitest';
import { createJobRunner } from '../src/app/jobRunner.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createJobRunner', () => {
  it('enforces single flight and returns the active promise', async () => {
    let calls = 0;
    const first = deferred();
    const runner = createJobRunner();
    const task = async () => {
      calls += 1;
      await first.promise;
      return calls;
    };
    const p1 = runner.run(task);
    const p2 = runner.run(task);
    expect(p2).toBe(p1);
    expect(runner.running).toBe(true);
    expect(calls).toBe(1);
    first.resolve();
    await expect(p1).resolves.toEqual({ ok: true, value: 1 });
    expect(runner.running).toBe(false);
  });

  it('re-runs once after current run when called while running (pending re-run)', async () => {
    let calls = 0;
    const resolvers = [];
    const runner = createJobRunner();
    const task = () => {
      calls += 1;
      const d = deferred();
      resolvers.push(d);
      return d.promise;
    };
    const p1 = runner.run(task);
    runner.run(task);
    runner.run(task);
    expect(calls).toBe(1);
    resolvers[0].resolve('first');
    await p1;
    await Promise.resolve();
    expect(calls).toBe(2);
    resolvers[1].resolve('second');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toBe(2);
  });

  it('respects cooldown after errors and expiry based on injected clock, and force bypasses it', async () => {
    let now = 1000;
    let calls = 0;
    const runner = createJobRunner({
      clock: () => now,
      failureCooldownMs: 500,
      successCooldownMs: 100,
    });
    const failing = async () => {
      calls += 1;
      throw new Error('boom');
    };
    const result = await runner.run(failing);
    expect(result.ok).toBe(false);
    expect(result.error.message).toBe('boom');
    expect(runner.lastError.message).toBe('boom');
    expect(runner.progress.error).toBe('boom');
    expect(runner.progress.running).toBe(false);

    const skipped = await runner.run(failing);
    expect(skipped).toEqual({ ok: true, skipped: true });
    expect(calls).toBe(1);

    now += 499;
    expect((await runner.run(failing)).skipped).toBe(true);
    now += 1;
    await runner.run(failing);
    expect(calls).toBe(2);

    expect((await runner.run(failing, { force: true })).ok).toBe(false);
    expect(calls).toBe(3);
  });

  it('supports pending force re-run and progress updates', async () => {
    let calls = 0;
    const d1 = deferred();
    const changes = [];
    const runner = createJobRunner({ onChange: (progress) => changes.push(progress) });
    const task = async ({ setProgress }) => {
      calls += 1;
      setProgress({ done: 1, total: 3 });
      if (calls === 1) await d1.promise;
      return 'done';
    };
    const p1 = runner.run(task);
    runner.run(task, { force: true });
    d1.resolve();
    await p1;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toBe(2);
    const progressEvents = changes.filter((p) => p.running);
    expect(progressEvents.some((p) => p.done === 1 && p.total === 3)).toBe(true);
    expect(runner.progress.running).toBe(false);
    expect(runner.progress.error).toBeNull();
  });

  it('resets error state on the next run', async () => {
    let shouldFail = true;
    const runner = createJobRunner();
    await runner.run(async () => {
      if (shouldFail) throw new Error('first');
      return 'ok';
    });
    expect(runner.progress.error).toBe('first');
    shouldFail = false;
    const result = await runner.run(async () => 'ok');
    expect(result).toEqual({ ok: true, value: 'ok' });
    expect(runner.progress.error).toBeNull();
    expect(runner.lastError).toBeNull();
  });

  it('supports delayMs before starting task', async () => {
    let started = false;
    const runner = createJobRunner();
    const p = runner.run(
      async () => {
        started = true;
      },
      { delayMs: 20 },
    );
    expect(started).toBe(false);
    expect(runner.running).toBe(true);
    await p;
    expect(started).toBe(true);
  });

  it('merges pending options with force OR and custom payload merge', async () => {
    const d1 = deferred();
    const seen = [];
    const runner = createJobRunner({
      mergeOptions: (prev, next) => ({ minDays: Math.max(prev.minDays || 0, next.minDays || 0) }),
    });
    const task = async ({ options }) => {
      seen.push({ ...options });
      if (seen.length === 1) await d1.promise;
      return options.minDays;
    };
    const p1 = runner.run(task, { minDays: 2 });
    runner.run(task, { minDays: 5 });
    runner.run(task, { minDays: 3, force: true });
    d1.resolve();
    await p1;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen).toHaveLength(2);
    expect(seen[1]).toMatchObject({ minDays: 5, force: true });
  });

  it('resets progress to initial values and isolates listener errors', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const changes = [];
    const runner = createJobRunner({
      initialProgress: { message: 'idle', extra: 'keep' },
      onChange: (progress) => {
        changes.push(progress);
        if (changes.length === 1) throw new Error('listener boom');
      },
    });
    const p = runner.run(async ({ setProgress }) => {
      setProgress({ message: 'working', done: 1, total: 2 });
      return 'ok';
    });
    await expect(p).resolves.toEqual({ ok: true, value: 'ok' });
    expect(changes[0]).toMatchObject({ running: true, message: 'idle', extra: 'keep' });
    expect(changes.at(-1)).toMatchObject({ running: false, message: 'working', done: 1, total: 2 });
    expect(runner.progress).toMatchObject({ running: false, error: null });
    warn.mockRestore();
  });

  it('reports activity transitions only when the runner becomes active/inactive', async () => {
    const states = [];
    const d1 = deferred();
    const runner = createJobRunner({ onActivityChange: (active) => states.push(active) });
    runner.run(async () => d1.promise);
    runner.run(async () => d1.promise);
    expect(states).toEqual([true]);
    d1.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(states).toEqual([true, false]);
  });
});
