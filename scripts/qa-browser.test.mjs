import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr'
]);

const TOKEN_RE =
  /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?=\s|\/|>)(?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const ATTR_RE =
  /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseAttributes(rawAttrs) {
  const attrs = Object.create(null);
  const cleaned = rawAttrs.replace(/\/\s*$/, '');
  for (const match of cleaned.matchAll(ATTR_RE)) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = value;
  }
  return attrs;
}

function hasAttribute(attrs, name) {
  return Object.prototype.hasOwnProperty.call(attrs, name.toLowerCase());
}

function hasClass(attrs, className) {
  return (attrs.class || '').split(/\s+/).includes(className);
}

function findClosingTag(html, tagName, searchStart) {
  const matcher = new RegExp(TOKEN_RE.source, 'g');
  matcher.lastIndex = searchStart;
  let depth = 1;
  let match;

  while ((match = matcher.exec(html)) !== null) {
    if (match[0].startsWith('<!--')) continue;
    const isClosing = match[1] === '/';
    const currentTag = match[2].toLowerCase();
    const isSelfClosing = match[3].trimEnd().endsWith('/') || VOID_TAGS.has(currentTag);
    if (currentTag !== tagName) continue;
    if (isClosing) {
      depth -= 1;
      if (depth === 0) {
        return { innerEnd: match.index, outerEnd: matcher.lastIndex };
      }
    } else if (!isSelfClosing) {
      depth += 1;
    }
  }

  return null;
}

function findElements(html, predicate) {
  const results = [];
  const matcher = new RegExp(TOKEN_RE.source, 'g');
  let match;

  while ((match = matcher.exec(html)) !== null) {
    if (match[0].startsWith('<!--')) continue;
    if (match[1] === '/') continue;

    const tag = match[2].toLowerCase();
    const rawAttrs = match[3];
    const attrs = parseAttributes(rawAttrs);
    if (!predicate({ tag, attrs })) continue;

    const isSelfClosing = rawAttrs.trimEnd().endsWith('/') || VOID_TAGS.has(tag);
    if (isSelfClosing) {
      results.push({
        tag,
        attrs,
        innerHtml: '',
        outerHtml: match[0]
      });
      continue;
    }

    const closing = findClosingTag(html, tag, matcher.lastIndex);
    assert.ok(closing, `Unclosed <${tag}> element`);
    results.push({
      tag,
      attrs,
      innerHtml: html.slice(matcher.lastIndex, closing.innerEnd),
      outerHtml: html.slice(match.index, closing.outerEnd)
    });
  }

  return results;
}

