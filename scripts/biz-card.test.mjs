import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';

const MAIN_JS = readFileSync(new URL('../assets/main.js', import.meta.url), 'utf8');

function createClassList() {
  const classes = new Set();
  return {
    add(...names) {
      for (const name of names) classes.add(name);
    },
    remove(...names) {
      for (const name of names) classes.delete(name);
    },
    toggle(name, force) {
      if (force === undefined) {
        if (classes.has(name)) {
          classes.delete(name);
          return false;
        }
        classes.add(name);
        return true;
      }
      if (force) {
        classes.add(name);
        return true;
      }
      classes.delete(name);
      return false;
    },
    contains(name) {
      return classes.has(name);
    }
  };
}

function createElement({ rect = { left: 0, top: 0, width: 320, height: 200 } } = {}) {
  const attributes = new Map();
  const listeners = new Map();
  const styleProps = new Map();
  let scrollIntoViewCalls = 0;

  const element = {
    dataset: {},
    classList: createClassList(),
    style: {
      scrollBehavior: '',
      transform: '',
      setProperty(name, value) {
        styleProps.set(name, value);
      },
      getPropertyValue(name) {
        return styleProps.get(name) ?? '';
      }
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      const handlers = Array.from(listeners.get(type) ?? []);
      const payload = {
        preventDefault() {
          payload.defaultPrevented = true;
        },
        defaultPrevented: false,
        ...event
      };
      for (const fn of handlers) fn(payload);
      return payload;
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
    getBoundingClientRect() {
      return { ...rect };
    },
    setPointerCapture() {},
    scrollIntoView() {
      scrollIntoViewCalls += 1;
    },
    get scrollIntoViewCalls() {
      return scrollIntoViewCalls;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    closest() {
      return null;
    }
  };

  return element;
}

function parseTransform(transform) {
  const match = /rotateX\(([^)]+)deg\) rotateY\(([^)]+)deg\) scale\(([^)]+)\)/.exec(transform);
  assert.ok(match, `Expected rotateX/rotateY/scale transform, got: ${transform}`);
  return {
    x: Number(match[1]),
    y: Number(match[2]),
    lift: Number(match[3])
  };
}

function createMetaElement(content) {
  const element = createElement();
  if (content !== undefined && content !== null) {
    element.setAttribute('content', content);
  }
  Object.defineProperty(element, 'content', {
    enumerable: true,
    get() {
      return element.getAttribute('content') ?? '';
    }
  });
  return element;
}

