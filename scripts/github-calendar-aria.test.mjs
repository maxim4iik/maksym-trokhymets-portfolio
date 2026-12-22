import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';

const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const uaIndexHtml = readFileSync(new URL('../ua/index.html', import.meta.url), 'utf8');
const mainJsSource = readFileSync(new URL('../assets/main.js', import.meta.url), 'utf8');

function toKebabCase(name) {
  return name.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
}

function toCamelCase(name) {
  return name.replace(/-([a-z])/g, (_, char) => char.toUpperCase());
}

function matchesSimpleSelector(element, selector) {
  let remaining = selector.trim();
  if (!remaining) return false;

  const tagMatch = remaining.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
  if (tagMatch) {
    if (element.tagName !== tagMatch[0].toUpperCase()) return false;
    remaining = remaining.slice(tagMatch[0].length);
  }

  while (remaining.length > 0) {
    if (remaining.startsWith(':not(')) {
      const end = remaining.indexOf(')');
      if (end === -1) throw new Error(`Unsupported selector: ${selector}`);
      const inner = remaining.slice(5, end);
      if (matchesSimpleSelector(element, inner)) return false;
      remaining = remaining.slice(end + 1);
      continue;
    }

    if (remaining.startsWith('#')) {
      const idMatch = remaining.match(/^#([a-zA-Z0-9_-]+)/);
      if (!idMatch) throw new Error(`Unsupported selector: ${selector}`);
      if (element.getAttribute('id') !== idMatch[1]) return false;
      remaining = remaining.slice(idMatch[0].length);
      continue;
    }

    if (remaining.startsWith('.')) {
      const classMatch = remaining.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!classMatch) throw new Error(`Unsupported selector: ${selector}`);
      if (!element.classList.contains(classMatch[1])) return false;
      remaining = remaining.slice(classMatch[0].length);
      continue;
    }

    if (remaining.startsWith('[')) {
      const attrMatch = remaining.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/);
      if (!attrMatch) throw new Error(`Unsupported selector: ${selector}`);
      const [, attrName, attrValue] = attrMatch;
      if (!element.hasAttribute(attrName)) return false;
      if (attrValue !== undefined && element.getAttribute(attrName) !== attrValue) return false;
      remaining = remaining.slice(attrMatch[0].length);
      continue;
    }

    throw new Error(`Unsupported selector: ${selector}`);
  }

  return true;
}

class SyntheticElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.textContent = '';
    this.hidden = false;
    this.scrollLeft = 0;
    this.scrollWidth = 640;
    this.style = {
      _props: new Map(),
      setProperty(name, value) {
        this._props.set(name, String(value));
      },
      getPropertyValue(name) {
        return this._props.get(name) || '';
      }
    };

    const element = this;
    this.classList = {
      add(...tokens) {
        const set = new Set(element.className.split(/\s+/).filter(Boolean));
        for (const token of tokens) {
          if (token) set.add(token);
        }
        element.className = Array.from(set).join(' ');
      },
      remove(...tokens) {
        const set = new Set(element.className.split(/\s+/).filter(Boolean));
        for (const token of tokens) set.delete(token);
        element.className = Array.from(set).join(' ');
      },
      contains(token) {
        return element.className.split(/\s+/).filter(Boolean).includes(token);
      },
      toggle(token, force) {
        const shouldAdd = force !== undefined ? Boolean(force) : !this.contains(token);
        if (shouldAdd) this.add(token);
        else this.remove(token);
        return shouldAdd;
      }
    };

    this.dataset = new Proxy(
      {},
      {
        get(_, prop) {
          if (typeof prop !== 'string') return undefined;
          const value = element.getAttribute(`data-${toKebabCase(prop)}`);
          return value === null ? undefined : value;
        },
        set(_, prop, value) {
          if (typeof prop !== 'string') return false;
          element.setAttribute(`data-${toKebabCase(prop)}`, String(value));
          return true;
        },
        deleteProperty(_, prop) {
          if (typeof prop !== 'string') return false;
          element.removeAttribute(`data-${toKebabCase(prop)}`);
          return true;
        },
        ownKeys() {
          return Array.from(element.attributes.keys())
            .filter((name) => name.startsWith('data-'))
            .map((name) => toCamelCase(name.slice(5)));
        },
        getOwnPropertyDescriptor(_, prop) {
          if (typeof prop !== 'string') return undefined;
          const attr = `data-${toKebabCase(prop)}`;
          if (!element.hasAttribute(attr)) return undefined;
          return {
            enumerable: true,
            configurable: true,
            value: element.getAttribute(attr)
          };
        }
      }
    );
  }

  get className() {
    return this.attributes.get('class') || '';
  }

  set className(value) {
    const normalized = String(value);
    if (normalized) this.attributes.set('class', normalized);
    else this.attributes.delete('class');
  }

  get type() {
    return this.attributes.get('type') || '';
  }

  set type(value) {
    this.attributes.set('type', String(value));
  }

  get title() {
    return this.attributes.get('title') || '';
  }

  set title(value) {
    this.attributes.set('title', String(value));
  }

  get tabIndex() {
    const raw = this.attributes.get('tabindex');
    return raw === undefined ? -1 : Number(raw);
  }

  set tabIndex(value) {
    this.attributes.set('tabindex', String(value));
  }

  get lang() {
    return this.attributes.get('lang') || '';
  }

  set lang(value) {
    this.attributes.set('lang', String(value));
  }

  setAttribute(name, value) {
    this.attributes.set(name.toLowerCase(), String(value));
  }

  getAttribute(name) {
    const key = name.toLowerCase();
    return this.attributes.has(key) ? this.attributes.get(key) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name.toLowerCase());
  }

  removeAttribute(name) {
    this.attributes.delete(name.toLowerCase());
  }

  toggleAttribute(name, force) {
    const has = this.hasAttribute(name);
    const shouldSet = force !== undefined ? Boolean(force) : !has;
    if (shouldSet) this.setAttribute(name, '');
    else this.removeAttribute(name);
    return shouldSet;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (node.parentNode) {
        const index = node.parentNode.children.indexOf(node);
        if (index !== -1) node.parentNode.children.splice(index, 1);
      }
      node.parentNode = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes) {
    for (const child of this.children) {
      child.parentNode = null;
    }
    this.children = [];
    this.append(...nodes);
  }

  matches(selectorList) {
    return selectorList
      .split(',')
      .some((part) => matchesSimpleSelector(this, part.trim()));
  }

  closest(selectorList) {
    let current = this;
    while (current) {
      if (current.matches(selectorList)) return current;
      current = current.parentNode;
    }
    return null;
  }

  querySelectorAll(selectorList) {
    const results = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (child.matches(selectorList)) results.push(child);
        visit(child);
      }
    };
    visit(this);
    return results;
  }

  querySelector(selectorList) {
    return this.querySelectorAll(selectorList)[0] || null;
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }

  dispatchEvent(event) {
    const normalized = {
      type: event.type,
      key: event.key,
      shiftKey: Boolean(event.shiftKey),
      bubbles: event.bubbles ?? true,
      target: this,
      currentTarget: null,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      }
    };

    let current = this;
    while (current) {
      normalized.currentTarget = current;
      const handlers = current.listeners.get(normalized.type) || [];
      for (const handler of handlers) {
        handler(normalized);
      }
      if (!normalized.bubbles) break;
      current = current.parentNode;
    }

    if (normalized.bubbles) {
      const docHandlers = this.ownerDocument.listeners.get(normalized.type) || [];
      normalized.currentTarget = this.ownerDocument;
      for (const handler of docHandlers) {
        handler(normalized);
      }
    }

    return normalized;
  }

  focus() {
    this.ownerDocument.activeElement = this;
    this.dispatchEvent({ type: 'focus', bubbles: false });
  }
}