function extractMockLivePreviewRegex(qaSource) {
  const fnMatch = qaSource.match(/async function mockLivePreviews\([\s\S]*?\n\}/);
  assert.ok(fnMatch, 'mockLivePreviews helper should exist in scripts/qa-browser.cjs');
  const routeMatch = fnMatch[0].match(/page\.route\(\/((?:\\\/|[^/])+)\/([a-z]*),/);
  assert.ok(routeMatch, 'mockLivePreviews should register a RegExp route');
  return new RegExp(routeMatch[1], routeMatch[2]);
}

function extractContactAnchorHref(qaSource) {
  const match = qaSource.match(/#contact a\[href="([^"]+)"\]/);
  assert.ok(match, 'scripts/qa-browser.cjs should assert a #contact anchor by href');
  return match[1];
}

const qaScript = readFileSync('scripts/qa-browser.cjs', 'utf8');
const mainScript = readFileSync('assets/main.js', 'utf8');
const pages = [
  ['index.html', readFileSync('index.html', 'utf8')],
  ['ua/index.html', readFileSync('ua/index.html', 'utf8')]
];

describe('HTML element extraction helper', () => {
  it('handles nested same-tag containers, boolean attributes, and synthetic URLs', () => {
    const sample = [
      '<section id="websites">',
      '  <button type="button" data-preview-title="Sample" data-preview-embed="true" data-preview-url="https://preview.example/demo">Open</button>',
      '</section>',
      '<div data-github-activity>',
      '  <div class="nested"><span data-github-summary>Total</span></div>',
      '  <!-- <div data-github-activity>ignored comment</div> -->',
      '</div>',
      '<section id="contact">',
      '  <a class="contact-icon-button" href="https://profile.example/user">Profile</a>',
      '</section>'
    ].join('\n');

    const githubContainers = findElements(
      sample,
      ({ attrs }) => hasAttribute(attrs, 'data-github-activity')
    );
    assert.equal(githubContainers.length, 1);
    assert.equal(
      findElements(
        githubContainers[0].innerHtml,
        ({ attrs }) => hasAttribute(attrs, 'data-github-summary')
      ).length,
      1
    );

    const buttons = findElements(
      sample,
      ({ tag, attrs }) => tag === 'button' && attrs['data-preview-title'] === 'Sample'
    );
    assert.equal(buttons.length, 1);
    assert.equal(buttons[0].attrs['data-preview-url'], 'https://preview.example/demo');
    assert.equal(buttons[0].attrs['data-preview-embed'], 'true');
  });
});

describe('scripts/qa-browser.cjs selector contract', () => {
  it('contains no removed #github references or #apps-scoped GitHub selectors', () => {
    assert.equal(/#github\b/.test(qaScript), false, 'qa-browser.cjs must not query removed #github');
    assert.equal(
      /#apps\s+(?:\[data-github|\.github-)/.test(qaScript),
      false,
      'qa-browser.cjs must not scope GitHub activity selectors to #apps'
    );
  });

  it('scopes all GitHub activity queries to [data-github-activity], matching assets/main.js', () => {
    assert.ok(
      mainScript.includes("document.querySelector('[data-github-activity]')"),
      'assets/main.js should mount GitHub activity on [data-github-activity]'
    );

    const expectedSnippets = [
      "assertVisible(page, '[data-github-activity] [data-github-summary]'",
      "document.querySelector('[data-github-activity] [data-github-summary]')",
      "page.locator('[data-github-activity] .github-day').count()",
      "assertVisible(page, '[data-github-activity] [data-github-months] span'",
      "page.locator('[data-github-activity] .github-repo').count()"
    ];

    for (const snippet of expectedSnippets) {
      assert.ok(
        qaScript.includes(snippet),
        `qa-browser.cjs should contain: ${snippet}`
      );
    }

    const scrollMatches = qaScript.match(
      /document\.querySelector\('\[data-github-activity\]'\)\?\.scrollIntoView\(/g
    );
    assert.equal(
      scrollMatches?.length,
      3,
      'qa-browser.cjs should scroll [data-github-activity] into view across all 3 capture passes'
    );
  });

  it('targets Nisha (not Kyiv Agency) for the mocked live iframe preview check', () => {
    assert.ok(
      qaScript.includes(`page.click('#websites button[data-preview-title="Nisha"]')`),
      'qa-browser.cjs should click #websites button[data-preview-title="Nisha"]'
    );
    assert.equal(
      /Kyiv Agency|Київська Агенція/.test(qaScript),
      false,
      'qa-browser.cjs must not target Kyiv Agency for live iframe QA'
    );
    assert.ok(
      qaScript.includes(`page.click('#websites button[data-preview-title="Majda Bekkali"]')`),
      'qa-browser.cjs should keep the fallback preview click on Majda Bekkali'
    );
  });
});

describe('scripts/qa-browser.cjs alignment with index.html and ua/index.html', () => {
  const livePreviewRoute = extractMockLivePreviewRegex(qaScript);
  const expectedContactHref = extractContactAnchorHref(qaScript);

  for (const [pagePath, html] of pages) {
    it(`${pagePath}: [data-github-activity] exists once and wraps summary, months, and grid`, () => {
      const containers = findElements(
        html,
        ({ attrs }) => hasAttribute(attrs, 'data-github-activity')
      );
      assert.equal(containers.length, 1, `${pagePath}: expected exactly one [data-github-activity]`);

      const inner = containers[0].innerHtml;
      for (const attr of ['data-github-summary', 'data-github-months', 'data-github-grid']) {
        const matches = findElements(inner, ({ attrs }) => hasAttribute(attrs, attr));
        assert.equal(
          matches.length,
          1,
          `${pagePath}: expected [${attr}] inside [data-github-activity]`
        );
      }
    });

    it(`${pagePath}: Nisha live iframe card and Majda Bekkali fallback card match QA expectations`, () => {
      const websiteSections = findElements(html, ({ attrs }) => attrs.id === 'websites');
      assert.equal(websiteSections.length, 1, `${pagePath}: expected #websites section`);
      const websitesHtml = websiteSections[0].innerHtml;

      const previewButtons = findElements(
        websitesHtml,
        ({ tag, attrs }) => tag === 'button' && hasAttribute(attrs, 'data-preview-image')
      );
      assert.ok(
        previewButtons.length > 0,
        `${pagePath}: expected #websites button[data-preview-image] cards`
      );

      const nishaCards = findElements(
        websitesHtml,
        ({ tag, attrs }) => tag === 'button' && attrs['data-preview-title'] === 'Nisha'
      );
      assert.equal(
        nishaCards.length,
        1,
        `${pagePath}: expected exactly one #websites button[data-preview-title="Nisha"]`
      );
      assert.equal(
        nishaCards[0].attrs['data-preview-embed'],
        'true',
        `${pagePath}: Nisha card must have data-preview-embed="true"`
      );
      assert.match(
        nishaCards[0].attrs['data-preview-url'] || '',
        livePreviewRoute,
        `${pagePath}: Nisha data-preview-url must match mockLivePreviews route regex`
      );

      const fallbackCards = findElements(
        websitesHtml,
        ({ tag, attrs }) => tag === 'button' && attrs['data-preview-title'] === 'Majda Bekkali'
      );
      assert.equal(
        fallbackCards.length,
        1,
        `${pagePath}: expected exactly one #websites button[data-preview-title="Majda Bekkali"]`
      );
      assert.equal(
        fallbackCards[0].attrs['data-preview-embed'],
        'false',
        `${pagePath}: Majda Bekkali card must have data-preview-embed="false"`
      );
    });

    it(`${pagePath}: remaining static QA selectors align with markup`, () => {
      assert.equal(
        findElements(html, ({ tag }) => tag === 'main').length,
        1,
        `${pagePath}: expected one <main>`
      );

      assert.equal(
        findElements(html, ({ attrs }) => attrs.id === 'top').length,
        1,
        `${pagePath}: expected #top anchor target`
      );

      assert.ok(
        findElements(html, ({ tag, attrs }) => tag === 'a' && attrs.href === '#websites').length > 0,
        `${pagePath}: expected a[href="#websites"] link`
      );

      const timelines = findElements(html, ({ attrs }) => attrs.id === 'timeline');
      assert.equal(timelines.length, 1, `${pagePath}: expected one #timeline`);
      assert.ok(
        findElements(timelines[0].innerHtml, ({ attrs }) => hasClass(attrs, 'timeline-item')).length >
          0,
        `${pagePath}: expected .timeline-item inside #timeline`
      );

      const sitePreviews = findElements(html, ({ attrs }) => attrs.id === 'site-preview');
      assert.equal(sitePreviews.length, 1, `${pagePath}: expected one #site-preview`);
      assert.equal(sitePreviews[0].attrs['aria-hidden'], 'true');
      const previewInner = sitePreviews[0].innerHtml;
      for (const attr of [
        'data-preview-title',
        'data-preview-iframe',
        'data-preview-snapshot',
        'data-preview-note'
      ]) {
        assert.ok(
          findElements(previewInner, ({ attrs }) => hasAttribute(attrs, attr)).length > 0,
          `${pagePath}: expected [${attr}] inside #site-preview`
        );
      }
      assert.ok(
        findElements(previewInner, ({ attrs }) => hasClass(attrs, 'preview-close')).length > 0,
        `${pagePath}: expected .preview-close inside #site-preview`
      );

      const caseTriggers = findElements(html, ({ attrs }) => hasAttribute(attrs, 'data-case-open'));
      assert.ok(caseTriggers.length > 0, `${pagePath}: expected [data-case-open] triggers`);
      assert.equal(
        caseTriggers[0].attrs['data-case-open'],
        'ba-case-study',
        `${pagePath}: first [data-case-open] must target ba-case-study`
      );

      const baModals = findElements(html, ({ attrs }) => attrs.id === 'ba-case-study');
      assert.equal(baModals.length, 1, `${pagePath}: expected one #ba-case-study modal`);
      assert.equal(baModals[0].attrs['aria-hidden'], 'true');
      for (const className of ['case-study-flow', 'case-study-outcome', 'preview-close']) {
        assert.ok(
          findElements(baModals[0].innerHtml, ({ attrs }) => hasClass(attrs, className)).length > 0,
          `${pagePath}: expected .${className} inside #ba-case-study`
        );
      }

      const contacts = findElements(html, ({ attrs }) => attrs.id === 'contact');
      assert.equal(contacts.length, 1, `${pagePath}: expected one #contact section`);
      assert.equal(
        findElements(contacts[0].innerHtml, ({ attrs }) => hasClass(attrs, 'contact-icon-button'))
          .length,
        5,
        `${pagePath}: expected 5 .contact-icon-button elements inside #contact`
      );
      assert.equal(
        findElements(
          contacts[0].innerHtml,
          ({ tag, attrs }) => tag === 'a' && attrs.href === expectedContactHref
        ).length,
        1,
        `${pagePath}: expected #contact anchor matching qa-browser.cjs`
      );

      const footers = findElements(html, ({ attrs }) => hasClass(attrs, 'site-footer'));
      assert.equal(footers.length, 1, `${pagePath}: expected one .site-footer`);
      assert.equal(
        findElements(footers[0].innerHtml, ({ tag, attrs }) => tag === 'a' && attrs.href === '#top')
          .length,
        1,
        `${pagePath}: expected a[href="#top"] inside .site-footer`
      );
    });
  }
});
