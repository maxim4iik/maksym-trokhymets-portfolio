import { existsSync, readFileSync } from 'node:fs';

const required = [
  'index.html',
  'ua/index.html',
  'assets/styles.css',
  'assets/main.js',
  'assets/favicon.svg',
  'images/maksym-trokhymets-portrait.webp',
  'files/cv-maksym-trokhymets.pdf',
  'files/maksym-trokhymets.vcf',
  'files/maksym-trokhymets-ua.vcf',
  'robots.txt',
  'sitemap.xml',
  'vercel.json'
];

const missing = required.filter((file) => !existsSync(file));

if (missing.length > 0) {
  console.error(`Missing required files:\n${missing.join('\n')}`);
  process.exit(1);
}

const pages = ['index.html', 'ua/index.html'];
const mainScriptVersions = new Map();

for (const page of pages) {
  const html = readFileSync(page, 'utf8');
  const checks = [
    ['viewport meta', /name="viewport"/],
    ['language alternate links', /rel="alternate"/],
    ['main landmark', /<main/],
    ['timeline section', /id="timeline"/],
    ['BA case study', /id="ba-case-study"/],
    ['website gallery', /id="websites"/],
    ['26-week GitHub calendar', /data-github-months/],
    ['contact section', /id="contact"/],
    ['business card', /data-biz-card/]
  ];

  for (const [label, pattern] of checks) {
    if (!pattern.test(html)) {
      console.error(`${page}: missing ${label}`);
      process.exit(1);
    }
  }

  const gridTagMatch = html.match(/<div\b[^>]*\bdata-github-grid\b[^>]*>/);
  if (!gridTagMatch) {
    console.error(`${page}: missing GitHub calendar [data-github-grid] container`);
    process.exit(1);
  }
  const gridTag = gridTagMatch[0];
  if (!/\brole="group"/.test(gridTag)) {
    console.error(`${page}: [data-github-grid] must declare role="group"`);
    process.exit(1);
  }
  if (/\brole="grid"/.test(gridTag)) {
    console.error(`${page}: [data-github-grid] must not declare role="grid"`);
    process.exit(1);
  }

  const mainScriptMatch = html.match(/src="\/assets\/main\.js\?v=([^"]+)"/);
  if (!mainScriptMatch) {
    console.error(`${page}: missing versioned /assets/main.js?v=... script tag`);
    process.exit(1);
  }
  mainScriptVersions.set(page, mainScriptMatch[1]);
}

const uniqueMainVersions = new Set(mainScriptVersions.values());
if (uniqueMainVersions.size !== 1) {
  const summary = Array.from(mainScriptVersions.entries())
    .map(([page, version]) => `${page}=${version}`)
    .join(', ');
  console.error(`Mismatched /assets/main.js?v=... versions across pages: ${summary}`);
  process.exit(1);
}

const mainJs = readFileSync('assets/main.js', 'utf8');
if (/['"]gridcell['"]/.test(mainJs)) {
  console.error('assets/main.js: must not assign role="gridcell"');
  process.exit(1);
}

// vercel.json sets trailingSlash: false, so /ua/ answers with a redirect to /ua.
// Canonical, hreflang, og:url, the sitemap and internal links must use the final URL.
for (const file of [...pages, 'sitemap.xml']) {
  const text = readFileSync(file, 'utf8');
  if (/vercel\.app\/ua\/(?=["<#?])|href="\/ua\/"/.test(text)) {
    console.error(`${file}: use /ua (no trailing slash); /ua/ redirects because of trailingSlash: false`);
    process.exit(1);
  }
}

console.log('Static validation passed.');