function createBizCardEnv({
  hash = '',
  reduceMotion = false,
  hasResizeObserver = true,
  hasInner = true,
  startNow = 1000,
  title = 'Example Portfolio',
  authorMeta,
  bizNameText,
  canonicalHref,
  hasShareButton = true,
  shareImpl
} = {}) {
  let now = startNow;
  let nextTimerId = 1;
  const timers = new Map();
  let nextRafId = 1;
  const rafQueue = [];
  const observers = [];
  const windowListeners = new Map();

  const root = createElement();
  root.lang = 'en';
  const body = createElement();
  const bizSection = createElement();
  const inner = hasInner ? createElement() : null;
  const bizCard = createElement();
  bizCard.setAttribute('aria-pressed', 'false');
  bizCard.querySelector = (selector) => (selector === '.biz-inner' ? inner : null);
  bizCard.closest = (selector) => (selector === '.biz' ? bizSection : null);

  const shareButton = hasShareButton ? createElement() : null;
  if (shareButton) {
    shareButton.hidden = true;
  }

  let authorMetaEl = null;
  if (typeof authorMeta === 'string') {
    authorMetaEl = createMetaElement(authorMeta);
  } else if (authorMeta && typeof authorMeta === 'object') {
    authorMetaEl = createMetaElement(authorMeta.content);
  }

  let bizNameEl = null;
  if (bizNameText !== undefined && bizNameText !== null) {
    bizNameEl = createElement();
    bizNameEl.textContent = bizNameText;
  }

  let canonicalEl = null;
  if (canonicalHref !== undefined && canonicalHref !== null) {
    canonicalEl = createElement();
    canonicalEl.setAttribute('href', canonicalHref);
    canonicalEl.href = canonicalHref;
  }

  class MockResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.observed = new Set();
      this.disconnected = false;
      this.disconnectCalls = 0;
      observers.push(this);
    }

    observe(target) {
      this.observed.add(target);
    }

    disconnect() {
      this.disconnected = true;
      this.disconnectCalls += 1;
      this.observed.clear();
    }
  }

  const windowObj = {
    location: {
      hash,
      pathname: '/',
      origin: 'https://portfolio.example'
    },
    innerHeight: 800,
    scrollY: 0,
    matchMedia(query) {
      return {
        matches: query.includes('prefers-reduced-motion') ? reduceMotion : false
      };
    },
    getComputedStyle() {
      return { scrollMarginTop: '0px' };
    },
    scrollTo() {},
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn);
    },
    setTimeout(fn, delay = 0) {
      const id = nextTimerId;
      nextTimerId += 1;
      timers.set(id, { id, fn, delay: Number(delay) || 0, due: now + (Number(delay) || 0) });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    requestAnimationFrame(cb) {
      const id = nextRafId;
      nextRafId += 1;
      rafQueue.push({ id, cb });
      return id;
    }
  };

  if (hasResizeObserver) {
    windowObj.ResizeObserver = MockResizeObserver;
  }

  const documentObj = {
    documentElement: root,
    body,
    title,
    addEventListener() {},
    removeEventListener() {},
    querySelector(selector) {
      if (selector === '[data-biz-card]') return bizCard;
      if (selector === '[data-biz-share]') return shareButton;
      if (selector === 'meta[name="author"]') return authorMetaEl;
      if (selector === '.biz-name') return bizNameEl;
      if (selector === 'link[rel="canonical"]') return canonicalEl;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getElementById() {
      return null;
    }
  };

  const navigatorObj = {};
  if (typeof shareImpl === 'function') {
    navigatorObj.share = shareImpl;
  }

  const sandbox = {
    window: windowObj,
    document: documentObj,
    navigator: navigatorObj,
    history: {
      pushState(_state, _title, url) {
        if (typeof url === 'string' && url.startsWith('#')) {
          windowObj.location.hash = url;
        }
      }
    },
    performance: {
      now: () => now
    },
    Element: class {},
    URL,
    Math,
    Number,
    Object,
    Array,
    String,
    Boolean,
    console
  };

  if (hasResizeObserver) {
    sandbox.ResizeObserver = MockResizeObserver;
  }

  vm.runInNewContext(MAIN_JS, sandbox, { filename: 'assets/main.js' });

  const dispatchWindow = (type, event = {}) => {
    const handlers = Array.from(windowListeners.get(type) ?? []);
    for (const fn of handlers) fn(event);
  };

  const advanceTime = (ms) => {
    const target = now + ms;
    while (true) {
      let next = null;
      for (const entry of timers.values()) {
        if (entry.due <= target && (!next || entry.due < next.due || (entry.due === next.due && entry.id < next.id))) {
          next = entry;
        }
      }
      if (!next) break;
      timers.delete(next.id);
      now = Math.max(now, next.due);
      next.fn();
    }
    now = target;
  };

  const runNextFrame = (timestamp) => {
    const next = rafQueue.shift();
    if (!next) return false;
    next.cb(timestamp);
    return true;
  };

  const triggerResize = () => {
    for (const observer of observers) {
      if (!observer.disconnected && observer.observed.size > 0) {
        observer.callback();
      }
    }
  };

  const setHash = (nextHash, { emitHashChange = true } = {}) => {
    windowObj.location.hash = nextHash;
    if (emitHashChange) dispatchWindow('hashchange');
  };

  return {
    bizCard,
    bizSection,
    inner,
    shareButton,
    window: windowObj,
    observers,
    activeObservers: () => observers.filter((observer) => !observer.disconnected),
    activeTimerCount: () => timers.size,
    windowListenerCount: (type) => windowListeners.get(type)?.size ?? 0,
    pendingFrameCount: () => rafQueue.length,
    getNow: () => now,
    setNow: (value) => {
      now = value;
    },
    advanceTime,
    runNextFrame,
    triggerResize,
    dispatchWindow,
    setHash
  };
}

