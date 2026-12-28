import { describe, expect, it } from 'vitest';
import { createRenderScheduler } from '../src/app/renderScheduler.js';

describe('createRenderScheduler', () => {
  it('coalesces multiple render requests into one animation frame', () => {
    const frames = [];
    let renders = 0;
    const scheduler = createRenderScheduler({
      requestFrame: (cb) => {
        frames.push(cb);
        return frames.length;
      },
      cancelFrame: () => {},
      render: () => {
        renders += 1;
      },
    });
    expect(scheduler.request()).toBe(true);
    expect(scheduler.request()).toBe(false);
    expect(scheduler.request()).toBe(false);
    expect(frames).toHaveLength(1);
    frames.shift()();
    expect(renders).toBe(1);
    expect(scheduler.request()).toBe(true);
    frames.shift()();
    expect(renders).toBe(2);
  });

  it('defers rendering while an overlay is open and resumes after close', () => {
    let overlayOpen = true;
    const frames = [];
    let renders = 0;
    const scheduler = createRenderScheduler({
      requestFrame: (cb) => {
        frames.push(cb);
        return frames.length;
      },
      cancelFrame: () => {},
      isOverlayOpen: () => overlayOpen,
      render: () => {
        renders += 1;
      },
    });
    expect(scheduler.request()).toBe(false);
    expect(scheduler.pending).toBe(true);
    expect(frames).toHaveLength(0);
    expect(scheduler.flush()).toBe(false);
    overlayOpen = false;
    expect(scheduler.flush()).toBe(true);
    expect(frames).toHaveLength(1);
    frames.shift()();
    expect(renders).toBe(1);
    expect(scheduler.pending).toBe(false);
  });

  it('re-defers if overlay reopens before frame fires', () => {
    let overlayOpen = false;
    const frames = [];
    let renders = 0;
    const scheduler = createRenderScheduler({
      requestFrame: (cb) => {
        frames.push(cb);
        return frames.length;
      },
      cancelFrame: () => {},
      isOverlayOpen: () => overlayOpen,
      render: () => {
        renders += 1;
      },
    });
    scheduler.request();
    overlayOpen = true;
    frames.shift()();
    expect(renders).toBe(0);
    expect(scheduler.pending).toBe(true);
    overlayOpen = false;
    scheduler.flush();
    frames.shift()();
    expect(renders).toBe(1);
  });

  it('supports synchronous requestFrame callbacks without sticking scheduled state', () => {
    let renders = 0;
    const scheduler = createRenderScheduler({
      requestFrame: (cb) => {
        cb();
        return 1;
      },
      cancelFrame: () => {},
      render: () => {
        renders += 1;
      },
    });
    expect(scheduler.request()).toBe(true);
    expect(renders).toBe(1);
    expect(scheduler.scheduled).toBe(false);
    expect(scheduler.request()).toBe(true);
    expect(renders).toBe(2);
  });

  it('does nothing when disabled and supports cancel', () => {
    const frames = [];
    let cancelled = 0;
    let renders = 0;
    let enabled = false;
    const scheduler = createRenderScheduler({
      requestFrame: (cb) => {
        frames.push(cb);
        return 7;
      },
      cancelFrame: () => {
        cancelled += 1;
      },
      isEnabled: () => enabled,
      render: () => {
        renders += 1;
      },
    });
    expect(scheduler.request()).toBe(false);
    enabled = true;
    expect(scheduler.request()).toBe(true);
    scheduler.cancel();
    expect(cancelled).toBe(1);
    expect(frames).toHaveLength(1);
    expect(renders).toBe(0);
  });
});
