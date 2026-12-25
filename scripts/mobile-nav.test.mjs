import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';

const MAIN_JS_SOURCE = readFileSync(new URL('../assets/main.js', import.meta.url), 'utf8');
const EN_HTML = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const UA_HTML = readFileSync(new URL('../ua/index.html', import.meta.url), 'utf8');

function createClassList() {
  const classes = new Set();
  return {
    add(...names) {
      for (const name of names) {
        if (name) classes.add(name);
      }
    },
    remove(...names) {
      for (const name of names) classes.delete(name);
    },
    contains(name) {
      return classes.has(name);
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
    }
  };
}

function createHarness({
  isMobile = true,
  reducedMotion = false,
  lang = 'en',
  pageUrl = 'https://portfolio.example/',
  includeMenuButton = true,
  includeNav = true,
  includeModals = false
} = {}) {
  const scrollCalls = [];
  const pushStateCalls = [];
  const storage = new Map();
  const mediaQueries = new Map();
  const baseUrl = new URL(pageUrl);

  class FakeEventTarget {
    constructor() {
      this._listeners = new Map();
    }

    addEventListener(type, listener) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(listener);
    }

    removeEventListener(type, listener) {
      const list = this._listeners.get(type);
      if (!list) return;
      const index = list.indexOf(listener);
      if (index !== -1) list.splice(index, 1);
    }

    _invokeListeners(event) {
      const list = this._listeners.get(event.type);
      if (!list) return;
      for (const listener of [...list]) {
        event.currentTarget = this;
        listener.call(this, event);
      }
    }
  }

  class FakeNode extends FakeEventTarget {
    constructor(nodeType) {
      super();
      this.nodeType = nodeType;
      this.parentNode = null;
      this.childNodes = [];
    }

    get parentElement() {
      return this.parentNode instanceof FakeElement ? this.parentNode : null;
    }

    appendChild(child) {
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }

    append(...children) {
      for (const child of children) this.appendChild(child);
    }

    contains(node) {
      let current = node;
      while (current) {
        if (current === this) return true;
        current = current.parentNode;
      }
      return false;
    }
  }

  class FakeText extends FakeNode {
    constructor(text) {
      super(3);
      this.textContent = text;
    }
  }

  class FakeElement extends FakeNode {
    constructor(tagName, attrs = {}) {
      super(1);
      this.tagName = tagName.toUpperCase();
      this._attrs = new Map();
      this.classList = createClassList();
      this.dataset = {};
      this.style = {
        _props: new Map(),
        scrollBehavior: '',
        setProperty(name, value) {
          this._props.set(name, String(value));
        },
        getPropertyValue(name) {
          return this._props.get(name) || '';
        }
      };
      this.hidden = false;
      this.focusCalls = 0;
      this.attributeWrites = 0;
      this.offsetParent = {};
      this._rect = { top: 420, left: 0, width: 320, height: 120 };

      for (const [key, value] of Object.entries(attrs)) {
        if (key === 'class') {
          for (const cls of value.split(/\s+/).filter(Boolean)) {
            this.classList.add(cls);
          }
        } else {
          this._attrs.set(key, String(value));
          if (key.startsWith('data-')) {
            const camel = key
              .slice(5)
              .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
            this.dataset[camel] = String(value);
          }
        }
      }
      // Initial markup attributes should not count as runtime mutations.
      this.attributeWrites = 0;
    }

    get id() {
      return this._attrs.get('id') || '';
    }

    set id(value) {
      this._attrs.set('id', String(value));
    }

    get href() {
      const raw = this._attrs.get('href');
      if (raw === undefined) return '';
      return new URL(raw, baseUrl).href;
    }

    set href(value) {
      this._attrs.set('href', String(value));
    }

    getAttribute(name) {
      return this._attrs.has(name) ? this._attrs.get(name) : null;
    }

    setAttribute(name, value) {
      this.attributeWrites += 1;
      this._attrs.set(name, String(value));
    }

    removeAttribute(name) {
      this.attributeWrites += 1;
      this._attrs.delete(name);
    }

    hasAttribute(name) {
      return this._attrs.has(name);
    }

    toggleAttribute(name, force) {
      this.attributeWrites += 1;
      const shouldSet = force === undefined ? !this._attrs.has(name) : Boolean(force);
      if (shouldSet) {
        this._attrs.set(name, '');
        return true;
      }
      this._attrs.delete(name);
      return false;
    }

    focus() {
      this.focusCalls += 1;
      doc.activeElement = this;
    }

    getBoundingClientRect() {
      return { ...this._rect };
    }

    matches(selector) {
      const trimmed = selector.trim();
      if (trimmed.includes(',')) {
        return trimmed.split(',').some((part) => this.matches(part));
      }
      if (trimmed === 'a[href]') {
        return this.tagName === 'A' && this.hasAttribute('href');
      }
      if (trimmed === 'a[href^="#"]') {
        return (
          this.tagName === 'A' &&
          this.hasAttribute('href') &&
          this.getAttribute('href').startsWith('#')
        );
      }
      if (trimmed === 'button:not([disabled])') {
        return this.tagName === 'BUTTON' && !this.hasAttribute('disabled');
      }
      if (trimmed.startsWith('#')) {
        return this.id === trimmed.slice(1);
      }
      if (trimmed.startsWith('.')) {
        return this.classList.contains(trimmed.slice(1));
      }
      const tagAndAttr = /^([a-z]+)\[([^\]]+)\]$/i.exec(trimmed);
      if (tagAndAttr) {
        return this.tagName === tagAndAttr[1].toUpperCase() && this.hasAttribute(tagAndAttr[2]);
      }
      const attrOnly = /^\[([^\]]+)\]$/.exec(trimmed);
      if (attrOnly) {
        return this.hasAttribute(attrOnly[1]);
      }
      return this.tagName === trimmed.toUpperCase();
    }

    closest(selector) {
      let current = this;
      while (current instanceof FakeElement) {
        if (current.matches(selector)) return current;
        current = current.parentElement;
      }
      return null;
    }

    _walk(visitor) {
      for (const child of this.childNodes) {
        if (child instanceof FakeElement) {
          visitor(child);
          child._walk(visitor);
        }
      }
    }

    querySelectorAll(selector) {
      const parts = selector.trim().split(/\s+/);
      const results = [];
      this._walk((el) => {
        if (parts.length === 1) {
          if (el.matches(parts[0])) results.push(el);
        } else if (parts.length === 2) {
          if (el.matches(parts[1]) && el.parentElement?.closest(parts[0])) {
            results.push(el);
          }
        }
      });
      return results;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  }

  class FakeDocument extends FakeNode {
    constructor() {
      super(9);
      this.documentElement = new FakeElement('html', { lang });
      this.documentElement.scrollHeight = 2400;
      this.body = new FakeElement('body');
      this.documentElement.appendChild(this.body);
      this.appendChild(this.documentElement);
      this.activeElement = this.body;
      this.title = 'Portfolio Example';
    }

    createElement(tagName) {
      return new FakeElement(tagName);
    }

    getElementById(id) {
      return this.documentElement.querySelector(`#${id}`);
    }

    querySelector(selector) {
      return this.documentElement.querySelector(selector);
    }

    querySelectorAll(selector) {
      return this.documentElement.querySelectorAll(selector);
    }
  }

  const doc = new FakeDocument();

  const header = new FakeElement('header', { class: 'site-header', id: 'top' });
  const brandLink = new FakeElement('a', { class: 'brand', href: '/' });
  header.appendChild(brandLink);

  let menuButton = null;
  let menuBarSpan = null;
  if (includeMenuButton) {
    menuButton = new FakeElement('button', {
      class: 'menu-button',
      type: 'button',
      'aria-label': 'Toggle navigation',
      'aria-expanded': 'false',
      'data-menu-button': ''
    });
    menuBarSpan = new FakeElement('span');
    menuButton.append(menuBarSpan, new FakeElement('span'), new FakeElement('span'));
    header.appendChild(menuButton);
  }

  let nav = null;
  let timelineLink = null;
  let timelineLinkText = null;
  let timelineLinkSpan = null;
  let cvLink = null;
  let themeToggle = null;
  let themeIconSvg = null;
  let languageSwitch = null;
  let langSeparator = null;
  let langUaLink = null;

  if (includeNav) {
    nav = new FakeElement('nav', {
      class: 'nav',
      'aria-label': 'Primary navigation',
      'data-nav': ''
    });

    timelineLink = new FakeElement('a', { href: '#timeline' });
    timelineLinkText = new FakeText('Timeline');
    timelineLinkSpan = new FakeElement('span');
    timelineLink.append(timelineLinkText, timelineLinkSpan);

    cvLink = new FakeElement('a', {
      class: 'nav-cv',
      href: '/files/cv-sample.pdf',
      download: ''
    });

    themeToggle = new FakeElement('button', {
      class: 'theme-toggle',
      type: 'button',
      'data-theme-toggle': ''
    });
    themeIconSvg = new FakeElement('svg', { class: 'theme-icon' });
    themeToggle.appendChild(themeIconSvg);

    languageSwitch = new FakeElement('span', { class: 'language-switch' });
    const langEnLink = new FakeElement('a', { href: '/', 'aria-current': 'page' });
    langSeparator = new FakeElement('span');
    langUaLink = new FakeElement('a', { href: '/ua/' });
    languageSwitch.append(langEnLink, langSeparator, langUaLink);

    nav.append(timelineLink, cvLink, themeToggle, languageSwitch);
    header.appendChild(nav);
  }

  const main = new FakeElement('main', { id: 'main' });
  const heroSection = new FakeElement('section', { class: 'hero' });
  const outsideButton = new FakeElement('button', { type: 'button', class: 'button' });
  const timelineSection = new FakeElement('section', { id: 'timeline' });
  timelineSection._rect = { top: 640, left: 0, width: 390, height: 800 };
  heroSection.appendChild(outsideButton);
  main.append(heroSection, timelineSection);

  doc.body.append(header, main);

  let previewModal = null;
  let previewTrigger = null;
  let previewClose = null;
  let caseModal = null;
  let caseTrigger = null;
  let caseClose = null;

  if (includeModals) {
    previewTrigger = new FakeElement('button', {
      type: 'button',
      'data-preview-image': '/images/sample.webp',
      'data-preview-title': 'Sample Project',
      'data-preview-url': 'https://project.example/'
    });
    previewModal = new FakeElement('div', { id: 'site-preview', 'aria-hidden': 'true' });
    previewClose = new FakeElement('button', {
      type: 'button',
      class: 'preview-close',
      'data-preview-close': ''
    });
    previewModal.append(
      new FakeElement('img', { 'data-preview-image': '' }),
      new FakeElement('iframe', { 'data-preview-iframe': '' }),
      new FakeElement('div', { 'data-preview-snapshot': '' }),
      new FakeElement('p', { 'data-preview-note': '' }),
      new FakeElement('h2', { 'data-preview-title': '' }),
      new FakeElement('p', { 'data-preview-summary': '' }),
      new FakeElement('span', { 'data-preview-status': '' }),
      new FakeElement('span', { 'data-preview-role': '' }),
      new FakeElement('span', { 'data-preview-year': '' }),
      new FakeElement('span', { 'data-preview-domain': '' }),
      new FakeElement('span', { 'data-preview-mode': '' }),
      new FakeElement('a', { 'data-preview-url': '' }),
      new FakeElement('button', { 'data-preview-case': '' }),
      previewClose
    );

    caseTrigger = new FakeElement('button', {
      type: 'button',
      'data-case-open': 'sample-case-study'
    });
    caseModal = new FakeElement('div', {
      id: 'sample-case-study',
      class: 'case-study-modal',
      'aria-hidden': 'true'
    });
    caseClose = new FakeElement('button', {
      type: 'button',
      class: 'preview-close',
      'data-case-close': ''
    });
    caseModal.appendChild(caseClose);

    main.append(previewTrigger, caseTrigger);
    doc.body.append(previewModal, caseModal);
  }

  function createMediaQueryList(query, initialMatches) {
    const target = new FakeEventTarget();
    const mql = {
      media: query,
      matches: initialMatches,
      addEventListener(type, listener) {
        target.addEventListener(type, listener);
      },
      removeEventListener(type, listener) {
        target.removeEventListener(type, listener);
      },
      _emitChange(nextMatches) {
        mql.matches = nextMatches;
        target._invokeListeners({
          type: 'change',
          matches: nextMatches,
          media: query
        });
      }
    };
    mediaQueries.set(query, mql);
    return mql;
  }

  const windowTarget = new FakeEventTarget();
  const win = {
    document: doc,
    location: {
      href: baseUrl.href,
      origin: baseUrl.origin,
      pathname: baseUrl.pathname,
      search: baseUrl.search,
      hash: baseUrl.hash
    },
    innerHeight: 844,
    scrollY: 0,
    scrollTo(options) {
      scrollCalls.push({ ...options });
    },
    getComputedStyle() {
      return { scrollMarginTop: '80px' };
    },
    requestAnimationFrame(cb) {
      cb(16);
      return 1;
    },
    setTimeout,
    clearTimeout,
    addEventListener(type, listener) {
      windowTarget.addEventListener(type, listener);
    },
    removeEventListener(type, listener) {
      windowTarget.removeEventListener(type, listener);
    },
    matchMedia(query) {
      if (mediaQueries.has(query)) return mediaQueries.get(query);
      if (query === '(max-width: 920px)') {
        return createMediaQueryList(query, isMobile);
      }
      if (query === '(prefers-reduced-motion: reduce)') {
        return createMediaQueryList(query, reducedMotion);
      }
      return createMediaQueryList(query, false);
    }
  };

  const sandbox = {
    window: win,
    document: doc,
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    history: {
      pushState(state, title, url) {
        pushStateCalls.push({ state, title, url });
      }
    },
    localStorage: {
      getItem(key) {
        return storage.has(key) ? storage.get(key) : null;
      },
      setItem(key, value) {
        storage.set(key, String(value));
      },
      removeItem(key) {
        storage.delete(key);
      }
    },
    navigator: {},
    URL,
    Intl,
    performance,
    console,
    setTimeout,
    clearTimeout
  };
  sandbox.globalThis = sandbox;

  const context = vm.createContext(sandbox);
  const script = new vm.Script(MAIN_JS_SOURCE, { filename: 'assets/main.js' });
  script.runInContext(context);

  function dispatch(target, type, props = {}) {
    const event = {
      type,
      target,
      currentTarget: null,
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
      ...props
    };

    const path = [];
    let current = target;
    while (current) {
      path.push(current);
      current = current.parentNode;
    }
    if (path.at(-1) !== doc) path.push(doc);
    path.push(windowTarget);

    for (const node of path) {
      node._invokeListeners(event);
    }
    return event;
  }

  return {
    doc,
    win,
    elements: {
      header,
      brandLink,
      menuButton,
      menuBarSpan,
      nav,
      timelineLink,
      timelineLinkText,
      timelineLinkSpan,
      cvLink,
      themeToggle,
      themeIconSvg,
      languageSwitch,
      langSeparator,
      langUaLink,
      main,
      heroSection,
      outsideButton,
      timelineSection,
      previewModal,
      previewTrigger,
      previewClose,
      caseModal,
      caseTrigger,
      caseClose
    },
    scrollCalls,
    pushStateCalls,
    storage,
    dispatch,
    click(target, props = {}) {
      return dispatch(target, 'click', { button: 0, ...props });
    },
    pointerdown(target, props = {}) {
      return dispatch(target, 'pointerdown', { isPrimary: true, ...props });
    },
    keydown(key, target = doc, props = {}) {
      return dispatch(target, 'keydown', { key, ...props });
    },
    setMobileViewport(matches) {
      const mql = mediaQueries.get('(max-width: 920px)');
      assert.ok(mql, 'expected (max-width: 920px) matchMedia query to be registered');
      mql._emitChange(matches);
    }
  };
}

