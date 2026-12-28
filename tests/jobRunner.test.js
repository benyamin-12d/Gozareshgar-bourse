import { describe, expect, it } from 'vitest';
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
});
