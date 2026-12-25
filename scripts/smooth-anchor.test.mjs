import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';

const MAIN_JS = readFileSync(new URL('../assets/main.js', import.meta.url), 'utf8');
const STYLES_CSS = readFileSync(new URL('../assets/styles.css', import.meta.url), 'utf8');
const INDEX_EN = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const INDEX_UA = readFileSync(new URL('../ua/index.html', import.meta.url), 'utf8');

function createHarness({
  initialUrl = 'https://portfolio.example/',
  scrollY = 0,
  reducedMotion = false
} = {}) {
  const eventsLog = [];
  const scrollCalls = [];
  const pushStateCalls = [];
  const focusCalls = [];
  const documentListeners = new Map();
  const elementsById = new Map();

  const currentUrl = new URL(initialUrl);
  const location = {
    get href() {
      return currentUrl.href;
    },
    get origin() {
      return currentUrl.origin;
    },
    get pathname() {
      return currentUrl.pathname;
    },
    get search() {
      return currentUrl.search;
    },
    get hash() {
      return currentUrl.hash;
    }
  };

  let activeElement = null;

  class Element {
    constructor(tagName, { id = '', attributes = {}, parentElement = null } = {}) {
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.parentElement = parentElement;
      this.attributes = new Map(Object.entries(attributes));
      this.listeners = new Map();
      this.classList = { add() {}, remove() {}, toggle() {} };
      if (id) elementsById.set(id, this);
    }

    hasAttribute(name) {
      return this.attributes.has(name.toLowerCase());
    }

    getAttribute(name) {
      const key = name.toLowerCase();
      return this.attributes.has(key) ? this.attributes.get(key) : null;
    }

    setAttribute(name, value) {
      this.attributes.set(name.toLowerCase(), String(value));
    }

    removeAttribute(name) {
      this.attributes.delete(name.toLowerCase());
    }

    addEventListener(type, listener, options = {}) {
      const once = Boolean(typeof options === 'object' ? options.once : false);
      const list = this.listeners.get(type) ?? [];
      list.push({ listener, once });
      this.listeners.set(type, list);
    }

    listenerCount(type) {
      return (this.listeners.get(type) ?? []).length;
    }

    dispatch(type, event = {}) {
      const list = [...(this.listeners.get(type) ?? [])];
      const remaining = [];
      for (const entry of list) {
        if (!entry.once) remaining.push(entry);
      }
      this.listeners.set(type, remaining);
      for (const entry of list) {
        entry.listener(event);
      }
    }

    closest(selector) {
      let node = this;
      while (node) {
        if (selector === 'a[href^="#"]') {
          const hrefAttr = node.getAttribute('href');
          if (node.tagName === 'A' && typeof hrefAttr === 'string' && hrefAttr.startsWith('#')) {
            return node;
          }
        }
        node = node.parentElement;
      }
      return null;
    }
  }

  class HTMLElement extends Element {
    constructor(
      tagName,
      {
        id = '',
        attributes = {},
        parentElement = null,
        rectTop = 0,
        scrollMarginTop = '0px',
        nativelyFocusable = false,
        canFocus = true,
        resolvedHref = null,
        target = ''
      } = {}
    ) {
      super(tagName, { id, attributes, parentElement });
      this.rectTop = rectTop;
      this.scrollMarginTop = scrollMarginTop;
      this.nativelyFocusable = nativelyFocusable;
      this.canFocus = canFocus;
      this._resolvedHref = resolvedHref;
      if (target) {
        this.setAttribute('target', target);
      }
    }

    get href() {
      if (this._resolvedHref !== null) return this._resolvedHref;
      const raw = this.getAttribute('href');
      if (raw === null) return '';
      return new URL(raw, location.href).href;
    }

    get target() {
      return this.getAttribute('target') ?? '';
    }

    getBoundingClientRect() {
      eventsLog.push(`rect:${this.id || this.tagName}`);
      return { top: this.rectTop, height: 100 };
    }

    focus(options) {
      eventsLog.push(`focus:${this.id || this.tagName}`);
      focusCalls.push({
        element: this,
        options: options ? { ...options } : options,
        hadTabIndexAtCall: this.hasAttribute('tabindex'),
        tabIndexAtCall: this.getAttribute('tabindex')
      });
      const isFocusable = this.canFocus && (this.nativelyFocusable || this.hasAttribute('tabindex'));
      if (isFocusable) {
        const previous = activeElement;
        activeElement = this;
        if (previous && previous !== this) {
          previous.dispatch('blur', { target: previous });
        }
      }
    }

    blur() {
      if (activeElement === this) {
        activeElement = null;
      }
      this.dispatch('blur', { target: this });
    }
  }

  const documentElement = new HTMLElement('html', { id: '' });
  documentElement.lang = 'en';
  documentElement.style = {};

  const document = {
    documentElement,
    body: new HTMLElement('body'),
    get activeElement() {
      return activeElement;
    },
    set activeElement(el) {
      activeElement = el;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getElementById(id) {
      return elementsById.get(id) ?? null;
    },
    addEventListener(type, listener) {
      const list = documentListeners.get(type) ?? [];
      list.push(listener);
      documentListeners.set(type, list);
    }
  };

  const mediaQuery = { matches: reducedMotion };

  const history = {
    pushState(state, unused, url) {
      eventsLog.push(`pushState:${url}`);
      pushStateCalls.push({ state, unused, url });
      const resolved = new URL(url, currentUrl.href);
      currentUrl.href = resolved.href;
    }
  };

  const windowObj = {
    location,
    scrollY,
    innerHeight: 900,
    matchMedia(query) {
      assert.equal(query, '(prefers-reduced-motion: reduce)');
      return mediaQuery;
    },
    getComputedStyle(el) {
      eventsLog.push(`style:${el.id || el.tagName}`);
      return { scrollMarginTop: el.scrollMarginTop ?? '0px' };
    },
    scrollTo(options) {
      eventsLog.push(`scrollTo:${options.top}`);
      scrollCalls.push(options ? { ...options } : options);
    },
    addEventListener() {},
    requestAnimationFrame() {
      return 0;
    },
    setTimeout() {
      return 0;
    },
    Element,
    HTMLElement,
    URL,
    document,
    history
  };

  const context = vm.createContext({
    window: windowObj,
    document,
    history,
    location,
    Element,
    HTMLElement,
    URL,
    navigator: {},
    performance: { now: () => 0 }
  });

  vm.runInContext(MAIN_JS, context, { filename: 'assets/main.js' });

  function dispatchClick(target, overrides = {}) {
    let defaultPrevented = Boolean(overrides.defaultPrevented);
    const event = {
      target,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      ...overrides,
      get defaultPrevented() {
        return defaultPrevented;
      },
      preventDefault() {
        defaultPrevented = true;
      }
    };

    for (const listener of documentListeners.get('click') ?? []) {
      listener(event);
    }

    return event;
  }

  return {
    Element,
    HTMLElement,
    document,
    window: windowObj,
    mediaQuery,
    eventsLog,
    scrollCalls,
    pushStateCalls,
    focusCalls,
    dispatchClick
  };
}

function hexToRgb(hex) {
  const clean = hex.trim().replace(/^#/, '');
  assert.match(clean, /^[0-9a-fA-F]{6}$/, `Expected 6-digit hex color, got ${hex}`);
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16)
  ];
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractCssVar(block, name) {
  const match = block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`));
  assert.ok(match, `Missing CSS variable ${name} in block`);
  return match[1];
}

describe('setupSmoothAnchorScroll — focus management and smooth scroll', () => {
  it('smooth-scrolls to #main, moves focus safely with temporary tabindex, and cleans up on blur', () => {
    const h = createHarness({ scrollY: 120 });
    const skipLink = new h.HTMLElement('a', {
      attributes: { class: 'skip-link', href: '#main' },
      nativelyFocusable: true
    });
    const main = new h.HTMLElement('main', { id: 'main', rectTop: 80, scrollMarginTop: '0px' });

    skipLink.focus();
    assert.equal(h.document.activeElement, skipLink);

    const event = h.dispatchClick(skipLink);

    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(h.scrollCalls, [{ top: 200, behavior: 'smooth' }]);
    assert.deepEqual(h.pushStateCalls, [{ state: null, unused: '', url: '#main' }]);
    assert.equal(h.document.activeElement, main);
    assert.equal(main.getAttribute('tabindex'), '-1');
    assert.equal(main.listenerCount('blur'), 1);

    const mainFocusCalls = h.focusCalls.filter((call) => call.element === main);
    assert.equal(mainFocusCalls.length, 2);
    assert.deepEqual(mainFocusCalls[0].options, { preventScroll: true });
    assert.deepEqual(mainFocusCalls[1].options, { preventScroll: true });

    // Measurement must occur before focus, and scrollTo after focus.
    const styleIdx = h.eventsLog.indexOf('style:main');
    const rectIdx = h.eventsLog.indexOf('rect:main');
    const firstFocusIdx = h.eventsLog.indexOf('focus:main');
    const scrollIdx = h.eventsLog.indexOf('scrollTo:200');
    assert.ok(styleIdx >= 0 && rectIdx > styleIdx && firstFocusIdx > rectIdx && scrollIdx > firstFocusIdx);

    // Blurring #main removes the temporary tabindex attribute.
    main.blur();
    assert.equal(main.hasAttribute('tabindex'), false);
    assert.equal(main.listenerCount('blur'), 0);
  });

  it('handles keyboard Enter activation and clicks originating on a child span inside an anchor', () => {
    const h = createHarness();
    const skipLink = new h.HTMLElement('a', {
      attributes: { class: 'skip-link', href: '#main' },
      nativelyFocusable: true
    });
    const labelSpan = new h.HTMLElement('span', { parentElement: skipLink });
    const main = new h.HTMLElement('main', { id: 'main', rectTop: 0 });

    const event = h.dispatchClick(labelSpan, { button: 0 });

    assert.equal(event.defaultPrevented, true);
    assert.equal(h.document.activeElement, main);
    assert.equal(main.getAttribute('tabindex'), '-1');
    main.blur();
    assert.equal(main.hasAttribute('tabindex'), false);
  });

  it('accounts for scrollMarginTop on section targets like #websites', () => {
    const h = createHarness({ scrollY: 300 });
    const navLink = new h.HTMLElement('a', { attributes: { href: '#websites' } });
    const websites = new h.HTMLElement('section', {
      id: 'websites',
      rectTop: 640,
      scrollMarginTop: '92px'
    });

    const event = h.dispatchClick(navLink);

    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(h.scrollCalls, [{ top: 848, behavior: 'smooth' }]);
    assert.deepEqual(h.pushStateCalls, [{ state: null, unused: '', url: '#websites' }]);
    assert.equal(h.document.activeElement, websites);
    assert.equal(websites.getAttribute('tabindex'), '-1');

    websites.blur();
    assert.equal(websites.hasAttribute('tabindex'), false);
  });

  it('scrolls to top: 0 and focuses #top cleanly', () => {
    const h = createHarness({ scrollY: 950 });
    const backToTop = new h.HTMLElement('a', { attributes: { href: '#top' } });
    const header = new h.HTMLElement('header', {
      id: 'top',
      rectTop: -950,
      scrollMarginTop: '92px'
    });

    const event = h.dispatchClick(backToTop);

    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(h.scrollCalls, [{ top: 0, behavior: 'smooth' }]);
    assert.deepEqual(h.pushStateCalls, [{ state: null, unused: '', url: '#top' }]);
    assert.equal(h.document.activeElement, header);
    assert.equal(header.getAttribute('tabindex'), '-1');

    header.blur();
    assert.equal(header.hasAttribute('tabindex'), false);
  });

  it('focuses natively focusable targets without adding or removing tabindex', () => {
    const h = createHarness();
    const link = new h.HTMLElement('a', { attributes: { href: '#action-btn' } });
    const button = new h.HTMLElement('button', {
      id: 'action-btn',
      rectTop: 400,
      nativelyFocusable: true
    });

    const event = h.dispatchClick(link);

    assert.equal(event.defaultPrevented, true);
    assert.equal(h.document.activeElement, button);
    assert.equal(button.hasAttribute('tabindex'), false);
    assert.equal(button.listenerCount('blur'), 0);
    assert.equal(h.focusCalls.length, 1);
    assert.deepEqual(h.focusCalls[0].options, { preventScroll: true });
  });

  it('preserves pre-existing tabindex="0" after focus and blur', () => {
    const h = createHarness();
    const link = new h.HTMLElement('a', { attributes: { href: '#calendar' } });
    const calendar = new h.HTMLElement('div', {
      id: 'calendar',
      attributes: { tabindex: '0' },
      rectTop: 500
    });

    const event = h.dispatchClick(link);

    assert.equal(event.defaultPrevented, true);
    assert.equal(h.document.activeElement, calendar);
    assert.equal(calendar.getAttribute('tabindex'), '0');
    assert.equal(calendar.listenerCount('blur'), 0);

    calendar.blur();
    assert.equal(calendar.getAttribute('tabindex'), '0');
  });

  it('cleans up temporary tabindex immediately if the target cannot receive focus', () => {
    const h = createHarness();
    const link = new h.HTMLElement('a', { attributes: { href: '#hidden-panel' } });
    const panel = new h.HTMLElement('section', {
      id: 'hidden-panel',
      rectTop: 300,
      canFocus: false
    });

    const event = h.dispatchClick(link);

    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(h.scrollCalls, [{ top: 300, behavior: 'smooth' }]);
    assert.equal(h.document.activeElement, null);
    assert.equal(panel.hasAttribute('tabindex'), false);
    assert.equal(panel.listenerCount('blur'), 0);
  });

  it('does not push a duplicate history entry when clicking the active hash again', () => {
    const h = createHarness({ initialUrl: 'https://portfolio.example/#websites', scrollY: 400 });
    const navLink = new h.HTMLElement('a', { attributes: { href: '#websites' } });
    const websites = new h.HTMLElement('section', {
      id: 'websites',
      rectTop: 200,
      scrollMarginTop: '92px'
    });

    const event = h.dispatchClick(navLink);

    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(h.scrollCalls, [{ top: 508, behavior: 'smooth' }]);
    assert.equal(h.pushStateCalls.length, 0);
    assert.equal(h.document.activeElement, websites);
  });
});

describe('setupSmoothAnchorScroll — native passthrough guards', () => {
  it('ignores modified clicks (Cmd, Ctrl, Shift, Alt)', () => {
    for (const modifier of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) {
      const h = createHarness();
      const link = new h.HTMLElement('a', { attributes: { href: '#websites' } });
      new h.HTMLElement('section', { id: 'websites', rectTop: 600 });

      const event = h.dispatchClick(link, { [modifier]: true });

      assert.equal(event.defaultPrevented, false, `${modifier} should not call preventDefault`);
      assert.equal(h.scrollCalls.length, 0, `${modifier} should not scroll`);
      assert.equal(h.pushStateCalls.length, 0, `${modifier} should not pushState`);
      assert.equal(h.focusCalls.length, 0, `${modifier} should not move focus`);
    }
  });

  it('ignores non-primary mouse buttons (middle and right click)', () => {
    for (const button of [1, 2]) {
      const h = createHarness();
      const link = new h.HTMLElement('a', { attributes: { href: '#websites' } });
      new h.HTMLElement('section', { id: 'websites', rectTop: 600 });

      const event = h.dispatchClick(link, { button });

      assert.equal(event.defaultPrevented, false, `button=${button} should not call preventDefault`);
      assert.equal(h.scrollCalls.length, 0);
      assert.equal(h.pushStateCalls.length, 0);
      assert.equal(h.focusCalls.length, 0);
    }
  });

  it('ignores already defaultPrevented clicks, download links, and non-self targets, while handling _self', () => {
    const h = createHarness();
    const section = new h.HTMLElement('section', { id: 'websites', rectTop: 500 });

    const normalLink = new h.HTMLElement('a', { attributes: { href: '#websites' } });
    h.dispatchClick(normalLink, { defaultPrevented: true });
    assert.equal(h.scrollCalls.length, 0);

    const downloadLink = new h.HTMLElement('a', { attributes: { href: '#websites', download: '' } });
    const dlEvent = h.dispatchClick(downloadLink);
    assert.equal(dlEvent.defaultPrevented, false);
    assert.equal(h.scrollCalls.length, 0);

    const blankLink = new h.HTMLElement('a', {
      attributes: { href: '#websites' },
      target: '_blank'
    });
    const blankEvent = h.dispatchClick(blankLink);
    assert.equal(blankEvent.defaultPrevented, false);
    assert.equal(h.scrollCalls.length, 0);

    const selfLink = new h.HTMLElement('a', {
      attributes: { href: '#websites' },
      target: '_self'
    });
    const selfEvent = h.dispatchClick(selfLink);
    assert.equal(selfEvent.defaultPrevented, true);
    assert.equal(h.scrollCalls.length, 1);
    assert.equal(h.document.activeElement, section);
  });

  it('ignores empty #, missing targets, cross-document URLs, and malformed percent-encoded hashes', () => {
    const h = createHarness({ initialUrl: 'https://portfolio.example/' });
    new h.HTMLElement('main', { id: 'main', rectTop: 100 });

    const cases = [
      new h.HTMLElement('a', { attributes: { href: '#' } }),
      new h.HTMLElement('a', { attributes: { href: '#does-not-exist' } }),
      new h.HTMLElement('a', {
        attributes: { href: '#main' },
        resolvedHref: 'https://portfolio.example/ua/#main'
      }),
      new h.HTMLElement('a', {
        attributes: { href: '#main' },
        resolvedHref: 'https://portfolio.example/?lang=en#main'
      }),
      new h.HTMLElement('a', {
        attributes: { href: '#main' },
        resolvedHref: 'https://other.example/#main'
      }),
      new h.HTMLElement('a', { attributes: { href: '#%E0%A4%A' } })
    ];

    for (const link of cases) {
      const event = h.dispatchClick(link);
      assert.equal(event.defaultPrevented, false);
    }

    assert.equal(h.scrollCalls.length, 0);
    assert.equal(h.pushStateCalls.length, 0);
    assert.equal(h.focusCalls.length, 0);
  });

  it('respects prefers-reduced-motion both initially and when toggled dynamically', () => {
    const initialReduced = createHarness({ reducedMotion: true });
    const linkA = new initialReduced.HTMLElement('a', { attributes: { href: '#main' } });
    new initialReduced.HTMLElement('main', { id: 'main', rectTop: 100 });

    const eventA = initialReduced.dispatchClick(linkA);
    assert.equal(eventA.defaultPrevented, false);
    assert.equal(initialReduced.scrollCalls.length, 0);

    // Dynamic toggle: starts false, toggles to true, then back to false.
    const dynamic = createHarness({ reducedMotion: false });
    const linkB = new dynamic.HTMLElement('a', { attributes: { href: '#main' } });
    const mainB = new dynamic.HTMLElement('main', { id: 'main', rectTop: 100 });

    dynamic.mediaQuery.matches = true;
    const skipped = dynamic.dispatchClick(linkB);
    assert.equal(skipped.defaultPrevented, false);
    assert.equal(dynamic.scrollCalls.length, 0);

    dynamic.mediaQuery.matches = false;
    const handled = dynamic.dispatchClick(linkB);
    assert.equal(handled.defaultPrevented, true);
    assert.equal(dynamic.scrollCalls.length, 1);
    assert.equal(dynamic.document.activeElement, mainB);
  });
});

describe('CSS and HTML contracts for .skip-link and asset cache-busting', () => {
  it('styles .skip-link with var(--surface), border, focus-visible outline, and safe [tabindex="-1"] focus guard', () => {
    const skipLinkRule = STYLES_CSS.match(/\.skip-link\s*\{([^}]+)\}/);
    assert.ok(skipLinkRule, 'Expected .skip-link rule in assets/styles.css');
    assert.match(skipLinkRule[1], /background:\s*var\(--surface\)\s*;/);
    assert.doesNotMatch(skipLinkRule[1], /background:\s*var\(--white\)\s*;/);
    assert.match(skipLinkRule[1], /color:\s*var\(--ink\)\s*;/);
    assert.match(skipLinkRule[1], /border:\s*1px solid var\(--line\)\s*;/);

    const focusVisibleRule = STYLES_CSS.match(/\.skip-link:focus-visible\s*\{([^}]+)\}/);
    assert.ok(focusVisibleRule, 'Expected .skip-link:focus-visible rule in assets/styles.css');
    assert.match(focusVisibleRule[1], /outline:\s*2px solid var\(--accent\)\s*;/);
    assert.match(focusVisibleRule[1], /outline-offset:\s*2px\s*;/);

    const tabIndexGuard = STYLES_CSS.match(/\[tabindex="-1"\]:focus:not\(:focus-visible\)\s*\{([^}]+)\}/);
    assert.ok(tabIndexGuard, 'Expected [tabindex="-1"]:focus:not(:focus-visible) rule in assets/styles.css');
    assert.match(tabIndexGuard[1], /outline:\s*none\s*;/);
  });

  it('meets WCAG AAA text contrast for .skip-link and AA non-text contrast for focus outline in light and dark modes', () => {
    const lightRoot = STYLES_CSS.match(/:root\s*\{([^}]+)\}/);
    const mediaDarkRoot = STYLES_CSS.match(/:root:not\(\[data-theme="light"\]\)\s*\{([^}]+)\}/);
    const explicitDarkRoot = STYLES_CSS.match(/:root\[data-theme="dark"\]\s*\{([^}]+)\}/);

    assert.ok(lightRoot && mediaDarkRoot && explicitDarkRoot, 'Expected light and dark theme token blocks');

    const heroDarkBg = '#151411';

    for (const [label, block] of [
      ['light', lightRoot[1]],
      ['prefers-color-scheme: dark', mediaDarkRoot[1]],
      ['data-theme="dark"', explicitDarkRoot[1]]
    ]) {
      const ink = extractCssVar(block, '--ink');
      const surface = extractCssVar(block, '--surface');
      const accent = extractCssVar(block, '--accent');

      const textContrast = contrastRatio(ink, surface);
      assert.ok(
        textContrast >= 7.0,
        `${label}: expected --ink (${ink}) on --surface (${surface}) >= 7.0 (AAA), got ${textContrast.toFixed(2)}`
      );

      const outlineContrast = contrastRatio(accent, heroDarkBg);
      assert.ok(
        outlineContrast >= 3.0,
        `${label}: expected --accent (${accent}) on hero (${heroDarkBg}) >= 3.0, got ${outlineContrast.toFixed(2)}`
      );
    }
  });

  it('keeps EN and UA HTML skip-link landmarks and bumped ?v= cache-busting query strings in sync', () => {
    for (const [name, html] of [
      ['index.html', INDEX_EN],
      ['ua/index.html', INDEX_UA]
    ]) {
      assert.match(html, /<a class="skip-link" href="#main">/, `${name}: missing skip link`);
      assert.match(html, /<main id="main">/, `${name}: missing <main id="main"> without static tabindex`);
      assert.match(
        html,
        /<link rel="stylesheet" href="\/assets\/styles\.css\?v=20261220-skiplink">/,
        `${name}: missing bumped styles.css ?v=`
      );
      assert.match(
        html,
        /<script src="\/assets\/main\.js\?v=20261220-skiplink" defer><\/script>/,
        `${name}: missing bumped main.js ?v=`
      );
    }
  });
});
