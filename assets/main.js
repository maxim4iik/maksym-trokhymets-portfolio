const root = document.documentElement;
root.classList.add('js');

const scrollProgress = document.querySelector('[data-scroll-progress]');

if (scrollProgress) {
  let pending = false;

  const updateScrollProgress = () => {
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    const ratio = scrollable <= 0 ? 0 : window.scrollY / scrollable;
    const pct = Math.max(0, Math.min(1, ratio)) * 100;
    scrollProgress.style.setProperty('--scroll-progress', `${pct}%`);
    pending = false;
  };

  const scheduleScrollProgress = () => {
    if (!pending) {
      pending = true;
      window.requestAnimationFrame(updateScrollProgress);
    }
  };

  updateScrollProgress();
  window.addEventListener('scroll', scheduleScrollProgress, { passive: true });
  window.addEventListener('resize', scheduleScrollProgress);
}

const themeToggle = document.querySelector('[data-theme-toggle]');

if (themeToggle) {
  const isUa = document.documentElement.lang === 'uk';
  const labels = isUa
    ? { auto: 'Тема: авто (за пристроєм). Натисніть, щоб обрати світлу',
        light: 'Тема: світла. Натисніть, щоб обрати темну',
        dark: 'Тема: темна. Натисніть, щоб повернути авто' }
    : { auto: 'Theme: auto (follows device). Click for light',
        light: 'Theme: light. Click for dark',
        dark: 'Theme: dark. Click for auto' };

  // mode is the user's choice: 'auto' (no data-theme, follows the OS),
  // 'light' or 'dark' (explicit override persisted in localStorage).
  const order = ['auto', 'light', 'dark'];

  const currentMode = () => {
    const attr = document.documentElement.getAttribute('data-theme');
    return attr === 'light' || attr === 'dark' ? attr : 'auto';
  };

  const applyMode = (mode) => {
    if (mode === 'auto') {
      document.documentElement.removeAttribute('data-theme');
      try { localStorage.removeItem('theme'); } catch { /* ignore */ }
    } else {
      document.documentElement.setAttribute('data-theme', mode);
      try { localStorage.setItem('theme', mode); } catch { /* ignore */ }
    }
    themeToggle.dataset.mode = mode;
    themeToggle.setAttribute('aria-label', labels[mode]);
  };

  themeToggle.addEventListener('click', () => {
    const next = order[(order.indexOf(currentMode()) + 1) % order.length];
    applyMode(next);
  });

  // Reflect the initial mode (set by theme-init.js before paint).
  applyMode(currentMode());
}

const setupSmoothAnchorScroll = () => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const focusAnchorTarget = (targetElement) => {
    if (!(targetElement instanceof HTMLElement)) return;
    const hadTabIndex = targetElement.hasAttribute('tabindex');
    targetElement.focus({ preventScroll: true });
    if (document.activeElement === targetElement || hadTabIndex) return;

    targetElement.setAttribute('tabindex', '-1');
    targetElement.focus({ preventScroll: true });

    if (document.activeElement === targetElement) {
      targetElement.addEventListener(
        'blur',
        () => {
          targetElement.removeAttribute('tabindex');
        },
        { once: true }
      );
    } else {
      targetElement.removeAttribute('tabindex');
    }
  };

  document.addEventListener('click', (event) => {
    if (
      reduceMotion.matches ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    const target = event.target instanceof Element ? event.target : null;
    const link = target ? target.closest('a[href^="#"]') : null;
    if (!link) return;
    if (
      link.hasAttribute('download') ||
      (link.target && link.target.toLowerCase() !== '_self')
    ) {
      return;
    }

    let url;
    try {
      url = new URL(link.href, window.location.href);
    } catch {
      return;
    }

    if (
      url.origin !== window.location.origin ||
      url.pathname !== window.location.pathname ||
      url.search !== window.location.search ||
      !url.hash
    ) {
      return;
    }

    let id;
    try {
      id = decodeURIComponent(url.hash.slice(1));
    } catch {
      return;
    }

    const targetElement = id ? document.getElementById(id) : document.documentElement;
    if (!targetElement) return;

    event.preventDefault();

    const margin = Number.parseFloat(window.getComputedStyle(targetElement).scrollMarginTop) || 0;
    const nextY = id === 'top'
      ? 0
      : targetElement.getBoundingClientRect().top + window.scrollY - margin;
    focusAnchorTarget(targetElement);
    window.scrollTo({ top: nextY, behavior: 'smooth' });
    if (window.location.hash !== url.hash) {
      history.pushState(null, '', url.hash);
    }
  });
};

setupSmoothAnchorScroll();

const menuButton = document.querySelector('[data-menu-button]');
const nav = document.querySelector('[data-nav]');