function createCalendarHarness({ lang = 'en', fetchImpl }) {
  const document = {
    activeElement: null,
    listeners: new Map(),
    createElement(tag) {
      return new SyntheticElement(tag, document);
    },
    addEventListener(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(listener);
    },
    getElementById(id) {
      return this.documentElement.querySelector(`#${id}`);
    },
    querySelector(selector) {
      return this.documentElement.querySelector(selector);
    },
    querySelectorAll(selector) {
      return this.documentElement.querySelectorAll(selector);
    }
  };

  const documentElement = new SyntheticElement('html', document);
  documentElement.lang = lang;
  const body = new SyntheticElement('body', document);
  documentElement.append(body);
  document.documentElement = documentElement;
  document.body = body;

  const activity = document.createElement('div');
  activity.setAttribute('data-github-activity', '');

  const summary = document.createElement('span');
  summary.setAttribute('data-github-summary', '');

  const stats = document.createElement('dl');
  stats.setAttribute('data-github-stats', '');
  stats.hidden = true;

  const scroll = document.createElement('div');
  scroll.setAttribute('data-github-scroll', '');
  scroll.tabIndex = 0;

  const months = document.createElement('div');
  months.setAttribute('data-github-months', '');
  months.setAttribute('aria-hidden', 'true');

  const grid = document.createElement('div');
  grid.className = 'github-contrib';
  grid.setAttribute('data-github-grid', '');
  grid.setAttribute('role', 'group');
  grid.setAttribute(
    'aria-label',
    lang === 'uk'
      ? 'Щоденні GitHub-контрибуції за останні 26 тижнів'
      : 'Daily GitHub contributions for the last 26 weeks'
  );

  const detail = document.createElement('output');
  detail.setAttribute('data-github-detail', '');
  detail.setAttribute('aria-live', 'polite');

  scroll.append(months, grid);
  activity.append(summary, stats, scroll, detail);
  body.append(activity);

  const windowObj = {
    innerHeight: 900,
    scrollY: 0,
    location: { pathname: lang === 'uk' ? '/ua/' : '/', hash: '', origin: 'https://portfolio.example' },
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    requestAnimationFrame: (cb) => cb(0),
    setTimeout: () => 0,
    getComputedStyle: () => ({ scrollMarginTop: '0' }),
    scrollTo: () => {}
  };

  let pendingFetch = null;
  const wrappedFetch = async (...args) => {
    const promise = Promise.resolve().then(() => fetchImpl(...args));
    pendingFetch = promise;
    return promise;
  };

  const sandbox = {
    window: windowObj,
    document,
    Element: SyntheticElement,
    fetch: wrappedFetch,
    Intl,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Boolean,
    URL,
    Promise,
    Error,
    console,
    navigator: {},
    history: { pushState: () => {} },
    performance: { now: () => 0 }
  };
  windowObj.document = document;

  vm.runInNewContext(mainJsSource, sandbox, { filename: 'assets/main.js' });

  const settle = async () => {
    if (pendingFetch) {
      try {
        await pendingFetch;
      } catch {
        // Error path handled inside loadGithubActivity()
      }
    }
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
  };

  return {
    document,
    activity,
    grid,
    months,
    summary,
    stats,
    detail,
    settle
  };
}

function buildSyntheticDays({ startDate = '2026-07-01', count = 178 }) {
  // 2026-07-01 is a Wednesday (weekday 3), leaving 3 leading alignment slots and 1 trailing slot.
  const start = new Date(`${startDate}T12:00:00Z`);
  return Array.from({ length: count }, (_, index) => {
    const current = new Date(start.getTime() + index * 86_400_000);
    const date = current.toISOString().slice(0, 10);
    const contributions = index % 5 === 0 ? 0 : index % 5 === 1 ? 1 : index % 5 === 2 ? 2 : 5;
    const level = contributions === 0 ? 0 : contributions === 1 ? 1 : contributions === 2 ? 2 : 3;
    return { date, count: contributions, level };
  });
}

describe('Portfolio HTML GitHub calendar ARIA markup', () => {
  it('uses role="group" with localized aria-label and no role="grid" or role="gridcell" in EN and UK pages', () => {
    const pages = [
      ['index.html', indexHtml, /Daily GitHub contributions/],
      ['ua/index.html', uaIndexHtml, /Щоденні GitHub-контрибуції/]
    ];

    const mainVersions = [];

    for (const [name, html, expectedLabel] of pages) {
      const gridMatch = html.match(/<div\b[^>]*\bdata-github-grid\b[^>]*>/);
      assert.ok(gridMatch, `${name}: expected [data-github-grid] element`);

      const gridTag = gridMatch[0];
      assert.match(gridTag, /\brole="group"/, `${name}: [data-github-grid] must use role="group"`);
      assert.doesNotMatch(gridTag, /\brole="grid"/, `${name}: [data-github-grid] must not use role="grid"`);
      assert.match(gridTag, /\baria-label="([^"]+)"/, `${name}: [data-github-grid] must preserve aria-label`);
      assert.match(gridTag, expectedLabel, `${name}: [data-github-grid] must keep localized aria-label`);

      assert.doesNotMatch(html, /\brole="grid"/, `${name}: must not contain role="grid"`);
      assert.doesNotMatch(html, /\brole="gridcell"/, `${name}: must not contain role="gridcell"`);

      const versionMatch = html.match(/src="\/assets\/main\.js\?v=([^"]+)"/);
      assert.ok(versionMatch, `${name}: expected cache-busted /assets/main.js?v=... tag`);
      mainVersions.push(versionMatch[1]);
    }

    assert.equal(
      mainVersions[0],
      mainVersions[1],
      'index.html and ua/index.html must reference the same main.js cache-busting version'
    );
  });
});

