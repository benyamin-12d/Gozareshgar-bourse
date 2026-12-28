/**
 * هماهنگ‌کنندهٔ چند تب برای اجرای تک‌نویسنده:
 * - Leader election با Web Locks (اگر موجود باشد) + BroadcastChannel برای takeover.
 * - Fallback با BroadcastChannel heartbeat.
 * - اگر هیچ‌کدام موجود نباشد، یک هشدار یک‌باره و ادامه به‌صورت leader.
 *
 * رویدادها از طریق onRoleChange(snapshot, previous, reason) گزارش می‌شوند.
 */
export function createTabCoordinator({
  locks = globalThis.navigator?.locks,
  channelFactory = typeof BroadcastChannel !== 'undefined' ? (name) => new BroadcastChannel(name) : null,
  windowRef = globalThis.window,
  onRoleChange = (_snapshot, _previous, _reason) => {},
  onWarning = (_message) => {},
  tabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  lockName = 'bourse-pwa-leader',
  channelName = 'bourse-pwa',
  probeTimeoutMs = 150,
  heartbeatMs = 1500,
  leaderTimeoutMs = 4500,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
} = {}) {
  let role = 'checking';
  let mode = 'none';
  let channel = null;
  let leaderPresent = false;
  let releaseLock = null;
  let waitingLockRequested = false;
  let heartbeatTimer = null;
  let leaderTimeoutTimer = null;
  let probeWaiters = new Map();
  let probeTimers = new Map();
  let probeSeq = 0;
  let stopped = false;
  let warned = false;
  let lastSnapshot = null;
  let suspended = false;
  let resuming = false;
  let windowListenersAttached = false;

  function snapshot() {
    return {
      role,
      mode,
      leaderPresent: role === 'leader' ? true : leaderPresent,
      canTakeover: role === 'follower',
    };
  }

  function emit(reason) {
    const next = snapshot();
    // `previous` is null on the first emission and the prior snapshot afterwards.
    const previous = lastSnapshot;
    const changed =
      !previous ||
      previous.role !== next.role ||
      previous.mode !== next.mode ||
      previous.leaderPresent !== next.leaderPresent;
    lastSnapshot = next;
    if (changed) onRoleChange(next, previous, reason);
  }

  function post(message) {
    if (!channel) return;
    try {
      channel.postMessage({ ...message, from: tabId });
    } catch {
      // channel may be closed
    }
  }

  function sendHeartbeat() {
    if (role !== 'leader') return;
    post({ type: 'leader-heartbeat' });
  }

  function startHeartbeat() {
    if (heartbeatTimer !== null) return;
    heartbeatTimer = setIntervalFn(sendHeartbeat, heartbeatMs);
    /** @type {any} */ (heartbeatTimer)?.unref?.();
    sendHeartbeat();
  }

  function stopHeartbeat() {
    if (heartbeatTimer !== null) {
      clearIntervalFn(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function armLeaderTimeout() {
    if (leaderTimeoutTimer !== null) clearTimeoutFn(leaderTimeoutTimer);
    if (mode !== 'broadcast' || role === 'leader') return;
    leaderTimeoutTimer = setTimeoutFn(() => {
      leaderTimeoutTimer = null;
      if (role !== 'follower') return;
      if (!leaderPresent) return;
      leaderPresent = false;
      emit('leader-timeout');
    }, leaderTimeoutMs);
    /** @type {any} */ (leaderTimeoutTimer)?.unref?.();
  }

  function clearLeaderTimeout() {
    if (leaderTimeoutTimer !== null) {
      clearTimeoutFn(leaderTimeoutTimer);
      leaderTimeoutTimer = null;
    }
  }

  function becomeLeader(reason) {
    if (stopped || suspended || role === 'leader') return;
    role = 'leader';
    leaderPresent = true;
    clearLeaderTimeout();
    startHeartbeat();
    post({ type: 'leader-claimed' });
    emit(reason);
  }

  function releaseHeldLock() {
    if (typeof releaseLock === 'function') {
      const release = releaseLock;
      releaseLock = null;
      release();
    }
  }

  function wireChannel() {
    if (!channel || typeof channel.addEventListener !== 'function') return;
    channel.addEventListener('message', onChannelMessage);
  }

  function onChannelMessage(event) {
    const message = event?.data;
    if (!message || typeof message !== 'object' || message.from === tabId) return;
    if (suspended) return;
    switch (message.type) {
      case 'probe':
        if (role === 'leader') {
          post({ type: 'probe-response', to: message.from, requestId: message.requestId });
          sendHeartbeat();
        }
        break;
      case 'probe-response':
        if (message.to === tabId) {
          clearProbeTimer(message.requestId);
          const waiter = probeWaiters.get(message.requestId);
          if (waiter) {
            probeWaiters.delete(message.requestId);
            waiter(true);
          }
        }
        break;
      case 'leader-heartbeat':
      case 'leader-claimed': {
        if (resuming) break;
        leaderPresent = true;
        if (role === 'follower') {
          armLeaderTimeout();
          emit(message.type);
        } else if (role === 'leader' && mode === 'broadcast' && message.from < tabId) {
          stepDown({ reason: 'duplicate-leader', grantTo: message.from, announce: false });
        }
        break;
      }
      case 'takeover-request':
        if (role === 'leader') {
          yieldLeadership(message.from);
        }
        break;
      case 'takeover-granted':
        if (message.to === tabId || !message.to) {
          if (role !== 'leader') {
            if (mode === 'locks') {
              queueWaitingLock();
            } else {
              becomeLeader('takeover-granted');
            }
          }
        }
        break;
      case 'leader-released':
      case 'leader-pagehide':
        if (role === 'follower') {
          leaderPresent = false;
          armLeaderTimeout();
          emit(message.type);
        }
        break;
      default:
        break;
    }
  }

  function attachWindowListeners() {
    if (windowListenersAttached || !windowRef?.addEventListener) return;
    windowRef.addEventListener('pagehide', onPageHide);
    windowRef.addEventListener('pageshow', onPageShow);
    windowListenersAttached = true;
  }

  function detachWindowListeners() {
    if (!windowListenersAttached) return;
    windowRef?.removeEventListener?.('pagehide', onPageHide);
    windowRef?.removeEventListener?.('pageshow', onPageShow);
    windowListenersAttached = false;
  }

  function onPageHide() {
    if (stopped) return;
    const wasLeader = role === 'leader';
    if (wasLeader) post({ type: 'leader-pagehide' });
    releaseHeldLock();
    stopHeartbeat();
    clearLeaderTimeout();
    suspended = true;
    if (wasLeader) {
      role = 'follower';
      leaderPresent = false;
      emit('pagehide');
      return;
    }
    if (role === 'follower') {
      leaderPresent = false;
      emit('pagehide');
    }
  }

  async function onPageShow() {
    if (stopped || !suspended) return;
    suspended = false;
    if (mode === 'locks') {
      const acquired = await tryAcquireLockIfAvailable('resumed');
      if (stopped || suspended) return;
      if (!acquired) {
        role = 'follower';
        leaderPresent = true;
        queueWaitingLock();
        emit('resumed');
      }
      return;
    }
    if (mode === 'broadcast') {
      resuming = true;
      const { response, requestId } = probeForLeader();
      const sawLeader = await response;
      clearProbeTimer(requestId);
      resuming = false;
      if (stopped || suspended) return;
      if (sawLeader) {
        role = 'follower';
        leaderPresent = true;
        armLeaderTimeout();
        emit('resumed');
      } else {
        becomeLeader('resumed');
      }
      return;
    }
    if (mode === 'none' && role !== 'leader') becomeLeader('resumed');
  }

  function stepDown({ reason, grantTo = null, announce = true }) {
    if (role !== 'leader') return;
    stopHeartbeat();
    role = 'follower';
    leaderPresent = false;
    releaseHeldLock();
    if (mode === 'locks') queueWaitingLock();
    if (grantTo) post({ type: 'takeover-granted', to: grantTo });
    if (announce) post({ type: 'leader-released' });
    emit(reason);
  }

  function yieldLeadership(toTabId) {
    if (role !== 'leader') return;
    stepDown({ reason: 'takeover', grantTo: toTabId });
  }

  function queueWaitingLock() {
    if (mode !== 'locks' || waitingLockRequested || !locks?.request) return;
    waitingLockRequested = true;
    locks
      .request(lockName, async (lock) => {
        waitingLockRequested = false;
        if (!lock || stopped || suspended) return;
        let release;
        const held = new Promise((resolve) => {
          release = resolve;
        });
        releaseLock = () => {
          releaseLock = null;
          release();
        };
        becomeLeader('lock-acquired');
        await held;
      })
      .catch(() => {
        waitingLockRequested = false;
      });
  }

  async function tryAcquireLockIfAvailable(reason = 'lock-acquired') {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      locks
        .request(lockName, { ifAvailable: true }, async (lock) => {
          if (!lock) {
            finish(false);
            return;
          }
          if (stopped || suspended) {
            finish(false);
            return;
          }
          let release;
          const held = new Promise((res) => {
            release = res;
          });
          releaseLock = () => {
            releaseLock = null;
            release();
          };
          becomeLeader(reason);
          finish(true);
          await held;
        })
        .catch(() => finish(false));
    });
  }

  async function requestTakeover() {
    if (stopped || suspended) return false;
    if (role === 'leader') return false;
    if (!leaderPresent && mode !== 'locks') {
      becomeLeader('takeover');
      return true;
    }
    post({ type: 'takeover-request' });
    if (mode === 'locks') queueWaitingLock();
    if (mode === 'broadcast' && !leaderPresent) becomeLeader('takeover');
    return true;
  }

  function clearProbeTimer(requestId) {
    const timer = probeTimers.get(requestId);
    if (timer !== undefined) {
      clearTimeoutFn(timer);
      probeTimers.delete(requestId);
    }
  }

  function probeForLeader() {
    const requestId = `probe-${tabId}-${(probeSeq += 1)}`;
    const response = new Promise((resolve) => {
      probeWaiters.set(requestId, resolve);
    });
    post({ type: 'probe', requestId });
    const timer = setTimeoutFn(() => {
      probeTimers.delete(requestId);
      const waiter = probeWaiters.get(requestId);
      if (waiter) {
        probeWaiters.delete(requestId);
        waiter(false);
      }
    }, probeTimeoutMs);
    probeTimers.set(requestId, timer);
    /** @type {any} */ (timer)?.unref?.();
    return { response, timer, requestId };
  }

  async function start() {
    if (channelFactory) {
      try {
        channel = channelFactory(channelName);
        wireChannel();
      } catch {
        channel = null;
      }
    }
    attachWindowListeners();

    if (locks?.request) {
      mode = 'locks';
      const acquired = await tryAcquireLockIfAvailable();
      if (stopped || suspended) {
        role = 'follower';
        return snapshot();
      }
      if (!acquired) {
        role = 'follower';
        leaderPresent = true;
        queueWaitingLock();
        emit('started-follower');
      }
      return snapshot();
    }

    if (channel) {
      mode = 'broadcast';
      const { response, requestId } = probeForLeader();
      const sawLeader = await response;
      clearProbeTimer(requestId);
      if (stopped || suspended) {
        role = 'follower';
        return snapshot();
      }
      if (sawLeader) {
        role = 'follower';
        leaderPresent = true;
        armLeaderTimeout();
        emit('started-follower');
      } else {
        becomeLeader('elected');
      }
      return snapshot();
    }

    mode = 'none';
    if (!warned) {
      warned = true;
      onWarning(
        'مرورگر شما از هماهنگی چند تب پشتیبانی نمی‌کند؛ اگر برنامه را در چند تب باز کنید ممکن است داده‌ها همگام نباشند.',
      );
    }
    becomeLeader('no-coordination');
    return snapshot();
  }

  function stop() {
    stopped = true;
    suspended = false;
    resuming = false;
    stopHeartbeat();
    clearLeaderTimeout();
    detachWindowListeners();
    releaseHeldLock();
    for (const waiter of probeWaiters.values()) waiter(false);
    probeWaiters = new Map();
    for (const timer of probeTimers.values()) clearTimeoutFn(timer);
    probeTimers = new Map();
    if (channel) {
      try {
        channel.removeEventListener?.('message', onChannelMessage);
        channel.close?.();
      } catch {
        // ignore
      }
      channel = null;
    }
  }

  return {
    start,
    stop,
    requestTakeover,
    getState: snapshot,
    get tabId() {
      return tabId;
    },
  };
}