if (menuButton && nav) {
  const mobileNavQuery = typeof window.matchMedia === 'function'
    ? window.matchMedia('(max-width: 920px)')
    : null;

  const isMenuOpen = () =>
    menuButton.getAttribute('aria-expanded') === 'true' || nav.hasAttribute('data-open');

  const setMenuOpen = (open) => {
    menuButton.setAttribute('aria-expanded', String(open));
    nav.toggleAttribute('data-open', open);
  };

  const closeMenu = ({ restoreFocus = false } = {}) => {
    if (!isMenuOpen()) return;
    setMenuOpen(false);
    if (restoreFocus) {
      menuButton.focus();
    }
  };

  menuButton.addEventListener('click', () => {
    setMenuOpen(!isMenuOpen());
  });

  nav.addEventListener('click', (event) => {
    if (!isMenuOpen()) return;
    const target = event.target instanceof Element
      ? event.target
      : event.target instanceof Node
        ? event.target.parentElement
        : null;
    if (target?.closest('a[href]')) {
      closeMenu();
    }
  });

  const handleOutsideInteraction = (event) => {
    if (!isMenuOpen()) return;
    if (event.type === 'pointerdown' && event.isPrimary === false) return;
    const target = event.target instanceof Node ? event.target : null;
    if (target && (nav.contains(target) || menuButton.contains(target))) return;
    closeMenu();
  };

  document.addEventListener('pointerdown', handleOutsideInteraction);
  document.addEventListener('click', handleOutsideInteraction);

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !isMenuOpen()) return;
    if (
      document.body?.classList.contains('preview-open') ||
      document.body?.classList.contains('case-open')
    ) {
      return;
    }
    closeMenu({ restoreFocus: !mobileNavQuery || mobileNavQuery.matches });
  });

  if (mobileNavQuery) {
    const handleViewportChange = (event) => {
      if (!event.matches) {
        closeMenu();
      }
    };

    if (typeof mobileNavQuery.addEventListener === 'function') {
      mobileNavQuery.addEventListener('change', handleViewportChange);
    } else if (typeof mobileNavQuery.addListener === 'function') {
      mobileNavQuery.addListener(handleViewportChange);
    }
  }
}

const revealItems = document.querySelectorAll('[data-reveal]');

if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.setAttribute('data-visible', 'true');
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.16 }
  );

  revealItems.forEach((item) => observer.observe(item));
} else {
  revealItems.forEach((item) => item.setAttribute('data-visible', 'true'));
}

const timeline = document.querySelector('[data-timeline]');

