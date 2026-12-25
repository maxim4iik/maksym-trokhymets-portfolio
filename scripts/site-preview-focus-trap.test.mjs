import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';

const MAIN_JS_PATH = new URL('../assets/main.js', import.meta.url);
const MAIN_JS_SOURCE = readFileSync(MAIN_JS_PATH, 'utf8');

const DOCUMENT_POSITION_DISCONNECTED = 1;
const DOCUMENT_POSITION_PRECEDING = 2;
const DOCUMENT_POSITION_FOLLOWING = 4;
const DOCUMENT_POSITION_CONTAINS = 8;
const DOCUMENT_POSITION_CONTAINED_BY = 16;

function camelToKebab(name) {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function splitTopLevel(input, delimiter) {
  const parts = [];
  let current = '';
  let bracketDepth = 0;
  let parenDepth = 0;
  let quote = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth -= 1;
    else if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth -= 1;

    if (ch === delimiter && bracketDepth === 0 && parenDepth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }

  parts.push(current);
  return parts;
}

function matchesSimpleSelector(element, selector) {
  const trimmed = selector.trim();
  if (!trimmed) return false;

  let index = 0;
  while (index < trimmed.length) {
    const ch = trimmed[index];

    if (ch === '#') {
      let end = index + 1;
      while (end < trimmed.length && /[\w-]/.test(trimmed[end])) end += 1;
      const id = trimmed.slice(index + 1, end);
      if (element.id !== id) return false;
      index = end;
      continue;
    }

    if (ch === '.') {
      let end = index + 1;
      while (end < trimmed.length && /[\w-]/.test(trimmed[end])) end += 1;
      const cls = trimmed.slice(index + 1, end);
      if (!element.classList.contains(cls)) return false;
      index = end;
      continue;
    }

    if (ch === '[') {
      const close = trimmed.indexOf(']', index);
      if (close === -1) return false;
      const body = trimmed.slice(index + 1, close);
      const match = body.match(/^([\w-]+)(?:(\^)?=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?$/);
      if (!match) return false;
      const [, attrName, prefixOp, dq, sq, bare] = match;
      const actual = element.getAttribute(attrName);
      if (actual === null) return false;
      const expected = dq ?? sq ?? bare;
      if (expected !== undefined) {
        if (prefixOp === '^') {
          if (!actual.startsWith(expected)) return false;
        } else if (actual !== expected) {
          return false;
        }
      }
      index = close + 1;
      continue;
    }

    if (trimmed.startsWith(':not(', index)) {
      let depth = 0;
      let end = index + 4;
      for (; end < trimmed.length; end += 1) {
        if (trimmed[end] === '(') depth += 1;
        else if (trimmed[end] === ')') {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      const inner = trimmed.slice(index + 5, end);
      if (matchesSimpleSelector(element, inner)) return false;
      index = end + 1;
      continue;
    }

    let end = index;
    while (end < trimmed.length && /[\w-]/.test(trimmed[end])) end += 1;
    const tag = trimmed.slice(index, end);
    if (!tag || element.tagName !== tag.toUpperCase()) return false;
    index = end;
  }

  return true;
}

function matchesSelector(element, selectorList) {
  const selectors = splitTopLevel(selectorList, ',').map((part) => part.trim()).filter(Boolean);
  return selectors.some((selector) => {
    const tokens = splitTopLevel(selector, ' ').map((part) => part.trim()).filter(Boolean);
    if (tokens.length === 0) return false;
    if (!matchesSimpleSelector(element, tokens[tokens.length - 1])) return false;

    let current = element.parentElement;
    for (let i = tokens.length - 2; i >= 0; i -= 1) {
      while (current && !matchesSimpleSelector(current, tokens[i])) {
        current = current.parentElement;
      }
      if (!current) return false;
      current = current.parentElement;
    }
    return true;
  });
}

class SyntheticElement {
  constructor(ownerDocument, tagName, attrs = {}) {
    this.ownerDocument = ownerDocument;
    this.tagName = tagName.toUpperCase();
    this.parentElement = null;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = {
      display: '',
      visibility: '',
      position: '',
      scrollBehavior: '',
      setProperty(name, value) {
        this[name] = value;
      }
    };
    this.textContent = '';
    this._zeroRects = false;
    this._customTabIndex = undefined;
    this._forcedOffsetParent = undefined;

    const classes = new Set();
    this._classes = classes;
    this.classList = {
      add: (...names) => names.filter(Boolean).forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      toggle: (name, force) => {
        if (force === undefined) {
          if (classes.has(name)) {
            classes.delete(name);
            return false;
          }
          classes.add(name);
          return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return Boolean(force);
      },
      contains: (name) => classes.has(name)
    };

    this.dataset = new Proxy(
      {},
      {
        get: (_, prop) => {
          if (typeof prop !== 'string') return undefined;
          const val = this.getAttribute(`data-${camelToKebab(prop)}`);
          return val === null ? undefined : val;
        },
        set: (_, prop, value) => {
          if (typeof prop !== 'string') return false;
          this.setAttribute(`data-${camelToKebab(prop)}`, String(value));
          return true;
        }
      }
    );

    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'class') {
        this.className = value;
      } else if (key === 'textContent') {
        this.textContent = value;
      } else if (value === true) {
        this.setAttribute(key, '');
      } else if (value !== false && value !== undefined && value !== null) {
        this.setAttribute(key, String(value));
      }
    }
  }

  get id() {
    return this.getAttribute('id') || '';
  }

  set id(value) {
    this.setAttribute('id', String(value));
  }

  get className() {
    return [...this._classes].join(' ');
  }

  set className(value) {
    this._classes.clear();
    String(value)
      .split(/\s+/)
      .filter(Boolean)
      .forEach((name) => this._classes.add(name));
  }

  get hidden() {
    return this.attributes.has('hidden');
  }

  set hidden(value) {
    if (value) this.setAttribute('hidden', '');
    else this.removeAttribute('hidden');
  }

  get disabled() {
    return this.attributes.has('disabled');
  }

  set disabled(value) {
    if (value) this.setAttribute('disabled', '');
    else this.removeAttribute('disabled');
  }

  get inert() {
    return this.attributes.has('inert');
  }

  set inert(value) {
    if (value) this.setAttribute('inert', '');
    else this.removeAttribute('inert');
  }

  get tabIndex() {
    if (this._customTabIndex !== undefined) return this._customTabIndex;
    const attr = this.getAttribute('tabindex');
    if (attr !== null) {
      const parsed = Number.parseInt(attr, 10);
      if (!Number.isNaN(parsed)) return parsed;
    }
    return ['A', 'AREA', 'BUTTON', 'IFRAME', 'INPUT', 'SELECT', 'TEXTAREA'].includes(this.tagName)
      ? 0
      : -1;
  }

  set tabIndex(value) {
    this._customTabIndex = Number(value);
  }

  get href() {
    return this.getAttribute('href') || '';
  }

  set href(value) {
    this.setAttribute('href', String(value));
  }

  get src() {
    return this.getAttribute('src') || '';
  }

  set src(value) {
    this.setAttribute('src', String(value));
  }

  get alt() {
    return this.getAttribute('alt') || '';
  }

  set alt(value) {
    this.setAttribute('alt', String(value));
  }

  get title() {
    return this.getAttribute('title') || '';
  }

  set title(value) {
    this.setAttribute('title', String(value));
  }

  get lang() {
    return this.getAttribute('lang') || '';
  }

  set lang(value) {
    this.setAttribute('lang', String(value));
  }

  get offsetParent() {
    if (this._forcedOffsetParent !== undefined) return this._forcedOffsetParent;
    if (!this._isRendered()) return null;
    if (this.style.position === 'fixed') return null;
    return this.parentElement || this.ownerDocument.body;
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

  toggleAttribute(name, force) {
    const key = name.toLowerCase();
    const present = this.attributes.has(key);
    const next = force === undefined ? !present : Boolean(force);
    if (next) this.attributes.set(key, '');
    else this.attributes.delete(key);
    return next;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (node.parentElement) {
        const idx = node.parentElement.children.indexOf(node);
        if (idx !== -1) node.parentElement.children.splice(idx, 1);
      }
      node.parentElement = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes) {
    this.children.forEach((child) => {
      child.parentElement = null;
    });
    this.children = [];
    this.append(...nodes);
  }

  contains(other) {
    let cursor = other;
    while (cursor) {
      if (cursor === this) return true;
      cursor = cursor.parentElement;
    }
    return false;
  }

  matches(selector) {
    return matchesSelector(this, selector);
  }

  closest(selector) {
    let cursor = this;
    while (cursor) {
      if (cursor.matches(selector)) return cursor;
      cursor = cursor.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  _isRendered() {
    let cursor = this;
    while (cursor) {
      if (cursor.hidden || cursor.style.display === 'none') return false;
      cursor = cursor.parentElement;
    }
    return true;
  }

  getClientRects() {
    if (this._zeroRects || !this._isRendered()) return [];
    return [{ width: 120, height: 36 }];
  }

  compareDocumentPosition(other) {
    if (this === other) return 0;
    if (this.contains(other)) {
      return DOCUMENT_POSITION_CONTAINED_BY | DOCUMENT_POSITION_FOLLOWING;
    }
    if (other.contains(this)) {
      return DOCUMENT_POSITION_CONTAINS | DOCUMENT_POSITION_PRECEDING;
    }

    const order = [];
    const walk = (node) => {
      order.push(node);
      for (const child of node.children) walk(child);
    };
    walk(this.ownerDocument.documentElement);

    const thisIndex = order.indexOf(this);
    const otherIndex = order.indexOf(other);
    if (thisIndex === -1 || otherIndex === -1) return DOCUMENT_POSITION_DISCONNECTED;
    return otherIndex > thisIndex ? DOCUMENT_POSITION_FOLLOWING : DOCUMENT_POSITION_PRECEDING;
  }

  focus() {
    this.ownerDocument.activeElement = this;
    this.dispatchEvent({ type: 'focus', target: this });
  }

  click() {
    this.dispatchEvent({ type: 'click', target: this, preventDefault() {} });
  }

  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }

  removeEventListener(type, handler) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx !== -1) list.splice(idx, 1);
  }

  dispatchEvent(event) {
    const handlers = this.listeners.get(event.type) || [];
    for (const handler of [...handlers]) handler(event);
  }
}

function createPortfolioFixture({ lang = 'en' } = {}) {
  const docListeners = new Map();

  const document = {
    activeElement: null,
    documentElement: null,
    body: null,
    createElement(tag) {
      return new SyntheticElement(document, tag);
    },
    querySelector(selector) {
      return document.documentElement.querySelector(selector);
    },
    querySelectorAll(selector) {
      return document.documentElement.querySelectorAll(selector);
    },
    getElementById(id) {
      return document.documentElement.querySelector(`#${id}`);
    },
    addEventListener(type, handler) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(handler);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const handlers = docListeners.get(event.type) || [];
      for (const handler of [...handlers]) handler(event);
    }
  };

  const el = (tag, attrs = {}, children = []) => {
    const node = new SyntheticElement(document, tag, attrs);
    if (children.length) node.append(...children);
    return node;
  };

  const html = el('html', { lang });
  const body = el('body');
  document.documentElement = html;
  document.body = body;
  document.activeElement = body;

  const backgroundButton = el('button', { id: 'bg-action', type: 'button', textContent: 'Background action' });

  const liveWithCaseTrigger = el('button', {
    id: 'trigger-live-case',
    type: 'button',
    'data-preview-title': 'Atlas Studio',
    'data-preview-role': 'Product website',
    'data-preview-status': 'Live',
    'data-preview-year': '2026',
    'data-preview-domain': 'atlas.example',
    'data-preview-url': 'https://atlas.example',
    'data-preview-case': 'atlas-case',
    'data-preview-image': '/previews/atlas.webp',
    'data-preview-summary': 'Live embedded preview with case study link.'
  });

  const liveOnlyTrigger = el('button', {
    id: 'trigger-live-only',
    type: 'button',
    'data-preview-title': 'Beacon Docs',
    'data-preview-role': 'Documentation site',
    'data-preview-status': 'Live',
    'data-preview-year': '2025',
    'data-preview-domain': 'beacon.example',
    'data-preview-url': 'https://beacon.example',
    'data-preview-image': '/previews/beacon.webp',
    'data-preview-summary': 'Live embedded preview without case study.'
  });

  const snapshotTrigger = el('button', {
    id: 'trigger-snapshot',
    type: 'button',
    'data-preview-title': 'Cinder Shop',
    'data-preview-role': 'Commerce site',
    'data-preview-status': 'Snapshot',
    'data-preview-year': '2024',
    'data-preview-domain': 'cinder.example',
    'data-preview-url': 'https://cinder.example',
    'data-preview-embed': 'false',
    'data-preview-note': 'Iframe embedding is blocked by the target host.',
    'data-preview-image': '/previews/cinder.webp',
    'data-preview-summary': 'Captured preview fallback with external link.'
  });

  const archiveTrigger = el('button', {
    id: 'trigger-archive',
    type: 'button',
    'data-preview-title': 'Drift Archive',
    'data-preview-role': 'Archived site',
    'data-preview-status': 'Archive',
    'data-preview-year': '2020s',
    'data-preview-domain': 'drift.example',
    'data-preview-image': '/previews/drift.webp',
    'data-preview-summary': 'Archived preview without live URL.'
  });

  const previewBackdrop = el('div', { class: 'preview-backdrop', 'data-preview-close': true });
  const previewTitle = el('h2', { id: 'preview-title', 'data-preview-title': true, textContent: 'Project preview' });
  const previewClose = el('button', {
    class: 'preview-close',
    type: 'button',
    'aria-label': 'Close preview',
    'data-preview-close': true,
    textContent: 'Close'
  });
  const previewIframe = el('iframe', {
    title: 'Live website preview',
    src: 'about:blank',
    'data-preview-iframe': true,
    hidden: true
  });
  // Simulate browser engines where HTMLIFrameElement.tabIndex reports -1 despite no negative attribute.
  previewIframe.tabIndex = -1;

  const previewSnapshot = el('figure', { class: 'preview-snapshot', 'data-preview-snapshot': true }, [
    el('img', { src: '', alt: '', 'data-preview-image': true }),
    el('figcaption', { 'data-preview-note': true })
  ]);
  const previewFrame = el('div', { class: 'preview-frame' }, [previewIframe, previewSnapshot]);
  const previewCase = el('button', {
    class: 'preview-case',
    type: 'button',
    'data-preview-case': true,
    hidden: true,
    textContent: 'Read the case study'
  });
  const previewUrl = el('a', {
    href: '#',
    target: '_blank',
    rel: 'noreferrer',
    'data-preview-url': true,
    textContent: 'Open live site'
  });
  const previewMeta = el('div', { class: 'preview-meta' }, [
    el('span', { 'data-preview-role': true }),
    el('span', { 'data-preview-year': true }),
    el('span', { 'data-preview-domain': true }),
    el('span', { 'data-preview-mode': true }),
    previewCase,
    previewUrl
  ]);
  const previewDialog = el(
    'section',
    {
      class: 'preview-dialog',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'preview-title'
    },
    [
      el('div', { class: 'preview-top' }, [
        el('div', {}, [
          el('p', { class: 'preview-status', 'data-preview-status': true }),
          previewTitle,
          el('p', { 'data-preview-summary': true })
        ]),
        previewClose
      ]),
      previewFrame,
      previewMeta
    ]
  );
  const previewModal = el('div', { class: 'preview-modal', id: 'site-preview', 'aria-hidden': 'true' }, [
    previewBackdrop,
    previewDialog
  ]);

  const caseBackdrop = el('div', { class: 'preview-backdrop', 'data-case-close': true });
  const caseClose = el('button', {
    class: 'preview-close',
    type: 'button',
    'aria-label': 'Close case study',
    'data-case-close': true,
    textContent: 'Close'
  });
  const caseLink = el('a', {
    href: 'https://atlas.example/case',
    textContent: 'External reference'
  });
  const caseDialog = el(
    'section',
    {
      class: 'case-study-dialog',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'atlas-case-title'
    },
    [
      el('header', { class: 'case-study-header' }, [
        el('div', {}, [el('h2', { id: 'atlas-case-title', textContent: 'Atlas Case Study' })]),
        caseClose
      ]),
      el('div', { class: 'case-study-body' }, [caseLink])
    ]
  );
  const caseModal = el('div', { class: 'case-study-modal', id: 'atlas-case', 'aria-hidden': 'true' }, [
    caseBackdrop,
    caseDialog
  ]);

  const main = el('main', {}, [
    backgroundButton,
    liveWithCaseTrigger,
    liveOnlyTrigger,
    snapshotTrigger,
    archiveTrigger,
    previewModal,
    caseModal
  ]);

  body.append(main);
  html.append(body);

  const window = {
    document,
    Element: SyntheticElement,
    innerHeight: 900,
    scrollY: 0,
    location: { pathname: '/', hash: '', origin: 'https://portfolio.example' },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (cb) => cb(0),
    setTimeout,
    scrollTo() {},
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle(element) {
      let visibility = element.style.visibility || '';
      if (!visibility) {
        let cursor = element.parentElement;
        while (cursor) {
          if (cursor.style.visibility) {
            visibility = cursor.style.visibility;
            break;
          }
          cursor = cursor.parentElement;
        }
      }
      const display = element.hidden ? 'none' : element.style.display || 'block';
      return {
        display,
        visibility: visibility || 'visible',
        position: element.style.position || 'static',
        scrollMarginTop: '0'
      };
    }
  };

  const sandbox = {
    window,
    document,
    Element: SyntheticElement,
    history: { pushState() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    URL,
    Intl,
    performance: { now: () => 0 },
    console
  };

  vm.runInNewContext(MAIN_JS_SOURCE, sandbox, { filename: 'assets/main.js' });

  const pressKey = (key, options = {}) => {
    let defaultPrevented = false;
    const event = {
      key,
      shiftKey: Boolean(options.shiftKey),
      altKey: Boolean(options.altKey),
      ctrlKey: Boolean(options.ctrlKey),
      metaKey: Boolean(options.metaKey),
      preventDefault() {
        defaultPrevented = true;
      }
    };
    document.dispatchEvent({ ...event, type: 'keydown' });
    return { defaultPrevented };
  };

  return {
    document,
    window,
    el,
    pressKey,
    elements: {
      backgroundButton,
      liveWithCaseTrigger,
      liveOnlyTrigger,
      snapshotTrigger,
      archiveTrigger,
      previewModal,
      previewBackdrop,
      previewDialog,
      previewTitle,
      previewClose,
      previewFrame,
      previewIframe,
      previewSnapshot,
      previewMeta,
      previewCase,
      previewUrl,
      caseModal,
      caseDialog,
      caseClose,
      caseLink
    }
  };
}

describe('#site-preview keyboard Tab focus trap', () => {
  it('traps Tab and Shift+Tab across all visible controls in live-embed + case-study mode', () => {
    const { document, pressKey, elements } = createPortfolioFixture();
    const { liveWithCaseTrigger, previewClose, previewIframe, previewCase, previewUrl } = elements;

    liveWithCaseTrigger.click();
    assert.equal(document.activeElement, previewClose);
    assert.equal(previewIframe.hidden, false);
    assert.equal(previewCase.hidden, false);
    assert.equal(previewUrl.hidden, false);

    // Shift+Tab from first control wraps to last control (Open live site link).
    let result = pressKey('Tab', { shiftKey: true });
    assert.equal(result.defaultPrevented, true);
    assert.equal(document.activeElement, previewUrl);

    // Tab from last control wraps back to first control (Close button).
    result = pressKey('Tab');
    assert.equal(result.defaultPrevented, true);
    assert.equal(document.activeElement, previewClose);

    // Intermediate controls (Close -> iframe -> case button -> link) preserve native Tab traversal.
    assert.equal(pressKey('Tab').defaultPrevented, false);

    previewIframe.focus();
    assert.equal(pressKey('Tab').defaultPrevented, false);
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, false);

    previewCase.focus();
    assert.equal(pressKey('Tab').defaultPrevented, false);
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, false);
  });

  it('traps Tab and Shift+Tab in live-embed mode without case study (includes visible iframe)', () => {
    const { document, pressKey, elements } = createPortfolioFixture();
    const { liveOnlyTrigger, previewClose, previewIframe, previewCase, previewUrl } = elements;

    liveOnlyTrigger.click();
    assert.equal(document.activeElement, previewClose);
    assert.equal(previewIframe.hidden, false);
    assert.equal(previewCase.hidden, true);
    assert.equal(previewUrl.hidden, false);

    // Shift+Tab on Close wraps to Open live site link.
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, true);
    assert.equal(document.activeElement, previewUrl);

    // Tab on Open live site link wraps to Close.
    assert.equal(pressKey('Tab').defaultPrevented, true);
    assert.equal(document.activeElement, previewClose);

    // Visible iframe is an intermediate focusable item even when iframe.tabIndex === -1.
    previewIframe.focus();
    assert.equal(pressKey('Tab').defaultPrevented, false);
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, false);
  });

  it('traps Tab and Shift+Tab in snapshot fallback mode with URL (hidden iframe excluded)', () => {
    const { document, pressKey, elements } = createPortfolioFixture();
    const { snapshotTrigger, previewClose, previewIframe, previewUrl } = elements;

    snapshotTrigger.click();
    assert.equal(document.activeElement, previewClose);
    assert.equal(previewIframe.hidden, true);
    assert.equal(previewUrl.hidden, false);

    // Shift+Tab from Close wraps to Open live site link.
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, true);
    assert.equal(document.activeElement, previewUrl);

    // Tab from Open live site link wraps back to Close.
    assert.equal(pressKey('Tab').defaultPrevented, true);
    assert.equal(document.activeElement, previewClose);
  });

  it('traps both Tab and Shift+Tab on Close in archive mode (single focusable element)', () => {
    const { document, pressKey, elements } = createPortfolioFixture();
    const { archiveTrigger, previewClose, previewIframe, previewCase, previewUrl } = elements;

    archiveTrigger.click();
    assert.equal(document.activeElement, previewClose);
    assert.equal(previewIframe.hidden, true);
    assert.equal(previewCase.hidden, true);
    assert.equal(previewUrl.hidden, true);

    // Tab stays trapped on Close.
    assert.equal(pressKey('Tab').defaultPrevented, true);
    assert.equal(document.activeElement, previewClose);

    // Shift+Tab stays trapped on Close.
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, true);
    assert.equal(document.activeElement, previewClose);
  });

  it('excludes disabled, negative-tabindex, hidden, inert, invisible, zero-rect, and backdrop controls', () => {
    const { document, el, pressKey, elements } = createPortfolioFixture();
    const {
      archiveTrigger,
      previewClose,
      previewMeta,
      previewBackdrop,
      previewDialog
    } = elements;

    const disabledBtn = el('button', { type: 'button', disabled: true, textContent: 'Disabled' });
    const negTab1 = el('button', { type: 'button', tabindex: '-1', textContent: 'Neg 1' });
    const negTab2 = el('button', { type: 'button', tabindex: '-2', textContent: 'Neg 2' });
    const displayNoneBtn = el('button', { type: 'button', textContent: 'Display none' });
    displayNoneBtn.style.display = 'none';
    const visHiddenBtn = el('button', { type: 'button', textContent: 'Visibility hidden' });
    visHiddenBtn.style.visibility = 'hidden';
    const visCollapseBtn = el('button', { type: 'button', textContent: 'Visibility collapse' });
    visCollapseBtn.style.visibility = 'collapse';
    const zeroRectBtn = el('button', { type: 'button', textContent: 'Zero rect' });
    zeroRectBtn._zeroRects = true;
    const inertWrapper = el('div', { inert: true }, [
      el('button', { type: 'button', textContent: 'Inside inert' })
    ]);
    const hiddenWrapper = el('div', { hidden: true }, [
      el('button', { type: 'button', textContent: 'Inside hidden' })
    ]);
    const backdropBtn = el('button', { type: 'button', textContent: 'Outside dialog' });
    previewBackdrop.append(backdropBtn);

    // Fallback path when getClientRects is unavailable: offsetParent === null excluded unless position: fixed.
    const noRectHidden = el('button', { type: 'button', textContent: 'No rect hidden' });
    noRectHidden.getClientRects = undefined;
    noRectHidden._forcedOffsetParent = null;

    const noRectFixed = el('button', { type: 'button', textContent: 'No rect fixed' });
    noRectFixed.getClientRects = undefined;
    noRectFixed._forcedOffsetParent = null;
    noRectFixed.style.position = 'fixed';

    previewMeta.append(
      disabledBtn,
      negTab1,
      negTab2,
      displayNoneBtn,
      visHiddenBtn,
      visCollapseBtn,
      zeroRectBtn,
      inertWrapper,
      hiddenWrapper,
      noRectHidden,
      noRectFixed
    );

    archiveTrigger.click();
    assert.equal(document.activeElement, previewClose);

    // Only previewClose and noRectFixed should be in the focusable cycle.
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, true);
    assert.equal(document.activeElement, noRectFixed);

    assert.equal(pressKey('Tab').defaultPrevented, true);
    assert.equal(document.activeElement, previewClose);

    // Focus on backdrop outside [role="dialog"] is treated as outside and pulled back inside.
    backdropBtn.focus();
    assert.equal(previewDialog.contains(document.activeElement), false);
    assert.equal(pressKey('Tab').defaultPrevented, true);
    assert.equal(document.activeElement, previewClose);
  });

  it('recovers focus from outside the dialog or from non-focusable elements inside the dialog', () => {
    const { document, pressKey, elements } = createPortfolioFixture();
    const {
      backgroundButton,
      snapshotTrigger,
      archiveTrigger,
      previewDialog,
      previewTitle,
      previewClose,
      previewFrame,
      previewUrl
    } = elements;

    snapshotTrigger.click();

    // Outside dialog -> Tab focuses first, Shift+Tab focuses last.
    backgroundButton.focus();
    assert.equal(pressKey('Tab').defaultPrevented, true);
    assert.equal(document.activeElement, previewClose);

    backgroundButton.focus();
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, true);
    assert.equal(document.activeElement, previewUrl);

    // Focused on dialog container itself (ancestor of first & last):
    // Shift+Tab wraps to last; Tab allows native move into first.
    previewDialog.focus();
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, true);
    assert.equal(document.activeElement, previewUrl);

    previewDialog.focus();
    assert.equal(pressKey('Tab').defaultPrevented, false);

    // Focused on heading before Close (e.g., tabindex="-1" title):
    // Shift+Tab wraps to last; Tab allows native move to Close.
    previewTitle.focus();
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, true);
    assert.equal(document.activeElement, previewUrl);

    previewTitle.focus();
    assert.equal(pressKey('Tab').defaultPrevented, false);

    // Focused on scrollable .preview-frame between Close and Open live site:
    // Both directions stay inside the dialog naturally.
    previewFrame.focus();
    assert.equal(pressKey('Tab').defaultPrevented, false);
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, false);

    // In archive mode (.preview-frame is AFTER the sole focusable button, Close):
    // Tab must wrap back to Close so focus cannot escape the dialog.
    pressKey('Escape');
    archiveTrigger.click();
    previewFrame.focus();
    assert.equal(pressKey('Tab').defaultPrevented, true);
    assert.equal(document.activeElement, previewClose);

    previewFrame.focus();
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, false);

    // Fallback when compareDocumentPosition is unavailable on active element.
    previewFrame.focus();
    const originalCompare = previewFrame.compareDocumentPosition;
    previewFrame.compareDocumentPosition = undefined;
    assert.equal(pressKey('Tab').defaultPrevented, true);
    assert.equal(document.activeElement, previewClose);
    previewFrame.compareDocumentPosition = originalCompare;
  });

  it('prevents Tab from leaking when dialog temporarily has zero visible focusable controls', () => {
    const { document, pressKey, elements } = createPortfolioFixture();
    const { archiveTrigger, previewClose, previewDialog } = elements;

    archiveTrigger.click();
    previewClose.disabled = true;
    previewDialog.focus();

    const result = pressKey('Tab');
    assert.equal(result.defaultPrevented, true);
    assert.equal(document.activeElement, previewDialog);
  });

  it('ignores modified Tab shortcuts (Alt/Ctrl/Meta) and does nothing when modal is closed', () => {
    const { document, pressKey, elements } = createPortfolioFixture();
    const { backgroundButton, archiveTrigger, previewClose } = elements;

    // Closed modal passthrough.
    backgroundButton.focus();
    assert.equal(pressKey('Tab').defaultPrevented, false);
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, false);
    assert.equal(pressKey('Escape').defaultPrevented, false);
    assert.equal(document.activeElement, backgroundButton);

    // Open modal ignores Alt+Tab, Ctrl+Tab, Meta+Tab.
    archiveTrigger.click();
    assert.equal(document.activeElement, previewClose);
    assert.equal(pressKey('Tab', { altKey: true }).defaultPrevented, false);
    assert.equal(pressKey('Tab', { ctrlKey: true }).defaultPrevented, false);
    assert.equal(pressKey('Tab', { metaKey: true }).defaultPrevented, false);
  });

  it('preserves Escape close, iframe reset, body class cleanup, and focus restoration', () => {
    const { document, pressKey, elements } = createPortfolioFixture();
    const { liveOnlyTrigger, previewModal, previewIframe, previewClose, previewBackdrop } = elements;

    liveOnlyTrigger.click();
    assert.equal(previewModal.getAttribute('aria-hidden'), 'false');
    assert.equal(document.body.classList.contains('preview-open'), true);
    assert.equal(previewIframe.src, 'https://beacon.example');
    assert.equal(document.activeElement, previewClose);

    const result = pressKey('Escape');
    assert.equal(result.defaultPrevented, true);
    assert.equal(previewModal.getAttribute('aria-hidden'), 'true');
    assert.equal(document.body.classList.contains('preview-open'), false);
    assert.equal(previewIframe.src, 'about:blank');
    assert.equal(document.activeElement, liveOnlyTrigger);

    // Backdrop click also closes and restores focus.
    liveOnlyTrigger.click();
    assert.equal(document.activeElement, previewClose);
    previewBackdrop.click();
    assert.equal(previewModal.getAttribute('aria-hidden'), 'true');
    assert.equal(document.activeElement, liveOnlyTrigger);
  });

  it('preserves #site-preview -> .case-study-modal handoff, case-study Tab trap, and trigger focus restoration', () => {
    const { document, pressKey, elements } = createPortfolioFixture();
    const {
      liveWithCaseTrigger,
      previewModal,
      previewCase,
      caseModal,
      caseClose,
      caseLink
    } = elements;

    liveWithCaseTrigger.click();
    assert.equal(previewModal.getAttribute('aria-hidden'), 'false');

    // Click "Read the case study" inside #site-preview.
    previewCase.click();
    assert.equal(previewModal.getAttribute('aria-hidden'), 'true');
    assert.equal(caseModal.getAttribute('aria-hidden'), 'false');
    assert.equal(document.body.classList.contains('preview-open'), false);
    assert.equal(document.body.classList.contains('case-open'), true);
    assert.equal(document.activeElement, caseClose);

    // Tab trap is active inside .case-study-modal without interference from #site-preview.
    assert.equal(pressKey('Tab', { shiftKey: true }).defaultPrevented, true);
    assert.equal(document.activeElement, caseLink);
    assert.equal(pressKey('Tab').defaultPrevented, true);
    assert.equal(document.activeElement, caseClose);

    // Escape closes .case-study-modal and restores focus to the original website card trigger.
    assert.equal(pressKey('Escape').defaultPrevented, true);
    assert.equal(caseModal.getAttribute('aria-hidden'), 'true');
    assert.equal(document.body.classList.contains('case-open'), false);
    assert.equal(document.activeElement, liveWithCaseTrigger);
  });

  it('recomputes focusable elements dynamically when reopening across different card modes', () => {
    const { document, pressKey, elements } = createPortfolioFixture();
    const {
      liveWithCaseTrigger,
      archiveTrigger,
      snapshotTrigger,
      previewClose,
      previewUrl
    } = elements;

    // 1. Live + case study -> wraps between Close and Open live site.
    liveWithCaseTrigger.click();
    pressKey('Tab', { shiftKey: true });
    assert.equal(document.activeElement, previewUrl);
    pressKey('Escape');

    // 2. Archive -> wraps strictly onto Close (previous controls are hidden).
    archiveTrigger.click();
    pressKey('Tab', { shiftKey: true });
    assert.equal(document.activeElement, previewClose);
    pressKey('Tab');
    assert.equal(document.activeElement, previewClose);
    pressKey('Escape');

    // 3. Snapshot with URL -> wraps between Close and Open live site again.
    snapshotTrigger.click();
    pressKey('Tab', { shiftKey: true });
    assert.equal(document.activeElement, previewUrl);
    pressKey('Tab');
    assert.equal(document.activeElement, previewClose);
  });
});