describe('business card #card auto-flip cancellation', () => {
  it('auto-flips after 650ms when opened with #card and left untouched', () => {
    const env = createBizCardEnv({ hash: '#card' });

    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'false');
    env.advanceTime(649);
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'false');

    env.advanceTime(1);
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'true');
  });

  it('cancels pending auto-flip when user clicks the card before 650ms', () => {
    const env = createBizCardEnv({ hash: '#card' });

    env.advanceTime(200);
    env.bizCard.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 100, clientY: 100, pointerType: 'mouse' });
    env.bizCard.dispatch('pointerup', { button: 0, pointerId: 1, clientX: 100, clientY: 100, pointerType: 'mouse' });
    env.bizCard.dispatch('click');

    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'true');

    env.advanceTime(1000);
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'true');
  });

  it('cancels pending auto-flip on double click before 650ms and keeps user face', () => {
    const env = createBizCardEnv({ hash: '#card' });

    env.advanceTime(150);
    env.bizCard.dispatch('click');
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'true');

    env.advanceTime(150);
    env.bizCard.dispatch('click');
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'false');

    env.advanceTime(1000);
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'false');
  });

  it('cancels pending auto-flip on keyboard click activation without pointerdown', () => {
    const env = createBizCardEnv({ hash: '#card' });

    env.advanceTime(100);
    env.bizCard.dispatch('click');
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'true');

    env.advanceTime(1000);
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'true');
  });

  it('cancels pending auto-flip on primary press-and-hold that crosses 650ms', () => {
    const env = createBizCardEnv({ hash: '#card' });

    env.advanceTime(200);
    env.bizCard.dispatch('pointerdown', { button: 0, pointerId: 7, clientX: 120, clientY: 100, pointerType: 'touch' });

    env.advanceTime(600);
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'false');

    env.bizCard.dispatch('pointerup', { button: 0, pointerId: 7, clientX: 120, clientY: 100, pointerType: 'touch' });
    env.advanceTime(500);
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'false');
  });

  it('cancels pending auto-flip when user drags the card before 650ms', () => {
    const env = createBizCardEnv({ hash: '#card' });

    env.advanceTime(200);
    env.bizCard.dispatch('pointerdown', { button: 0, pointerId: 3, clientX: 100, clientY: 100, pointerType: 'mouse' });
    env.bizCard.dispatch('pointermove', { pointerId: 3, clientX: 280, clientY: 100, timeStamp: 1250, pointerType: 'mouse' });
    env.bizCard.dispatch('pointerup', { pointerId: 3, clientX: 280, clientY: 100, timeStamp: 1260, pointerType: 'mouse' });

    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'true');

    env.advanceTime(1000);
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'true');
  });

  it('does not cancel auto-flip on passive mouse hover or non-primary button press', () => {
    const env = createBizCardEnv({ hash: '#card' });

    env.advanceTime(100);
    env.bizCard.dispatch('pointermove', { pointerId: 1, clientX: 160, clientY: 90, pointerType: 'mouse' });
    env.bizCard.dispatch('pointerdown', { button: 2, pointerId: 1, clientX: 160, clientY: 90, pointerType: 'mouse' });

    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'false');
    env.advanceTime(600);
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'true');
  });

  it('does not flip if hash leaves #card via hashchange or history.pushState before 650ms', () => {
    const envHashChange = createBizCardEnv({ hash: '#card' });
    envHashChange.advanceTime(300);
    envHashChange.setHash('#contact', { emitHashChange: true });
    envHashChange.advanceTime(1000);
    assert.equal(envHashChange.bizCard.getAttribute('aria-pressed'), 'false');

    const envPushState = createBizCardEnv({ hash: '#card' });
    envPushState.advanceTime(300);
    envPushState.setHash('#contact', { emitHashChange: false });
    envPushState.advanceTime(1000);
    assert.equal(envPushState.bizCard.getAttribute('aria-pressed'), 'false');
  });

  it('cancels pending 0ms auto-flip in reduced-motion mode if clicked before timer runs', () => {
    const envAuto = createBizCardEnv({ hash: '#card', reduceMotion: true });
    assert.equal(envAuto.bizCard.getAttribute('aria-pressed'), 'false');
    envAuto.advanceTime(0);
    assert.equal(envAuto.bizCard.getAttribute('aria-pressed'), 'true');
    assert.equal(envAuto.bizCard.dataset.side, 'back');

    const envClicked = createBizCardEnv({ hash: '#card', reduceMotion: true });
    envClicked.bizCard.dispatch('click');
    assert.equal(envClicked.bizCard.getAttribute('aria-pressed'), 'true');
    envClicked.advanceTime(100);
    assert.equal(envClicked.bizCard.getAttribute('aria-pressed'), 'true');
  });
});