if (timeline) {
  const items = Array.from(timeline.querySelectorAll('.timeline-item'));
  let ticking = false;

  const updateTimeline = () => {
    const rect = timeline.getBoundingClientRect();
    const viewportCenter = window.innerHeight * 0.52;
    const total = Math.max(1, rect.height - window.innerHeight * 0.72);
    const passed = Math.min(Math.max(-rect.top + window.innerHeight * 0.18, 0), total);
    timeline.style.setProperty('--timeline-progress', `${(passed / total) * 100}%`);

    let active = items[0];
    let activeDistance = Infinity;

    items.forEach((item) => {
      const itemRect = item.getBoundingClientRect();
      const itemCenter = itemRect.top + itemRect.height * 0.42;
      const distance = Math.abs(itemCenter - viewportCenter);

      if (distance < activeDistance) {
        active = item;
        activeDistance = distance;
      }
    });

    items.forEach((item) => item.classList.toggle('is-active', item === active));
    ticking = false;
  };

  const requestTimelineUpdate = () => {
    if (!ticking) {
      window.requestAnimationFrame(updateTimeline);
      ticking = true;
    }
  };

  updateTimeline();
  window.addEventListener('scroll', requestTimelineUpdate, { passive: true });
  window.addEventListener('resize', requestTimelineUpdate);
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'iframe',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');

const getDialogContainer = (container) =>
  (container.matches?.('[role="dialog"]') ? container : container.querySelector('[role="dialog"]')) ||
  container;

const isElementFocusable = (element) => {
  if (!element || element.disabled) return false;

  const tabindexAttr = element.getAttribute('tabindex');
  if (tabindexAttr !== null) {
    const parsedTabindex = Number.parseInt(tabindexAttr, 10);
    if (!Number.isNaN(parsedTabindex) && parsedTabindex < 0) return false;
  }

  if (element.hidden || element.inert || element.closest?.('[hidden], [inert]')) {
    return false;
  }

  const style = window.getComputedStyle ? window.getComputedStyle(element) : null;
  if (
    style &&
    (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse')
  ) {
    return false;
  }

  if (typeof element.getClientRects === 'function') {
    return element.getClientRects().length > 0;
  }

  return element.offsetParent !== null || style?.position === 'fixed';
};

const getFocusableElements = (container) => {
  const dialog = getDialogContainer(container);
  return Array.from(dialog.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isElementFocusable);
};

const trapFocusTab = (container, event) => {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;

  const dialog = getDialogContainer(container);
  const focusable = getFocusableElements(dialog);

  if (!focusable.length) {
    event.preventDefault();
    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;

  if (!active || !dialog.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return;
  }

  if (focusable.includes(active)) {
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }

  if (typeof active.compareDocumentPosition === 'function') {
    const DOCUMENT_POSITION_FOLLOWING = 4;
    const DOCUMENT_POSITION_CONTAINED_BY = 16;

    if (event.shiftKey) {
      const position = first.compareDocumentPosition(active);
      const isAfterFirst =
        Boolean(position & DOCUMENT_POSITION_FOLLOWING) &&
        !(position & DOCUMENT_POSITION_CONTAINED_BY);
      if (!isAfterFirst) {
        event.preventDefault();
        last.focus();
      }
    } else {
      const position = active.compareDocumentPosition(last);
      if (!(position & DOCUMENT_POSITION_FOLLOWING)) {
        event.preventDefault();
        first.focus();
      }
    }
    return;
  }

  event.preventDefault();
  (event.shiftKey ? last : first).focus();
};

const previewModal = document.querySelector('#site-preview');

if (previewModal) {
  const previewImage = previewModal.querySelector('[data-preview-image]');
  const previewIframe = previewModal.querySelector('[data-preview-iframe]');
  const previewSnapshot = previewModal.querySelector('[data-preview-snapshot]');
  const previewNote = previewModal.querySelector('[data-preview-note]');
  const previewTitle = previewModal.querySelector('[data-preview-title]');
  const previewSummary = previewModal.querySelector('[data-preview-summary]');
  const previewStatus = previewModal.querySelector('[data-preview-status]');
  const previewRole = previewModal.querySelector('[data-preview-role]');
  const previewYear = previewModal.querySelector('[data-preview-year]');
  const previewDomain = previewModal.querySelector('[data-preview-domain]');
  const previewMode = previewModal.querySelector('[data-preview-mode]');
  const previewUrl = previewModal.querySelector('[data-preview-url]');
  const previewCase = previewModal.querySelector('[data-preview-case]');
  const closeButtons = previewModal.querySelectorAll('[data-preview-close]');
  const previewTriggers = document.querySelectorAll('button[data-preview-image]');
  let lastTrigger = null;

  const isUa = document.documentElement.lang === 'uk';
  const previewText = {
    altSuffix: isUa ? 'прев’ю сайту' : 'website preview',
    iframeSuffix: isUa ? 'live-прев’ю сайту' : 'live website preview',
    modeLive: isUa
      ? 'Live-прев’ю всередині сторінки — гортайте всередині'
      : 'Live embedded preview - scroll inside',
    modeSnapshot: isUa ? 'Збережений preview' : 'Captured preview',
    noteFallback: isUa
      ? 'Live-embed для цього проєкту недоступний, тому тут показано збережений preview.'
      : 'Live embedding is unavailable for this project, so this portfolio shows a captured preview.'
  };

  const closePreview = (restoreFocus = true) => {
    previewModal.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('preview-open');
    if (previewIframe) previewIframe.src = 'about:blank';
    if (restoreFocus && lastTrigger) lastTrigger.focus();
  };

  const openPreview = (trigger) => {
    lastTrigger = trigger;
    const title = trigger.dataset.previewTitle || 'Project preview';
    const image = trigger.dataset.previewImage || '';
    const domain = trigger.dataset.previewDomain || '';
    const url = trigger.dataset.previewUrl || '';
    const year = trigger.dataset.previewYear || '';
    const canEmbed = Boolean(url) && trigger.dataset.previewEmbed !== 'false';

    previewTitle.textContent = title;
    previewSummary.textContent = trigger.dataset.previewSummary || '';
    previewStatus.textContent = trigger.dataset.previewStatus || 'Preview';
    previewRole.textContent = trigger.dataset.previewRole || '';
    previewYear.textContent = year;
    previewYear.hidden = !year;
    previewDomain.textContent = domain;
    previewImage.src = image;
    previewImage.alt = `${title} ${previewText.altSuffix}`;

    if (canEmbed) {
      previewIframe.hidden = false;
      previewIframe.title = `${title} ${previewText.iframeSuffix}`;
      previewIframe.src = url;
      previewSnapshot.hidden = true;
      previewNote.textContent = '';
      previewMode.textContent = previewText.modeLive;
    } else {
      previewIframe.hidden = true;
      previewIframe.src = 'about:blank';
      previewSnapshot.hidden = false;
      previewNote.textContent =
        trigger.dataset.previewNote || previewText.noteFallback;
      previewMode.textContent = previewText.modeSnapshot;
    }

    if (url) {
      previewUrl.href = url;
      previewUrl.hidden = false;
    } else {
      previewUrl.hidden = true;
    }

    if (previewCase) {
      previewCase.dataset.target = trigger.dataset.previewCase || '';
      previewCase.hidden = !trigger.dataset.previewCase;
    }

    previewModal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('preview-open');
    previewModal.querySelector('.preview-close')?.focus();
  };

  previewTriggers.forEach((trigger) => {
    trigger.addEventListener('click', () => openPreview(trigger));
  });

  closeButtons.forEach((button) => button.addEventListener('click', () => closePreview()));

  previewCase?.addEventListener('click', () => {
    const returnFocus = lastTrigger;
    closePreview(false);
    openCaseStudy(previewCase.dataset.target, returnFocus);
  });

  document.addEventListener('keydown', (event) => {
    if (previewModal.getAttribute('aria-hidden') !== 'false') return;

    if (event.key === 'Escape') {
      event.preventDefault();
      closePreview();
      return;
    }

    if (event.key === 'Tab') {
      trapFocusTab(previewModal, event);
    }
  });
}

let activeCase = null;
let caseReturnFocus = null;

const closeCaseStudy = () => {
  if (!activeCase) return;
  activeCase.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('case-open');
  activeCase = null;
  if (caseReturnFocus) caseReturnFocus.focus();
};

const openCaseStudy = (id, returnFocus) => {
  const modal = document.getElementById(id);
  if (!modal) return;
  activeCase = modal;
  caseReturnFocus = returnFocus || null;
  modal.querySelectorAll('img[data-src]').forEach((image) => {
    image.src = image.dataset.src;
    image.removeAttribute('data-src');
  });
  modal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('case-open');
  modal.querySelector('.preview-close')?.focus();
};

document.querySelectorAll('[data-case-open]').forEach((trigger) => {
  trigger.addEventListener('click', () => openCaseStudy(trigger.dataset.caseOpen, trigger));
});

document.querySelectorAll('.case-study-modal [data-case-close]').forEach((button) => {
  button.addEventListener('click', closeCaseStudy);
});

document.addEventListener('keydown', (event) => {
  if (!activeCase) return;

  if (event.key === 'Escape') {
    event.preventDefault();
    closeCaseStudy();
    return;
  }

  if (event.key === 'Tab') {
    trapFocusTab(activeCase, event);
  }
});

const githubActivity = document.querySelector('[data-github-activity]');

if (githubActivity) {
  const grid = githubActivity.querySelector('[data-github-grid]');
  const months = githubActivity.querySelector('[data-github-months]');
  const summary = githubActivity.querySelector('[data-github-summary]');
  const detail = githubActivity.querySelector('[data-github-detail]');
  const calendarScroll = githubActivity.querySelector('[data-github-scroll]');
  const stats = githubActivity.querySelector('[data-github-stats]');
  const isUa = document.documentElement.lang === 'uk';
  const locale = isUa ? 'uk-UA' : 'en-US';
  const weekCount = 26;
  const cellCount = weekCount * 7;

  const text = {
    loading: isUa ? 'Завантажую активність...' : 'Loading activity...',
    unavailable: isUa
      ? 'Активність тимчасово недоступна.'
      : 'Activity is temporarily unavailable.',
    contributions: isUa ? 'контрибуцій за рік' : 'contributions in the last year',
    contribOne: isUa ? 'контрибуція' : 'contribution',
    contribFew: isUa ? 'контрибуції' : 'contributions',
    contribMany: isUa ? 'контрибуцій' : 'contributions',
    noContributions: isUa ? 'немає контрибуцій' : 'no contributions',
    period: isUa ? 'Останні 12 місяців на GitHub' : 'The last 12 months on GitHub',
    total: isUa ? 'Контрибуції' : 'Contributions',
    byMonth: isUa ? 'Контрибуції по місяцях' : 'Contributions by month',
    streak: isUa ? 'Найдовша серія' : 'Longest streak',
    inARow: isUa ? 'поспіль' : 'in a row',
    month: isUa ? 'Найактивніший місяць' : 'Busiest month',
    weekday: isUa ? 'Найактивніший день' : 'Busiest day',
    active: isUa ? 'Активні дні' : 'Active days',
    activeNote: isUa ? 'за останній рік' : 'in the last year',
    dayOne: isUa ? 'день' : 'day',
    dayFew: isUa ? 'дні' : 'days',
    dayMany: isUa ? 'днів' : 'days'
  };

  const formatDate = (value) => {
    if (!value) return '';
    return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(`${value}T00:00:00`));
  };

  const plural = (n) => {
    if (!isUa) return n === 1 ? text.contribOne : text.contribFew;
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return text.contribOne;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return text.contribFew;
    return text.contribMany;
  };

  const pluralDays = (n) => {
    if (!isUa) return n === 1 ? text.dayOne : text.dayFew;
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return text.dayOne;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return text.dayFew;
    return text.dayMany;
  };

  const capitalize = (value) => value.charAt(0).toLocaleUpperCase(locale) + value.slice(1);

  const monthName = (key, style = 'long') =>
    capitalize(new Intl.DateTimeFormat(locale, { month: style }).format(new Date(`${key}-15T12:00:00`)));

  const element = (tag, className, content) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  };

  // One bento tile: a label, a large value, and any extra lines under it.
  const tile = (variant, label, value, ...extras) => {
    const item = element('div', `github-tile is-${variant}`);
    item.append(element('dt', 'github-tile-label', label), element('dd', 'github-tile-value', value), ...extras);
    return item;
  };

  const monthBars = (monthsData) => {
    const peak = Math.max(...monthsData.map((entry) => entry.count));
    const busiest = monthsData.find((entry) => entry.count === peak);
    // A <dd> keeps its own role so the <dl> stays valid for screen readers:
    // the bars are decorative and a visually hidden line carries the numbers.
    const bars = element('dd', 'github-bars');
    bars.append(
      element('span', 'visually-hidden', `${text.byMonth}: ${monthsData.map((entry) => `${monthName(entry.month)} ${entry.count}`).join(', ')}`)
    );
    monthsData.forEach((entry) => {
      const bar = element('span', entry === busiest ? 'is-peak' : '');
      bar.setAttribute('aria-hidden', 'true');
      bar.style.setProperty('--bar', peak > 0 ? String(entry.count / peak) : '0');
      bar.title = `${monthName(entry.month, 'short')}: ${entry.count}`;
      bars.append(bar);
    });
    return bars;
  };

  // One square per week of the streak, capped so a long one still fits.
  const streakWeeks = (days) => {
    const weeks = element('dd', 'github-weeks');
    weeks.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < Math.min(Math.ceil(days / 7), 12); index += 1) weeks.append(element('span'));
    return weeks;
  };

  const renderStats = (data, total) => {
    if (!stats) return false;
    const items = [];
    const streak = data?.longestStreak;
    const month = data?.busiestMonth;
    const weekday = data?.busiestWeekday;
    const monthsData = Array.isArray(data?.months) ? data.months.filter((entry) => entry?.month) : [];

    if (typeof total === 'number') {
      items.push(tile('total', text.total, total.toLocaleString(locale), ...(monthsData.length ? [monthBars(monthsData)] : [])));
    }
    if (streak?.days > 1) {
      items.push(
        tile(
          'streak',
          text.streak,
          String(streak.days),
          element('dd', 'github-tile-unit', `${pluralDays(streak.days)} ${text.inARow}`),
          element('dd', 'github-tile-note', `${formatDate(streak.start)} – ${formatDate(streak.end)}`),
          streakWeeks(streak.days)
        )
      );
    }
    if (month?.count > 0) {
      items.push(tile('month', text.month, monthName(month.month), element('dd', 'github-tile-note', `${month.count} ${plural(month.count)}`)));
    }
    if (weekday?.count > 0) {
      // 2023-01-01 was a Sunday, so day 1 + weekday lands on the right name.
      const name = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(new Date(2023, 0, 1 + weekday.weekday, 12));
      items.push(tile('weekday', text.weekday, capitalize(name), element('dd', 'github-tile-note', `${weekday.count} ${plural(weekday.count)}`)));
    }
    if (data?.activeDays > 0) {
      items.push(tile('active', text.active, String(data.activeDays), element('dd', 'github-tile-note', text.activeNote)));
    }

    // The total alone is not a card: keep the one-line summary instead.
    const shown = items.length > 1;
    stats.replaceChildren(...(shown ? items : []));
    stats.hidden = !shown;
    return shown;
  };

  const describeDay = (day) =>
    `${formatDate(day.date)}: ${day.count > 0 ? `${day.count} ${plural(day.count)}` : text.noContributions}`;

  const buildCalendarSlots = (days) => {
    const normalized = days
      .filter((day) => day?.date)
      .sort((a, b) => a.date.localeCompare(b.date));

    if (normalized.length === 0) return Array(cellCount).fill(null);

    const firstWeekday = new Date(`${normalized[0].date}T12:00:00`).getDay();
    const slots = [...Array(firstWeekday).fill(null), ...normalized];

    while (slots.length % 7 !== 0) slots.push(null);
    while (slots.length < cellCount) slots.push(null);

    return slots.slice(-cellCount);
  };

  const renderMonths = (slots) => {
    if (!months) return;
    months.replaceChildren();

    let previousMonth = '';

    for (let week = 0; week < weekCount; week += 1) {
      const weekDays = slots.slice(week * 7, week * 7 + 7).filter(Boolean);
      const firstDay = weekDays[0];
      if (!firstDay) continue;

      const date = new Date(`${firstDay.date}T12:00:00`);
      const monthKey = `${date.getFullYear()}-${date.getMonth()}`;

      if (week === 0 || monthKey !== previousMonth) {
        const label = document.createElement('span');
        label.style.gridColumn = String(week + 1);
        label.textContent = new Intl.DateTimeFormat(locale, { month: 'short' }).format(date);
        months.append(label);
      }

      previousMonth = monthKey;
    }
  };

  const focusDay = (button) => {
    if (!button) return;
    grid.querySelectorAll('.github-day[tabindex="0"]').forEach((cell) => {
      cell.tabIndex = -1;
    });
    button.tabIndex = 0;
    button.focus();
  };

  const renderGrid = (days = []) => {
    if (!grid) return;
    grid.replaceChildren();
    const slots = buildCalendarSlots(days);

    slots.forEach((day, slotIndex) => {
      if (!day) {
        const empty = document.createElement('span');
        empty.className = 'github-day is-empty';
        empty.setAttribute('aria-hidden', 'true');
        grid.append(empty);
        return;
      }

      const cell = document.createElement('button');
      const description = describeDay(day);
      cell.type = 'button';
      cell.className = 'github-day';
      cell.dataset.level = String(Math.max(0, Math.min(4, day.level ?? 0)));
      cell.dataset.slot = String(slotIndex);
      cell.title = description;
      cell.setAttribute('aria-label', description);
      cell.tabIndex = -1;
      cell.addEventListener('mouseenter', () => {
        if (detail) detail.textContent = description;
      });
      cell.addEventListener('focus', () => {
        if (detail) detail.textContent = description;
      });
      cell.addEventListener('click', () => {
        if (detail) detail.textContent = description;
      });
      grid.append(cell);
    });

    renderMonths(slots);

    const dayButtons = Array.from(grid.querySelectorAll('.github-day:not(.is-empty)'));
    const latestDay = dayButtons.at(-1);
    if (latestDay) {
      latestDay.tabIndex = 0;
      if (detail) detail.textContent = latestDay.getAttribute('aria-label');
    }

    if (calendarScroll) {
      calendarScroll.scrollLeft = window.matchMedia('(max-width: 620px)').matches
        ? calendarScroll.scrollWidth
        : 0;
    }
  };

  grid?.addEventListener('keydown', (event) => {
    const current = event.target.closest('.github-day[data-slot]');
    if (!current) return;

    const slot = Number(current.dataset.slot);
    const offsets = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
    let target = null;

    if (event.key in offsets) {
      target = grid.querySelector(`.github-day[data-slot="${slot + offsets[event.key]}"]`);
    } else if (event.key === 'Home') {
      target = grid.querySelector('.github-day[data-slot]');
    } else if (event.key === 'End') {
      target = Array.from(grid.querySelectorAll('.github-day[data-slot]')).at(-1);
    }

    if (target) {
      event.preventDefault();
      focusDay(target);
    }
  });

  const renderFallback = () => {
    if (summary) summary.textContent = text.unavailable;
  };

  const loadGithubActivity = async () => {
    if (summary) summary.textContent = text.loading;
    renderGrid();

    try {
      const response = await fetch('/api/github-contributions', {
        headers: { Accept: 'application/json' }
      });

      if (!response.ok) {
        throw new Error('Contributions API unavailable');
      }

      const data = await response.json();
      const days = Array.isArray(data.days) ? data.days : [];

      const hasCard = renderStats(data.stats, data.total);

      if (summary) {
        summary.textContent = hasCard
          ? text.period
          : typeof data.total === 'number'
            ? `${data.total.toLocaleString(locale)} ${text.contributions}`
            : text.unavailable;
      }

      renderGrid(days);
    } catch {
      renderGrid();
      renderFallback();
    }
  };

  loadGithubActivity();
}