function assertMenuOpen(elements) {
  assert.equal(elements.menuButton.getAttribute('aria-expanded'), 'true');
  assert.equal(elements.nav.hasAttribute('data-open'), true);
}

function assertMenuClosed(elements) {
  assert.equal(elements.menuButton.getAttribute('aria-expanded'), 'false');
  assert.equal(elements.nav.hasAttribute('data-open'), false);
}

describe('mobile nav toggle behavior', () => {
  it('opens and closes cleanly on menuButton click and inner span click', () => {
    const h = createHarness({ isMobile: true });
    assertMenuClosed(h.elements);

    // Clicking the button directly opens the menu; document click listener does not re-close it.
    h.pointerdown(h.elements.menuButton);
    h.click(h.elements.menuButton);
    assertMenuOpen(h.elements);

    // Clicking the button again closes it cleanly (pointerdown inside button does not double-toggle).
    h.pointerdown(h.elements.menuButton);
    assertMenuOpen(h.elements);
    h.click(h.elements.menuButton);
    assertMenuClosed(h.elements);

    // Clicking an inner hamburger <span> opens and closes the menu without racing.
    h.pointerdown(h.elements.menuBarSpan);
    h.click(h.elements.menuBarSpan);
    assertMenuOpen(h.elements);

    h.pointerdown(h.elements.menuBarSpan);
    assertMenuOpen(h.elements);
    h.click(h.elements.menuBarSpan);
    assertMenuClosed(h.elements);
  });
});

