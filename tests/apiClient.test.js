import { describe, expect, it } from 'vitest';
import { ApiError, buildApiUrl, createApiClient } from '../src/api.js';

function jsonResponse(body, { status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('API client factory', () => {
  it('builds URLs with base and passes absolute URLs through', async () => {
    const calls = [];
    const client = createApiClient({
      config: { BASE_URL: 'https://api.test/api/', MAX_RETRIES: 0 },
      fetchImpl: async (url) => {
        calls.push(url);
        return jsonResponse({ ok: true });
      },
      sleep: async () => {},
    });
    await client.requestUrl('/foo');
    await client.requestUrl('instrument/a b');
    await client.requestUrl('https://other.example/x?y=1');
    await client.getInstrumentInfo('a/b');
    await client.getDailyMarketHistory(20261222);
    expect(calls[0]).toBe('https://api.test/api/foo');
    expect(calls[1]).toBe('https://api.test/api/instrument/a b');
    expect(calls[2]).toBe('https://other.example/x?y=1');
    expect(calls[3]).toBe('https://api.test/api/Instrument/GetInstrumentInfo/a%2Fb');
    expect(calls[4]).toBe('https://api.test/api/ClosingPrice/GetInstrmentsHistoryInDay/20261222');
    expect(buildApiUrl('/x', 'https://api.test/')).toBe('https://api.test/x');
  });

  it('limits concurrency to MAX_CONCURRENT', async () => {
    let active = 0;
    let maxActive = 0;
    const pending = [];
    const client = createApiClient({
      config: { BASE_URL: 'https://api.test', MAX_CONCURRENT: 2, MAX_RETRIES: 0 },
      fetchImpl: () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        const d = deferred();
        pending.push(d);
        return d.promise.then((value) => {
          active -= 1;
          return value;
        });
      },
      sleep: async () => {},
    });
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const jobs = Array.from({ length: 5 }, (_, i) => client.requestUrl(`/p${i}`));
    await tick();
    expect(pending.length).toBe(2);
    expect(maxActive).toBe(2);
    let resolved = 0;
    while (resolved < 5) {
      const d = pending.shift();
      expect(d).toBeTruthy();
      d.resolve(jsonResponse({ index: resolved }));
      resolved += 1;
      await tick();
    }
    const results = await Promise.all(jobs);
    expect(results).toHaveLength(5);
    expect(maxActive).toBe(2);
  });

  it('aborts timed-out requests with a typed timeout error', async () => {
    const client = createApiClient({
      config: { BASE_URL: 'https://api.test', TIMEOUT_MS: 15, MAX_RETRIES: 0 },
      fetchImpl: (_url, init) =>
        new Promise((_, reject) => {
          init.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
      sleep: async () => {},
    });
    await expect(client.requestUrl('/slow')).rejects.toMatchObject({ name: 'ApiError', code: 'timeout' });
  });

  it('retries network and 5xx errors with exponential backoff', async () => {
    let attempts = 0;
    const delays = [];
    const client = createApiClient({
      config: {
        BASE_URL: 'https://api.test',
        MAX_RETRIES: 2,
        RETRY_BASE_DELAY_MS: 10,
      },
      fetchImpl: async () => {
        attempts += 1;
        if (attempts === 1) throw new TypeError('fetch failed');
        if (attempts === 2) return jsonResponse('oops', { status: 503 });
        return jsonResponse({ done: true });
      },
      sleep: async (ms) => {
        delays.push(ms);
      },
      random: () => 0,
    });
    await expect(client.requestUrl('/retry')).resolves.toEqual({ done: true });
    expect(attempts).toBe(3);
    expect(delays).toEqual([10, 20]);
  });

  it('waits for cooldown after 429 and then succeeds on retry', async () => {
    let now = 1_000_000;
    let attempts = 0;
    const delays = [];
    const client = createApiClient({
      config: {
        BASE_URL: 'https://api.test',
        MAX_RETRIES: 2,
        RATE_LIMIT_COOLDOWN_MS: 1000,
      },
      fetchImpl: async () => {
        attempts += 1;
        return attempts === 1 ? jsonResponse('limit', { status: 429 }) : jsonResponse({ ok: true });
      },
      now: () => now,
      sleep: async (ms) => {
        delays.push(ms);
        now += ms;
      },
      random: () => 0,
    });
    await expect(client.requestUrl('/limited')).resolves.toEqual({ ok: true });
    expect(attempts).toBe(2);
    expect(delays).toEqual([1000]);
  });

  it('throws a typed ApiError after retries are exhausted', async () => {
    let attempts = 0;
    const client = createApiClient({
      config: { BASE_URL: 'https://api.test', MAX_RETRIES: 1, RETRY_BASE_DELAY_MS: 1 },
      fetchImpl: async () => {
        attempts += 1;
        return jsonResponse('down', { status: 500 });
      },
      sleep: async () => {},
      random: () => 0,
    });
    await expect(client.requestUrl('/down')).rejects.toBeInstanceOf(ApiError);
    await expect(client.requestUrl('/down')).rejects.toMatchObject({ code: 'server', status: 500 });
    expect(attempts).toBe(4);
  });

  it('throws invalidResponse for non-JSON bodies without retrying', async () => {
    let attempts = 0;
    const client = createApiClient({
      config: { BASE_URL: 'https://api.test', MAX_RETRIES: 2 },
      fetchImpl: async () => {
        attempts += 1;
        return jsonResponse('<html>not json</html>');
      },
      sleep: async () => {},
    });
    await expect(client.requestUrl('/html')).rejects.toMatchObject({ code: 'invalidResponse' });
    expect(attempts).toBe(1);
  });
});