const bizCard = document.querySelector('[data-biz-card]');

if (bizCard) {
  const inner = bizCard.querySelector('.biz-inner');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Whole turns of 180deg; an odd count means the QR side faces the viewer.
  let face = 0;
  let live = false;
  let hashFlipTimer = 0;
  let stopPinCard = null;
  let isInteracting = () => false;
  const cancelHashFlip = () => {
    if (!hashFlipTimer) return;
    window.clearTimeout(hashFlipTimer);
    hashFlipTimer = 0;
  };
  const setSide = (side) => {
    if (bizCard.dataset.side !== side) bizCard.dataset.side = side;
  };
  const syncPressed = () => {
    const pressed = Math.abs(face / 180) % 2 === 1;
    bizCard.setAttribute('aria-pressed', String(pressed));
    // With the physics on, render() switches the side once the card stands edge-on.
    if (!live) setSide(pressed ? 'back' : 'front');
  };
  let flip = () => {
    cancelHashFlip();
    face += 180;
    syncPressed();
  };

  if (!reduceMotion && inner) {
    // Spring physics: the card follows a drag, keeps the spin of a throw and
    // wobbles onto the nearest face. Taps and keys flip it the same way.
    const STIFFNESS = 240;
    const DAMPING = 17;
    const axes = {
      x: { value: 0, velocity: 0, target: 0 },
      y: { value: 0, velocity: 0, target: 0 },
      lift: { value: 1, velocity: 0, target: 1 }
    };
    let hover = { x: 0, y: 0 };
    let drag = null;
    let suppressClickUntil = 0;
    let frame = 0;
    let lastTime = 0;

    live = true;
    isInteracting = () => Boolean(drag);
    bizCard.classList.add('is-live');

    const render = () => {
      const { x, y, lift } = axes;
      inner.style.transform = `rotateX(${x.value.toFixed(2)}deg) rotateY(${y.value.toFixed(2)}deg) scale(${lift.value.toFixed(4)})`;
      // Safari paints a turned-away face's contents through the other side, so
      // the side facing away is hidden; the swap happens edge-on, at 90deg.
      setSide(Math.cos((y.value * Math.PI) / 180) < 0 ? 'back' : 'front');
      // How far the card has turned away from the nearest face, -90..90.
      const swing = (((y.value % 180) + 270) % 180) - 90;
      bizCard.style.setProperty('--gx', `${(50 - swing * 0.9).toFixed(1)}%`);
      bizCard.style.setProperty('--gy', `${(50 + x.value * 1.4).toFixed(1)}%`);
      bizCard.style.setProperty('--sheen', Math.min(1, (Math.abs(swing) + Math.abs(x.value)) / 22).toFixed(3));
    };

    const atRest = (axis) => Math.abs(axis.value - axis.target) < 0.02 && Math.abs(axis.velocity) < 0.05;

    const step = (now) => {
      const rawDt = (now - lastTime) / 1000;
      const dt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(1 / 30, rawDt) : 1 / 60;
      lastTime = Number.isFinite(now) ? now : performance.now();
      for (const axis of Object.values(axes)) {
        // While dragged, the angles follow the pointer and only the lift springs.
        if (drag && drag.moved && axis !== axes.lift) continue;
        for (let i = 0; i < 2; i += 1) {
          const acceleration = -STIFFNESS * (axis.value - axis.target) - DAMPING * axis.velocity;
          axis.velocity += acceleration * (dt / 2);
          axis.value += axis.velocity * (dt / 2);
        }
      }
      render();

      if (drag || !Object.values(axes).every(atRest)) {
        frame = window.requestAnimationFrame(step);
        return;
      }
      frame = 0;
      for (const axis of Object.values(axes)) {
        axis.value = axis.target;
        axis.velocity = 0;
      }
      // Drop whole turns so the angles never grow without end.
      const turns = Math.round(axes.y.value / 360) * 360;
      axes.y.value -= turns;
      axes.y.target -= turns;
      face -= turns;
      render();
    };

    const wake = () => {
      if (frame) return;
      lastTime = performance.now();
      frame = window.requestAnimationFrame(step);
    };

    const aim = () => {
      axes.x.target = hover.x;
      axes.y.target = face + hover.y;
      wake();
    };

    flip = () => {
      cancelHashFlip();
      face += 180;
      syncPressed();
      aim();
    };

    bizCard.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      cancelHashFlip();
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, startX: axes.x.value, startY: axes.y.value, moved: false, samples: [] };
      axes.lift.target = 1.035;
      try {
        bizCard.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic or already released pointers cannot be captured; the drag still works.
      }
      wake();
    });

    bizCard.addEventListener('pointermove', (event) => {
      const rect = bizCard.getBoundingClientRect();
      if (drag && event.pointerId === drag.id) {
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) < 6) return;
        if (!drag.moved) {
          drag.moved = true;
          cancelHashFlip();
          bizCard.classList.add('is-dragging');
        }
        // A drag across the whole card turns it over once.
        axes.y.value = drag.startY + (dx / rect.width) * 180;
        axes.x.value = Math.max(-35, Math.min(35, drag.startX - (dy / rect.height) * 50));
        drag.samples.push({ t: event.timeStamp, x: axes.x.value, y: axes.y.value });
        while (drag.samples.length > 2 && event.timeStamp - drag.samples[0].t > 100) drag.samples.shift();
        return;
      }
      if (event.pointerType !== 'mouse') return;
      hover = {
        x: (0.5 - (event.clientY - rect.top) / rect.height) * 12,
        y: ((event.clientX - rect.left) / rect.width - 0.5) * 16
      };
      aim();
    });

    const release = (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const { moved, samples } = drag;
      drag = null;
      bizCard.classList.remove('is-dragging');
      axes.lift.target = 1;
      if (moved) {
        suppressClickUntil = performance.now() + 400;
        const first = samples[0];
        const last = samples[samples.length - 1];
        const span = first && last ? (last.t - first.t) / 1000 : 0;
        const clamp = (value) => Math.max(-1400, Math.min(1400, value));
        axes.y.velocity = span > 0 ? clamp((last.y - first.y) / span) : 0;
        axes.x.velocity = span > 0 ? clamp((last.x - first.x) / span) : 0;
        // A throw lands on the face the spin is heading for.
        face = Math.round((axes.y.value + axes.y.velocity * 0.15) / 180) * 180;
        syncPressed();
      }
      if (event.pointerType !== 'mouse') hover = { x: 0, y: 0 };
      aim();
    };
    bizCard.addEventListener('pointerup', release);
    bizCard.addEventListener('pointercancel', release);

    bizCard.addEventListener('pointerleave', (event) => {
      if (event.pointerType !== 'mouse' || drag) return;
      hover = { x: 0, y: 0 };
      aim();
    });

    bizCard.addEventListener('click', (event) => {
      if (performance.now() < suppressClickUntil) {
        event.preventDefault();
        return;
      }
      flip();
    });

    // The first time the card comes into view it wobbles once, to show it moves.
    if ('IntersectionObserver' in window && window.location.hash !== '#card') {
      const observer = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        window.setTimeout(() => {
          if (drag || frame) return;
          axes.y.velocity = -460;
          axes.x.velocity = 90;
          wake();
        }, 250);
      }, { threshold: 0.75 });
      observer.observe(bizCard);
    }

    render();
  } else {
    bizCard.addEventListener('click', () => flip());
  }

  // The browser jumps to #card before the GitHub calendar and lazy images
  // above it load, which pushes the card off screen. Keep it centred while
  // the page settles, until the visitor scrolls, taps or types.
  const pinCard = () => {
    stopPinCard?.();
    const target = bizCard.closest('.biz') || bizCard;
    const align = () => {
      const root = document.documentElement;
      const behavior = root.style.scrollBehavior;
      root.style.scrollBehavior = 'auto';
      target.scrollIntoView({ block: 'center' });
      root.style.scrollBehavior = behavior;
    };
    align();
    if (!('ResizeObserver' in window)) return;
    const observer = new ResizeObserver(align);
    const events = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
    let stopped = false;
    let timer = 0;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      window.clearTimeout(timer);
      observer.disconnect();
      events.forEach((type) => window.removeEventListener(type, stop));
      if (stopPinCard === stop) stopPinCard = null;
    };
    stopPinCard = stop;
    observer.observe(document.body);
    events.forEach((type) => window.addEventListener(type, stop, { passive: true }));
    timer = window.setTimeout(stop, 4000);
  };

  // /#card opens straight on the QR side, for showing it from a phone.
  const showFromHash = () => {
    cancelHashFlip();
    if (window.location.hash !== '#card') {
      stopPinCard?.();
      return;
    }
    pinCard();
    if (bizCard.getAttribute('aria-pressed') === 'true') return;
    hashFlipTimer = window.setTimeout(() => {
      hashFlipTimer = 0;
      if (window.location.hash !== '#card' || bizCard.getAttribute('aria-pressed') === 'true' || isInteracting()) return;
      flip();
    }, reduceMotion ? 0 : 650);
  };
  showFromHash();
  window.addEventListener('hashchange', showFromHash);

  const shareButton = document.querySelector('[data-biz-share]');
  if (shareButton && typeof navigator.share === 'function') {
    shareButton.hidden = false;
    shareButton.addEventListener('click', () => {
      const canonical = document.querySelector('link[rel="canonical"]');
      navigator.share({
        title: document.querySelector('meta[name="author"]')?.content?.replace(/\s+/g, ' ').trim() || document.title,
        url: canonical ? canonical.href : window.location.origin
      }).catch(() => {});
    });
  }
}
