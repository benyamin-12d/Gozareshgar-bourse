export class DbClient {
  constructor() {
    this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.nextId = 1;
    this.pending = new Map();
    this.worker.addEventListener('message', (event) => {
      const { id, ok, result, error } = event.data ?? {};
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      if (ok) {
        entry.resolve(result);
      } else {
        const dbError = /** @type {Error & {code?: string|null}} */ (
          new Error(error?.message || 'خطای پایگاه داده')
        );
        dbError.code = error?.code ?? null;
        dbError.stack = error?.stack || dbError.stack;
        entry.reject(dbError);
      }
    });
    this.worker.addEventListener('error', (event) => {
      const error = new Error('اجرای موتور پایگاه داده با خطا روبه‌رو شد.');
      error.cause = event;
      for (const entry of this.pending.values()) entry.reject(error);
      this.pending.clear();
    });
  }

  call(method, ...args) {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, method, args });
    });
  }

  init(wasmUrl, options = {}) {
    return this.call('init', wasmUrl, options);
  }

  query(sql, params = []) {
    return this.call('query', sql, params);
  }

  run(sql, params = []) {
    return this.call('run', sql, params);
  }

  exec(sql) {
    return this.call('exec', sql);
  }

  batch(statements) {
    return this.call('batch', statements);
  }

  upsertDailyVolumes(entries, keepDays) {
    return this.call('upsertDailyVolumes', entries, keepDays);
  }

  close() {
    return this.call('close');
  }
}