describe('mobile nav link click dismissal', () => {
  it('closes on section anchor click, does not refocus menu button, and preserves smooth scroll', () => {
    const h = createHarness({ isMobile: true, reducedMotion: false });
    h.click(h.elements.menuButton);
    assertMenuOpen(h.elements);

    const event = h.click(h.elements.timelineLink);

    assertMenuClosed(h.elements);
    assert.equal(h.elements.menuButton.focusCalls, 0);
    assert.equal(event.defaultPrevented, true);
    assert.equal(h.scrollCalls.length, 1);
    assert.deepEqual(h.scrollCalls[0], { top: 560, behavior: 'smooth' });
    assert.deepEqual(h.pushStateCalls, [{ state: null, title: '', url: '#timeline' }]);
  });

  it('closes when clicking a nested element or Text node inside a nav link', () => {
    const h = createHarness({ isMobile: true });

    h.click(h.elements.menuButton);
    h.click(h.elements.timelineLinkSpan);
    assertMenuClosed(h.elements);
    assert.equal(h.elements.menuButton.focusCalls, 0);

    h.click(h.elements.menuButton);
    h.click(h.elements.timelineLinkText);
    assertMenuClosed(h.elements);
    assert.equal(h.elements.menuButton.focusCalls, 0);
  });

  it('closes on Download CV link and language switch link clicks without refocusing menu button', () => {
    const h = createHarness({ isMobile: true });

    h.click(h.elements.menuButton);
    h.click(h.elements.cvLink);
    assertMenuClosed(h.elements);
    assert.equal(h.elements.menuButton.focusCalls, 0);

    h.click(h.elements.menuButton);
    h.click(h.elements.langUaLink);
    assertMenuClosed(h.elements);
    assert.equal(h.elements.menuButton.focusCalls, 0);
  });

  it('keeps menu open when clicking the theme toggle button or its SVG child and still cycles theme', () => {
    const h = createHarness({ isMobile: true });
    h.click(h.elements.menuButton);
    assertMenuOpen(h.elements);

    assert.equal(h.elements.themeToggle.dataset.mode, 'auto');

    h.pointerdown(h.elements.themeToggle);
    h.click(h.elements.themeToggle);
    assertMenuOpen(h.elements);
    assert.equal(h.elements.themeToggle.dataset.mode, 'light');
    assert.equal(h.doc.documentElement.getAttribute('data-theme'), 'light');

    h.pointerdown(h.elements.themeIconSvg);
    h.click(h.elements.themeIconSvg);
    assertMenuOpen(h.elements);
    assert.equal(h.elements.themeToggle.dataset.mode, 'dark');
    assert.equal(h.doc.documentElement.getAttribute('data-theme'), 'dark');
  });

  it('keeps menu open when clicking nav background padding or language separator', () => {
    const h = createHarness({ isMobile: true });
    h.click(h.elements.menuButton);
    assertMenuOpen(h.elements);

    h.pointerdown(h.elements.nav);
    h.click(h.elements.nav);
    assertMenuOpen(h.elements);

    h.pointerdown(h.elements.langSeparator);
    h.click(h.elements.langSeparator);
    assertMenuOpen(h.elements);
  });

  it('still closes on anchor click when prefers-reduced-motion is enabled', () => {
    const h = createHarness({ isMobile: true, reducedMotion: true });
    h.click(h.elements.menuButton);
    assertMenuOpen(h.elements);

    const event = h.click(h.elements.timelineLink);

    assertMenuClosed(h.elements);
    assert.equal(event.defaultPrevented, false);
    assert.equal(h.scrollCalls.length, 0);
  });
});