describe('EN/UA HTML parity and classic script compatibility', () => {
  it('keeps assets/main.js free of ES module import/export syntax', () => {
    assert.doesNotMatch(MAIN_JS_SOURCE, /^\s*(?:import|export)\b/m);
  });

  it('loads the bumped cache-busting classic script and matching modal markup on EN and UA pages', () => {
    for (const relPath of ['../index.html', '../ua/index.html']) {
      const html = readFileSync(new URL(relPath, import.meta.url), 'utf8');
      assert.match(
        html,
        /<script\s+src="\/assets\/main\.js\?v=20261220-preview-trap"\s+defer><\/script>/,
        `${relPath} should load the updated classic /assets/main.js script`
      );
      assert.match(html, /id="site-preview"/, `${relPath} should contain #site-preview`);
      assert.match(
        html,
        /<section class="preview-dialog" role="dialog" aria-modal="true"/,
        `${relPath} should mark .preview-dialog as a modal dialog`
      );
      assert.match(html, /data-preview-iframe/, `${relPath} should contain preview iframe`);
      assert.match(html, /data-preview-case/, `${relPath} should contain preview case-study button`);
      assert.match(html, /data-preview-url/, `${relPath} should contain preview live-site link`);
      assert.match(html, /class="case-study-modal"/, `${relPath} should contain case-study modals`);
    }
  });
});