describe('business card pinCard ResizeObserver and listener cleanup', () => {
  const stopEvents = ['wheel', 'touchstart', 'keydown', 'pointerdown'];

  it('cleans up prior observer, window listeners, and timers on repeated #card hashchanges', () => {
    const env = createBizCardEnv({ hash: '#card' });

    assert.equal(env.activeObservers().length, 1);
    for (const type of stopEvents) {
      assert.equal(env.windowListenerCount(type), 1);
    }

    env.advanceTime(200);
    env.setHash('#card');
    env.advanceTime(200);
    env.setHash('#card');

    assert.equal(env.observers.length, 3);
    assert.equal(env.activeObservers().length, 1);
    assert.equal(env.observers[0].disconnected, true);
    assert.equal(env.observers[1].disconnected, true);
    assert.equal(env.observers[2].disconnected, false);

    for (const type of stopEvents) {
      assert.equal(env.windowListenerCount(type), 1, `expected 1 ${type} listener`);
    }

    // Only one pinCard 4000ms timer and one 650ms auto-flip timer should remain active.
    assert.equal(env.activeTimerCount(), 2);

    const callsBeforeResize = env.bizSection.scrollIntoViewCalls;
    env.triggerResize();
    assert.equal(env.bizSection.scrollIntoViewCalls, callsBeforeResize + 1);

    // Auto-flip fires only once (650ms after the latest #card hashchange).
    env.advanceTime(649);
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'false');
    env.advanceTime(1);
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'true');

    // No stale timer flips the card back later.
    env.advanceTime(5000);
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'true');
    assert.equal(env.activeObservers().length, 0);
    for (const type of stopEvents) {
      assert.equal(env.windowListenerCount(type), 0);
    }
    assert.equal(env.activeTimerCount(), 0);
  });

  it('stops pinning idempotently on overlapping stop events and clears the 4000ms timer', () => {
    const env = createBizCardEnv({ hash: '#card' });
    const observer = env.observers[0];

    env.dispatchWindow('touchstart');
    env.dispatchWindow('pointerdown');

    assert.equal(observer.disconnected, true);
    assert.equal(observer.disconnectCalls, 1);
    for (const type of stopEvents) {
      assert.equal(env.windowListenerCount(type), 0);
    }
    // Only the 650ms auto-flip timer remains; the 4000ms pin timer was cleared.
    assert.equal(env.activeTimerCount(), 1);
  });

  it('stops active pinCard observer when navigating away from #card', () => {
    const env = createBizCardEnv({ hash: '#card' });
    const callsInitial = env.bizSection.scrollIntoViewCalls;

    env.setHash('#contact');

    assert.equal(env.activeObservers().length, 0);
    for (const type of stopEvents) {
      assert.equal(env.windowListenerCount(type), 0);
    }
    assert.equal(env.activeTimerCount(), 0);

    env.triggerResize();
    assert.equal(env.bizSection.scrollIntoViewCalls, callsInitial);
  });

  it('works cleanly when ResizeObserver is unavailable', () => {
    const env = createBizCardEnv({ hash: '#card', hasResizeObserver: false });

    assert.equal(env.bizSection.scrollIntoViewCalls, 1);
    env.setHash('#card');
    assert.equal(env.bizSection.scrollIntoViewCalls, 2);
    env.advanceTime(650);
    assert.equal(env.bizCard.getAttribute('aria-pressed'), 'true');
  });
});