describe('mobile nav Escape key dismissal', () => {
  it('closes open menu on Escape and refocuses the menu toggle button', () => {
    const h = createHarness({ isMobile: true });
    h.click(h.elements.menuButton);
    assertMenuOpen(h.elements);

    h.keydown('Escape');

    assertMenuClosed(h.elements);
    assert.equal(h.elements.menuButton.focusCalls, 1);
    assert.equal(h.doc.activeElement, h.elements.menuButton);
  });

  it('ignores non-Escape keys while menu is open', () => {
    const h = createHarness({ isMobile: true });
    h.click(h.elements.menuButton);
    assertMenuOpen(h.elements);

    h.keydown('Tab');
    h.keydown('Enter');
    h.keydown('ArrowDown');

    assertMenuOpen(h.elements);
    assert.equal(h.elements.menuButton.focusCalls, 0);
  });

  it('is a no-op when pressing Escape while menu is already closed', () => {
    const h = createHarness({ isMobile: true });
    assertMenuClosed(h.elements);

    const beforeButtonWrites = h.elements.menuButton.attributeWrites;
    const beforeNavWrites = h.elements.nav.attributeWrites;

    h.keydown('Escape');

    assertMenuClosed(h.elements);
    assert.equal(h.elements.menuButton.focusCalls, 0);
    assert.equal(h.elements.menuButton.attributeWrites, beforeButtonWrites);
    assert.equal(h.elements.nav.attributeWrites, beforeNavWrites);
  });

  it('does not steal Escape or focus from an open preview modal or case-study modal', () => {
    const h = createHarness({ isMobile: true, includeModals: true });

    // Open preview modal while menu also happens to be open.
    h.click(h.elements.previewTrigger);
    assert.equal(h.doc.body.classList.contains('preview-open'), true);
    h.elements.menuButton.setAttribute('aria-expanded', 'true');
    h.elements.nav.toggleAttribute('data-open', true);

    h.keydown('Escape');

    assert.equal(h.doc.body.classList.contains('preview-open'), false);
    assert.equal(h.elements.menuButton.focusCalls, 0);
    assert.equal(h.doc.activeElement, h.elements.previewTrigger);
    assertMenuOpen(h.elements);

    // Reset menu, then verify case-study modal precedence.
    h.click(h.elements.menuButton);
    assertMenuClosed(h.elements);

    h.click(h.elements.caseTrigger);
    assert.equal(h.doc.body.classList.contains('case-open'), true);
    h.elements.menuButton.setAttribute('aria-expanded', 'true');
    h.elements.nav.toggleAttribute('data-open', true);

    h.keydown('Escape');

    assert.equal(h.doc.body.classList.contains('case-open'), false);
    assert.equal(h.elements.menuButton.focusCalls, 0);
    assert.equal(h.doc.activeElement, h.elements.caseTrigger);
    assertMenuOpen(h.elements);
  });
});

