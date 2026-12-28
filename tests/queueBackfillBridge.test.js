import { describe, expect, it } from 'vitest';
import { createBackfillRpcHost } from '../src/workers/backfillRpcHost.js';
import { createApiClient } from '../src/api.js';

function fakeWorker() {
  const messages = [];
  return {
    messages,
    postMessage: (message) => messages.push(message),
  };
}

function jsonResponse(body, { status = 200 } = {}) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}

describe('backfill RPC host', () => {
  it('replies with payload on success', async () => {
    const worker = fakeWorker();
    const host = createBackfillRpcHost({ requestUrl: async () => ({ rows: [1] }) });
    const handled = await host.handleMessage(worker, {
      type: 'fetch',
      requestId: 'r1',
      url: 'https://api.test/a',
      timeoutMs: 1000,
    });
    expect(handled).toBe(true);
    expect(worker.messages).toEqual([
      { type: 'fetchResult', requestId: 'r1', ok: true, payload: { rows: [1] } },
    ]);
  });

  it('replies with typed error details when the request fails', async () => {
    const worker = fakeWorker();
    const host = createBackfillRpcHost({
      requestUrl: async () => {
        const error = new Error('boom');
        error.code = 'server';
        error.status = 500;
        throw error;
      },
    });
    await host.handleMessage(worker, { type: 'fetch', requestId: 'r2', url: 'https://api.test/b' });
    expect(worker.messages[0]).toMatchObject({
      type: 'fetchResult',
      requestId: 'r2',
      ok: false,
      error: { message: 'boom', code: 'server', status: 500 },
    });
  });

  it('ignores responses and does not call requestUrl after cancellation', async () => {
    const worker = fakeWorker();
    let calls = 0;
    let active = true;
    const host = createBackfillRpcHost({
      requestUrl: async () => {
        calls += 1;
        active = false;
        return { late: true };
      },
      isActive: () => active,
    });
    await host.handleMessage(worker, { type: 'fetch', requestId: 'r3', url: 'https://api.test/c' });
    expect(calls).toBe(1);
    expect(worker.messages).toEqual([]);

    await host.handleMessage(worker, { type: 'fetch', requestId: 'r4', url: 'https://api.test/d' });
    expect(calls).toBe(1);
    expect(worker.messages).toEqual([]);
  });

  it('propagates 429 retry through the queued API client', async () => {
    let now = 0;
    let attempts = 0;
    const client = createApiClient({
      config: { BASE_URL: 'https://api.test', MAX_RETRIES: 1, RATE_LIMIT_COOLDOWN_MS: 500 },
      fetchImpl: async () => {
        attempts += 1;
        return attempts === 1
          ? jsonResponse('slow down', { status: 429 })
          : jsonResponse({ bestLimitsHistory: [] });
      },
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
      random: () => 0,
    });
    const worker = fakeWorker();
    const host = createBackfillRpcHost({ requestUrl: (url, options) => client.requestUrl(url, options) });
    await host.handleMessage(worker, {
      type: 'fetch',
      requestId: 'r5',
      url: 'https://api.test/BestLimits/1/20261221',
      timeoutMs: 5000,
    });
    expect(attempts).toBe(2);
    expect(worker.messages).toEqual([
      {
        type: 'fetchResult',
        requestId: 'r5',
        ok: true,
        payload: { bestLimitsHistory: [] },
      },
    ]);
  });

  it('returns false for non-fetch messages', async () => {
    const host = createBackfillRpcHost({ requestUrl: async () => ({}) });
    await expect(host.handleMessage(fakeWorker(), { type: 'day', jobId: 'x' })).resolves.toBe(false);
  });
});