describe('GitHub calendar runtime ARIA hierarchy and keyboard navigation', () => {
  it('renders native buttons without gridcell roles and supports roving tabindex + keyboard navigation in EN', async () => {
    const days = buildSyntheticDays({ startDate: '2026-07-01', count: 178 });
    const harness = createCalendarHarness({
      lang: 'en',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          total: 320,
          days,
          stats: {
            activeDays: 140,
            months: [
              { month: '2026-07', count: 40 },
              { month: '2026-08', count: 65 }
            ],
            longestStreak: { days: 12, start: '2026-08-01', end: '2026-08-12' },
            busiestMonth: { month: '2026-08', count: 65 },
            busiestWeekday: { weekday: 3, count: 55 }
          }
        })
      })
    });

    await harness.settle();

    assert.equal(harness.grid.getAttribute('role'), 'group');
    assert.equal(
      harness.activity.querySelectorAll('[role="grid"], [role="gridcell"]').length,
      0,
      'no element in GitHub activity section may carry role="grid" or role="gridcell"'
    );
    assert.equal(harness.grid.children.length, 182);

    const emptySlots = harness.grid.querySelectorAll('.github-day.is-empty');
    const dayButtons = harness.grid.querySelectorAll('.github-day:not(.is-empty)');
    assert.equal(emptySlots.length, 4);
    assert.equal(dayButtons.length, 178);

    for (const empty of emptySlots) {
      assert.equal(empty.tagName, 'SPAN');
      assert.equal(empty.getAttribute('aria-hidden'), 'true');
      assert.equal(empty.getAttribute('role'), null);
    }

    for (const button of dayButtons) {
      assert.equal(button.tagName, 'BUTTON');
      assert.equal(button.type, 'button');
      assert.equal(button.getAttribute('role'), null);
      assert.match(button.dataset.level, /^[0-4]$/);
      assert.match(button.dataset.slot, /^\d+$/);
      assert.ok(button.getAttribute('aria-label')?.length > 0);
      assert.equal(button.title, button.getAttribute('aria-label'));
    }

    assert.match(dayButtons[0].getAttribute('aria-label'), /no contributions$/);
    assert.match(dayButtons[1].getAttribute('aria-label'), /1 contribution$/);
    assert.match(dayButtons[2].getAttribute('aria-label'), /2 contributions$/);

    const latestButton = dayButtons.at(-1);
    assert.equal(latestButton.tabIndex, 0);
    assert.equal(harness.grid.querySelectorAll('.github-day[tabindex="0"]').length, 1);
    for (const button of dayButtons.slice(0, -1)) {
      assert.equal(button.tabIndex, -1);
    }
    assert.equal(harness.detail.textContent, latestButton.getAttribute('aria-label'));

    // Hover and click update the live <output> detail.
    const hoverTarget = dayButtons[10];
    hoverTarget.dispatchEvent({ type: 'mouseenter', bubbles: false });
    assert.equal(harness.detail.textContent, hoverTarget.getAttribute('aria-label'));

    const clickTarget = dayButtons[20];
    clickTarget.dispatchEvent({ type: 'click', bubbles: true });
    assert.equal(harness.detail.textContent, clickTarget.getAttribute('aria-label'));

    // Keyboard navigation: Home, End, ArrowDown, ArrowUp, ArrowRight, ArrowLeft.
    const homeEvent = latestButton.dispatchEvent({ type: 'keydown', key: 'Home' });
    assert.equal(homeEvent.defaultPrevented, true);
    assert.equal(harness.document.activeElement, dayButtons[0]);
    assert.equal(dayButtons[0].tabIndex, 0);
    assert.equal(latestButton.tabIndex, -1);
    assert.equal(harness.detail.textContent, dayButtons[0].getAttribute('aria-label'));

    const firstSlot = Number(dayButtons[0].dataset.slot);

    const downEvent = dayButtons[0].dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
    assert.equal(downEvent.defaultPrevented, true);
    assert.equal(harness.document.activeElement.dataset.slot, String(firstSlot + 1));
    assert.equal(harness.document.activeElement.tabIndex, 0);
    assert.equal(dayButtons[0].tabIndex, -1);

    const rightEvent = harness.document.activeElement.dispatchEvent({ type: 'keydown', key: 'ArrowRight' });
    assert.equal(rightEvent.defaultPrevented, true);
    assert.equal(harness.document.activeElement.dataset.slot, String(firstSlot + 8));

    const upEvent = harness.document.activeElement.dispatchEvent({ type: 'keydown', key: 'ArrowUp' });
    assert.equal(upEvent.defaultPrevented, true);
    assert.equal(harness.document.activeElement.dataset.slot, String(firstSlot + 7));

    const leftEvent = harness.document.activeElement.dispatchEvent({ type: 'keydown', key: 'ArrowLeft' });
    assert.equal(leftEvent.defaultPrevented, true);
    assert.equal(harness.document.activeElement, dayButtons[0]);
    assert.equal(harness.detail.textContent, dayButtons[0].getAttribute('aria-label'));

    // Moving left past the first week should be a no-op and not prevent default.
    const outOfBoundsEvent = dayButtons[0].dispatchEvent({ type: 'keydown', key: 'ArrowLeft' });
    assert.equal(outOfBoundsEvent.defaultPrevented, false);
    assert.equal(harness.document.activeElement, dayButtons[0]);

    const endEvent = dayButtons[0].dispatchEvent({ type: 'keydown', key: 'End' });
    assert.equal(endEvent.defaultPrevented, true);
    assert.equal(harness.document.activeElement, latestButton);
    assert.equal(latestButton.tabIndex, 0);
    assert.equal(harness.grid.querySelectorAll('.github-day[tabindex="0"]').length, 1);
    assert.equal(harness.detail.textContent, latestButton.getAttribute('aria-label'));
  });

  it('preserves Ukrainian localized labels and valid ARIA roles in UK locale', async () => {
    const days = buildSyntheticDays({ startDate: '2026-07-01', count: 14 });
    const harness = createCalendarHarness({
      lang: 'uk',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ total: 24, days })
      })
    });

    await harness.settle();

    assert.equal(harness.grid.getAttribute('role'), 'group');
    assert.equal(harness.activity.querySelectorAll('[role="grid"], [role="gridcell"]').length, 0);

    const dayButtons = harness.grid.querySelectorAll('.github-day:not(.is-empty)');
    assert.equal(dayButtons.length, 14);
    assert.match(dayButtons[0].getAttribute('aria-label'), /немає контрибуцій$/);
    assert.match(dayButtons[1].getAttribute('aria-label'), /1 контрибуція$/);
    assert.match(dayButtons[2].getAttribute('aria-label'), /2 контрибуції$/);
    assert.match(dayButtons[3].getAttribute('aria-label'), /5 контрибуцій$/);

    const latest = dayButtons.at(-1);
    const homeEvent = latest.dispatchEvent({ type: 'keydown', key: 'Home' });
    assert.equal(homeEvent.defaultPrevented, true);
    assert.equal(harness.document.activeElement, dayButtons[0]);
    assert.equal(harness.detail.textContent, dayButtons[0].getAttribute('aria-label'));
  });

  it('keeps valid ARIA semantics for empty data and fetch failure fallbacks', async () => {
    const emptyHarness = createCalendarHarness({
      lang: 'en',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ total: 0, days: [] })
      })
    });

    await emptyHarness.settle();

    assert.equal(emptyHarness.grid.getAttribute('role'), 'group');
    assert.equal(emptyHarness.grid.querySelectorAll('[role="grid"], [role="gridcell"]').length, 0);
    assert.equal(emptyHarness.grid.querySelectorAll('.github-day.is-empty').length, 182);
    assert.equal(emptyHarness.grid.querySelectorAll('button').length, 0);

    const errorHarness = createCalendarHarness({
      lang: 'uk',
      fetchImpl: async () => ({ ok: false, status: 503 })
    });

    await errorHarness.settle();

    assert.equal(errorHarness.grid.getAttribute('role'), 'group');
    assert.equal(errorHarness.grid.querySelectorAll('[role="grid"], [role="gridcell"]').length, 0);
    assert.equal(errorHarness.grid.querySelectorAll('.github-day.is-empty').length, 182);
    assert.equal(errorHarness.summary.textContent, 'Активність тимчасово недоступна.');
  });
});