describe('mobile nav outside click and pointerdown dismissal', () => {
  it('closes on outside clicks on main, brand link, and outside button without refocusing menuButton', () => {
    const h = createHarness({ isMobile: true });

    for (const target of [h.elements.main, h.elements.brandLink, h.elements.outsideButton]) {
      h.click(h.elements.menuButton);
      assertMenuOpen(h.elements);

      h.click(target);

      assertMenuClosed(h.elements);
      assert.equal(h.elements.menuButton.focusCalls, 0);
    }
  });

  it('closes on primary pointerdown outside (iOS Safari non-interactive tap) and ignores secondary pointerdown', () => {
    const h = createHarness({ isMobile: true });
    h.click(h.elements.menuButton);
    assertMenuOpen(h.elements);

    // Secondary touch pointer should not close the menu.
    h.pointerdown(h.elements.heroSection, { isPrimary: false });
    assertMenuOpen(h.elements);

    // Primary pointerdown on non-interactive section closes menu without focusing menuButton.
    h.pointerdown(h.elements.heroSection, { isPrimary: true });
    assertMenuClosed(h.elements);
    assert.equal(h.elements.menuButton.focusCalls, 0);

    // Subsequent click after pointerdown is an idempotent no-op.
    const beforeButtonWrites = h.elements.menuButton.attributeWrites;
    const beforeNavWrites = h.elements.nav.attributeWrites;
    h.click(h.elements.heroSection);
    assertMenuClosed(h.elements);
    assert.equal(h.elements.menuButton.attributeWrites, beforeButtonWrites);
    assert.equal(h.elements.nav.attributeWrites, beforeNavWrites);
  });

  it('is a no-op when clicking or tapping outside while menu is already closed', () => {
    const h = createHarness({ isMobile: true });
    const beforeButtonWrites = h.elements.menuButton.attributeWrites;
    const beforeNavWrites = h.elements.nav.attributeWrites;

    h.pointerdown(h.elements.main);
    h.click(h.elements.main);

    assertMenuClosed(h.elements);
    assert.equal(h.elements.menuButton.focusCalls, 0);
    assert.equal(h.elements.menuButton.attributeWrites, beforeButtonWrites);
    assert.equal(h.elements.nav.attributeWrites, beforeNavWrites);
  });
});