describe('business card rAF step() dt clamping', () => {
  it('steps forward with dt = 1/60 when first rAF timestamp precedes performance.now()', () => {
    const envNegative = createBizCardEnv({ startNow: 1000 });
    envNegative.bizCard.dispatch('click');
    assert.equal(envNegative.pendingFrameCount(), 1);

    // rAF timestamp is 50ms behind performance.now() (rawDt = -0.05).
    envNegative.runNextFrame(950);
    const afterNegative = parseTransform(envNegative.inner.style.transform);

    // Exact 2-substep semi-implicit Euler result for dt = 1/60 from y=0 toward 180 is 8.525 -> "8.53".
    assert.ok(Number.isFinite(afterNegative.y));
    assert.equal(afterNegative.y, 8.53);

    // Verify lastTime resynced to 950 so the next frame at 966.67ms steps normally and settles at 180deg.
    let ts = 950;
    for (let i = 0; i < 180 && envNegative.pendingFrameCount() > 0; i += 1) {
      ts += 1000 / 60;
      envNegative.runNextFrame(ts);
    }
    assert.equal(envNegative.pendingFrameCount(), 0);
    const settled = parseTransform(envNegative.inner.style.transform);
    assert.equal(Math.abs(settled.y), 180);
    assert.equal(envNegative.bizCard.dataset.side, 'back');
  });

  it('handles zero and non-finite rAF timestamps without NaN or stalling', () => {
    for (const badTimestamp of [1000, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const env = createBizCardEnv({ startNow: 1000 });
      env.bizCard.dispatch('click');
      env.runNextFrame(badTimestamp);

      const first = parseTransform(env.inner.style.transform);
      assert.ok(Number.isFinite(first.y), `expected finite y for timestamp ${String(badTimestamp)}`);
      assert.ok(first.y > 0, `expected positive y for timestamp ${String(badTimestamp)}, got ${first.y}`);

      // Next valid frame after recovery must continue advancing cleanly.
      env.runNextFrame(1000 + 1000 / 60);
      const second = parseTransform(env.inner.style.transform);
      assert.ok(Number.isFinite(second.y));
      assert.ok(second.y > first.y, `expected continued progress, got ${second.y} <= ${first.y}`);
    }
  });

  it('clamps large frame deltas to 1/30s upper bound', () => {
    const envLarge = createBizCardEnv({ startNow: 1000 });
    envLarge.bizCard.dispatch('click');
    envLarge.runNextFrame(1500);
    const afterLarge = parseTransform(envLarge.inner.style.transform);

    const envThirtyHz = createBizCardEnv({ startNow: 1000 });
    envThirtyHz.bizCard.dispatch('click');
    envThirtyHz.runNextFrame(1000 + 1000 / 30);
    const afterThirtyHz = parseTransform(envThirtyHz.inner.style.transform);

    assert.equal(afterLarge.y, afterThirtyHz.y);
  });
});

describe('business card Web Share title', () => {
  it('shares English/Latin meta[name="author"] content instead of concatenated .biz-name textContent', () => {
    const calls = [];
    const env = createBizCardEnv({
      title: 'Alex Rivera | Portfolio',
      authorMeta: 'Alex Rivera',
      bizNameText: 'AlexRivera',
      canonicalHref: 'https://portfolio.example/',
      shareImpl(payload) {
        calls.push({ ...payload });
        return Promise.resolve();
      }
    });

    assert.equal(env.shareButton.hidden, false);
    env.shareButton.dispatch('click');

    assert.deepEqual(calls, [
      {
        title: 'Alex Rivera',
        url: 'https://portfolio.example/'
      }
    ]);
  });

  it('shares Ukrainian/Cyrillic meta[name="author"] content instead of concatenated .biz-name textContent', () => {
    const calls = [];
    const env = createBizCardEnv({
      title: 'Олексій Коваленко | Портфоліо',
      authorMeta: 'Олексій Коваленко',
      bizNameText: 'ОлексійКоваленко',
      canonicalHref: 'https://portfolio.example/ua',
      shareImpl(payload) {
        calls.push({ ...payload });
        return Promise.resolve();
      }
    });

    assert.equal(env.shareButton.hidden, false);
    env.shareButton.dispatch('click');

    assert.deepEqual(calls, [
      {
        title: 'Олексій Коваленко',
        url: 'https://portfolio.example/ua'
      }
    ]);
  });

  it('normalizes leading, trailing, and repeated internal whitespace in meta[name="author"]', () => {
    const calls = [];
    const env = createBizCardEnv({
      title: 'Example Portfolio',
      authorMeta: '  Alex \t  \n  Rivera  ',
      bizNameText: 'AlexRivera',
      canonicalHref: 'https://portfolio.example/',
      shareImpl(payload) {
        calls.push({ ...payload });
        return Promise.resolve();
      }
    });

    env.shareButton.dispatch('click');

    assert.equal(calls.length, 1);
    assert.equal(calls[0].title, 'Alex Rivera');
  });

  it('falls back to document.title (never .biz-name) when meta[name="author"] is missing, lacks content, or is blank', () => {
    const cases = [
      { label: 'missing meta element', authorMeta: null },
      { label: 'missing content attribute', authorMeta: {} },
      { label: 'empty content attribute', authorMeta: '' },
      { label: 'whitespace-only content attribute', authorMeta: '   \n\t  ' }
    ];

    for (const { label, authorMeta } of cases) {
      const calls = [];
      const env = createBizCardEnv({
        title: 'Synthetic Fallback Title',
        authorMeta,
        bizNameText: 'ConcatenatedName',
        canonicalHref: 'https://portfolio.example/',
        shareImpl(payload) {
          calls.push(payload);
          return Promise.resolve();
        }
      });

      env.shareButton.dispatch('click');
      assert.equal(calls.length, 1, `${label}: expected one navigator.share call`);
      assert.equal(calls[0].title, 'Synthetic Fallback Title', `${label}: should fall back to document.title`);
      assert.notEqual(calls[0].title, 'ConcatenatedName', `${label}: must not fall back to .biz-name`);
    }
  });

  it('uses link[rel="canonical"].href when present and window.location.origin when absent', () => {
    const canonicalCalls = [];
    const envWithCanonical = createBizCardEnv({
      authorMeta: 'Alex Rivera',
      canonicalHref: 'https://portfolio.example/ua',
      shareImpl(payload) {
        canonicalCalls.push(payload);
        return Promise.resolve();
      }
    });
    envWithCanonical.shareButton.dispatch('click');
    assert.equal(canonicalCalls[0].url, 'https://portfolio.example/ua');

    const originCalls = [];
    const envWithoutCanonical = createBizCardEnv({
      authorMeta: 'Alex Rivera',
      shareImpl(payload) {
        originCalls.push(payload);
        return Promise.resolve();
      }
    });
    envWithoutCanonical.shareButton.dispatch('click');
    assert.equal(originCalls[0].url, 'https://portfolio.example');
  });

  it('keeps share button hidden without listeners when navigator.share is unavailable and swallows rejected share promises', async () => {
    const envUnavailable = createBizCardEnv({
      authorMeta: 'Alex Rivera',
      bizNameText: 'AlexRivera'
    });
    assert.equal(envUnavailable.shareButton.hidden, true);
    assert.equal(envUnavailable.shareButton.listenerCount('click'), 0);

    const envNoButton = createBizCardEnv({
      hasShareButton: false,
      authorMeta: 'Alex Rivera',
      shareImpl: () => Promise.resolve()
    });
    assert.equal(envNoButton.shareButton, null);

    let unhandled = null;
    const onUnhandled = (reason) => {
      unhandled = reason;
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const envReject = createBizCardEnv({
        authorMeta: 'Alex Rivera',
        canonicalHref: 'https://portfolio.example/',
        shareImpl: () => Promise.reject(new Error('AbortError'))
      });
      assert.equal(envReject.shareButton.hidden, false);
      envReject.shareButton.dispatch('click');

      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(unhandled, null);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('EN and UA HTML pages declare spaced author metadata, share hooks, matching bumped main.js tags, and share spaced titles', () => {
    const pages = [
      ['index.html', '../index.html'],
      ['ua/index.html', '../ua/index.html']
    ];
    const scriptVersions = new Map();

    for (const [label, relPath] of pages) {
      const html = readFileSync(new URL(relPath, import.meta.url), 'utf8');

      const authorMatch = html.match(/<meta\s+name="author"\s+content="([^"]+)">/);
      assert.ok(authorMatch, `${label}: missing <meta name="author">`);
      const authorContent = authorMatch[1].replace(/\s+/g, ' ').trim();
      assert.match(authorContent, /\S+\s+\S+/, `${label}: meta[name="author"] must contain space-separated name`);
      assert.doesNotMatch(authorContent, /<br/i, `${label}: meta[name="author"] must not contain <br>`);

      const titleMatch = html.match(/<title>([^<]+)<\/title>/);
      assert.ok(titleMatch, `${label}: missing <title>`);
      const pageTitle = titleMatch[1].trim();

      const bizNameMatch = html.match(/<span class="biz-name">([\s\S]*?)<\/span>/);
      assert.ok(bizNameMatch, `${label}: missing .biz-name`);
      assert.match(bizNameMatch[1], /<br\s*\/?>/i, `${label}: expected <br> split inside .biz-name`);
      const bizNameText = bizNameMatch[1].replace(/<[^>]+>/g, '');
      assert.equal(
        bizNameText,
        authorContent.replace(/\s+/g, ''),
        `${label}: stripped .biz-name textContent should represent the concatenated name without space`
      );

      assert.match(html, /\bdata-biz-share\b/, `${label}: missing [data-biz-share] button`);

      const scriptMatch = html.match(/<script\s+src="\/assets\/main\.js\?v=([\w-]+)"\s+defer><\/script>/);
      assert.ok(scriptMatch, `${label}: missing versioned /assets/main.js?v=... script tag`);
      assert.notEqual(scriptMatch[1], '20261226-stats', `${label}: main.js cache-busting tag must be bumped`);
      scriptVersions.set(label, scriptMatch[1]);

      const shared = [];
      const env = createBizCardEnv({
        title: pageTitle,
        authorMeta: authorContent,
        bizNameText,
        canonicalHref: 'https://portfolio.example/card',
        shareImpl(payload) {
          shared.push(payload);
          return Promise.resolve();
        }
      });

      assert.equal(env.shareButton.hidden, false, `${label}: share button should be revealed when navigator.share exists`);
      env.shareButton.dispatch('click');
      assert.equal(shared.length, 1, `${label}: clicking share button should invoke navigator.share`);
      assert.equal(shared[0].title, authorContent, `${label}: share title should equal spaced meta[name="author"]`);
      assert.notEqual(shared[0].title, bizNameText, `${label}: share title must not use concatenated .biz-name`);
    }

    assert.equal(
      scriptVersions.get('index.html'),
      scriptVersions.get('ua/index.html'),
      'index.html and ua/index.html must use the same /assets/main.js?v=... version'
    );
  });
});