describe('desktop isolation and breakpoint transitions', () => {
  it('leaves desktop navigation completely untouched while smooth scrolling continues to work', () => {
    const h = createHarness({ isMobile: false });
    assertMenuClosed(h.elements);

    const beforeButtonWrites = h.elements.menuButton.attributeWrites;
    const beforeNavWrites = h.elements.nav.attributeWrites;

    h.click(h.elements.timelineLink);
    h.pointerdown(h.elements.main);
    h.click(h.elements.main);
    h.keydown('Escape');

    assertMenuClosed(h.elements);
    assert.equal(h.elements.menuButton.focusCalls, 0);
    assert.equal(h.elements.menuButton.attributeWrites, beforeButtonWrites);
    assert.equal(h.elements.nav.attributeWrites, beforeNavWrites);
    assert.equal(h.scrollCalls.length, 1);
    assert.deepEqual(h.pushStateCalls, [{ state: null, title: '', url: '#timeline' }]);
  });

  it('closes an open mobile menu without focusing menuButton when viewport grows past 920px', () => {
    const h = createHarness({ isMobile: true });
    h.click(h.elements.menuButton);
    assertMenuOpen(h.elements);

    h.setMobileViewport(false);

    assertMenuClosed(h.elements);
    assert.equal(h.elements.menuButton.focusCalls, 0);
  });

  it('does not focus hidden menuButton if Escape closes a menu while on a desktop viewport', () => {
    const h = createHarness({ isMobile: false });
    h.elements.menuButton.setAttribute('aria-expanded', 'true');
    h.elements.nav.toggleAttribute('data-open', true);

    h.keydown('Escape');

    assertMenuClosed(h.elements);
    assert.equal(h.elements.menuButton.focusCalls, 0);
  });
});

describe('resilience and EN/UA HTML parity', () => {
  it('does not throw when [data-menu-button] or [data-nav] is absent', () => {
    for (const opts of [
      { includeMenuButton: false, includeNav: true },
      { includeMenuButton: true, includeNav: false },
      { includeMenuButton: false, includeNav: false }
    ]) {
      const h = createHarness(opts);
      assert.doesNotThrow(() => {
        h.pointerdown(h.elements.main);
        h.click(h.elements.main);
        h.keydown('Escape');
      });
    }
  });

  it('recovers cleanly if aria-expanded and data-open drift out of sync', () => {
    const h = createHarness({ isMobile: true });
    h.elements.nav.toggleAttribute('data-open', true);
    assert.equal(h.elements.menuButton.getAttribute('aria-expanded'), 'false');

    h.click(h.elements.main);
    assertMenuClosed(h.elements);
  });

  it('exposes mobile nav hooks and the updated cache-busted main.js tag on both EN and UA pages', () => {
    for (const [label, html] of [
      ['index.html', EN_HTML],
      ['ua/index.html', UA_HTML]
    ]) {
      assert.match(html, /aria-expanded="false"[^>]*data-menu-button/, `${label}: missing menu button hook`);
      assert.match(html, /<nav\b[^>]*data-nav/, `${label}: missing nav hook`);
      assert.match(html, /<script src="\/assets\/main\.js\?v=[\w-]+" defer><\/script>/, `${label}: missing versioned main.js script tag`);
      assert.ok(
        !html.includes('/assets/main.js?v=20261209-webkit'),
        `${label}: stale main.js cache-busting query string remains`
      );
    }
  });
});
