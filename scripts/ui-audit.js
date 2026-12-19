'use strict';

// UI audit: boots the real app on a throwaway database, signs in as each demo role, opens every page at desktop
// and phone widths, and fails when a page breaks one of the rules in UI_OVERHAUL_HANDOFF.md. Run it with
// "npm run ui-audit". It is not part of "npm test" and nothing in tests/ imports it, because it needs Playwright and
// Chromium, which are optional.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

let playwright;
try {
  playwright = require('playwright');
} catch (error) {
  console.error('ui-audit needs Playwright and Chromium. Install them with:\n  npm install --save-optional playwright\n  npx playwright install chromium\nThen run "npm run ui-audit" again. (npm test does not need them.)');
  process.exit(2);
}

const RepoRoot = path.join(__dirname, '..');
const { Brand } = require('../src/config/Brand');
const Port = Number(process.env.UI_AUDIT_PORT || 3917);
const Origin = 'http://127.0.0.1:' + Port;
const DemoPassword = 'audit-password-1';
const MinTouchTarget = 44;

// Demo accounts the app seeds in DEMO_MODE (src/config/DemoAccounts.js). The hiring-manager (EMPLOYEE) role has no
// demo account, so it is not signed in here; see the handoff gaps.
const Roles = [
  { name: 'signed out', username: null },
  { name: 'candidate', username: 'candidate.001' },
  { name: 'hr', username: 'hr.recruiter' },
  { name: 'project leader', username: 'project.lead' },
  { name: 'admin', username: 'it.admin' },
  { name: 'management', username: 'management.viewer' },
];

const Pages = ['/', '/register', '/forgot-password', '/reset-password', '/confirm-email', '/vacancies', '/app', '/profile',
  '/change-password', '/no-access', '/applications', '/requests', '/screening', '/interviews', '/rejections', '/outcomes',
  '/job-roles', '/accounts', '/holidays', '/availability', '/this-page-does-not-exist'];

// Where a page may send people instead of Home. Home itself, and the sign-in page, need no way home.
// /change-password is deliberately a dead end: every other page is blocked until the password is changed (see the handoff).
const NoWayHomeNeeded = new Set(['/change-password']);
const PublicPages = new Set(['/', '/register', '/forgot-password', '/reset-password', '/confirm-email', '/vacancies', '/change-password', '/this-page-does-not-exist']);
const ParentOf = { '/change-password': '/profile', '/reset-password': '/forgot-password' };

const Viewports = [
  { name: 'desktop 1280', width: 1280, height: 800, touch: false },
  { name: 'phone 390', width: 390, height: 844, touch: true },
  { name: 'phone 320', width: 320, height: 640, touch: true },
];

function Wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function Ping() {
  return new Promise((resolve) => {
    const request = http.get(Origin + '/vacancies', (response) => { response.resume(); resolve(response.statusCode === 200); });
    request.on('error', () => resolve(false));
  });
}

async function StartServer(databasePath) {
  const env = Object.assign({}, process.env, {
    NODE_ENV: 'development', PORT: String(Port), HOST: '127.0.0.1', APP_ORIGIN: Origin,
    SESSION_SECRET: 'ui-audit-secret-ui-audit-secret-ui-audit-secret', SESSION_COOKIE_SECURE: 'false',
    DATABASE_PATH: databasePath, DEMO_MODE: 'true', DEMO_SHARED_PASSWORD: DemoPassword, AI_MODE: 'mock',
    EMAIL_MODE: 'off', GEMINI_API_KEY: '', GEMINI_API_KEY_2: '', TUNNEL_ORIGIN: '',
  });
  const child = spawn(process.execPath, [path.join(RepoRoot, 'src', 'server.js')], { cwd: RepoRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (await Ping()) return child;
    if (child.exitCode !== null) break;
    await Wait(500);
  }
  child.kill();
  throw new Error('The app did not start.\n' + output.slice(-1500));
}

// Runs inside the page. Returns what the audit needs to judge it.
function InspectPage({ minTarget, touch }) {
  const visible = (element) => {
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    for (let node = element; node && node !== document.body; node = node.parentElement) {
      if (node.hidden || node.getAttribute('aria-hidden') === 'true' && node !== element) return false;
      if (getComputedStyle(node).display === 'none') return false;
    }
    return true;
  };
  const nameOf = (element) => {
    const text = (value) => (value || '').replace(/\s+/g, ' ').trim();
    if (text(element.getAttribute('aria-label'))) return text(element.getAttribute('aria-label'));
    const labelledBy = element.getAttribute('aria-labelledby');
    if (labelledBy) {
      const joined = labelledBy.split(/\s+/).map((id) => { const target = document.getElementById(id); return target ? target.textContent : ''; }).join(' ');
      if (text(joined)) return text(joined);
    }
    if (element.labels && element.labels.length) {
      const fromLabels = Array.from(element.labels).map((label) => label.textContent).join(' ');
      if (text(fromLabels)) return text(fromLabels);
    }
    const tag = element.tagName;
    if (tag === 'INPUT' && ['button', 'submit', 'reset'].includes(element.type) && text(element.value)) return text(element.value);
    if (text(element.textContent)) return text(element.textContent);
    const image = element.querySelector('img[alt]');
    if (image && text(image.getAttribute('alt'))) return text(image.getAttribute('alt'));
    return text(element.getAttribute('title'));
  };

  const controlSelector = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [role="menuitem"]';
  const controls = Array.from(document.querySelectorAll(controlSelector)).filter(visible);
  const unnamed = [];
  const small = [];
  for (const element of controls) {
    const label = element.tagName.toLowerCase() + (element.id ? '#' + element.id : '') + (element.className && typeof element.className === 'string' ? '.' + element.className.trim().split(/\s+/)[0] : '');
    if (!nameOf(element)) unnamed.push(label);
    if (!touch) continue;
    const style = getComputedStyle(element);
    // Links written inside a sentence are exempt, the same way WCAG 2.5.8 exempts them.
    if (element.tagName === 'A' && style.display === 'inline') continue;
    // A checkbox or radio that is drawn by a larger label is judged by that label.
    if (element.tagName === 'INPUT' && ['checkbox', 'radio'].includes(element.type) && element.labels && element.labels.length) {
      const labelRect = element.labels[0].getBoundingClientRect();
      if (labelRect.height >= minTarget - 0.5) continue;
    }
    const rect = element.getBoundingClientRect();
    if (rect.height < minTarget - 0.5 || (rect.width < minTarget - 0.5 && !element.textContent.trim())) {
      small.push(label + ' ' + Math.round(rect.width) + 'x' + Math.round(rect.height));
    }
  }

  const ids = {};
  for (const element of document.querySelectorAll('[id]')) ids[element.id] = (ids[element.id] || 0) + 1;
  const duplicateIds = Object.keys(ids).filter((id) => ids[id] > 1);

  return {
    title: document.title,
    titleElements: document.querySelectorAll('title').length,
    hrefs: Array.from(document.querySelectorAll('a[href]')).map((link) => link.getAttribute('href')),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    unnamed, small, duplicateIds,
  };
}

function NormalPath(href) {
  try {
    const url = new URL(href, Origin);
    return url.origin === Origin ? url.pathname : null;
  } catch (error) {
    return null;
  }
}

async function AuditPage(context, role, viewport, pagePath, expectedStatuses) {
  const page = await context.newPage();
  const problems = [];
  const failedResponses = [];
  page.on('pageerror', (error) => problems.push('page error: ' + error.message));
  page.on('response', (response) => { if (response.status() >= 400) failedResponses.push(response.status() + ' ' + new URL(response.url()).pathname); });
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    // The browser logs a generic line for every 4xx; the response listener above names it, and the allowed ones are removed below.
    if (/^Failed to load resource/.test(message.text())) return;
    problems.push('console error: ' + message.text().slice(0, 160));
  });
  const startedAt = Date.now();
  const response = await page.goto(Origin + pagePath, { waitUntil: 'load', timeout: 15000 });
  try { await page.waitForLoadState('networkidle', { timeout: 1500 }); } catch (error) { /* a polling page is fine */ }
  if (role.username && !PublicPages.has(new URL(page.url()).pathname)) {
    try { await page.waitForSelector('a[href="/app"]', { state: 'attached', timeout: 2500 }); } catch (error) { /* a page with no way home is exactly what this audit reports */ }
  }
  await Wait(150);
  const finalPath = new URL(page.url()).pathname;
  const status = response ? response.status() : 0;
  let result;
  try {
    result = await page.evaluate(InspectPage, { minTarget: MinTouchTarget, touch: viewport.touch });
  } catch (error) {
    throw new Error('Could not inspect ' + pagePath + ' as ' + role.name + ' at ' + viewport.name + ': ' + error.message);
  }
  await page.close();
  if (process.env.UI_AUDIT_VERBOSE) console.error(role.name + ' | ' + viewport.name + ' | ' + pagePath + ' | ' + (Date.now() - startedAt) + 'ms');

  // The demo candidate has not verified an email, so the applications API answers 403 EMAIL_NOT_VERIFIED by design.
  const unverifiedCandidate = (entry) => role.name === 'candidate' && /^403 \/api\/(applications|interviews\/candidate)/.test(entry);
  const allowed = (entry) => unverifiedCandidate(entry) || (!role.username && entry === '401 /api/auth/me') || (expectedStatuses.includes(Number(entry.split(' ')[0])) && entry.endsWith(' ' + finalPath));
  for (const entry of failedResponses) if (!allowed(entry)) problems.push('request failed: ' + entry);

  if (result.titleElements !== 1) problems.push(result.titleElements === 0 ? 'missing <title>' : 'duplicate <title> (' + result.titleElements + ')');
  else if (!result.title.trim()) problems.push('empty <title>');
  if (result.duplicateIds.length) problems.push('duplicate id: ' + result.duplicateIds.join(', '));
  if (result.overflow > 1) problems.push('horizontal overflow by ' + result.overflow + 'px');
  if (result.unnamed.length) problems.push('control with no accessible name: ' + result.unnamed.slice(0, 4).join(', '));
  if (result.small.length) problems.push('touch target under ' + MinTouchTarget + 'px: ' + result.small.slice(0, 4).join(', ') + (result.small.length > 4 ? ' (+' + (result.small.length - 4) + ' more)' : ''));

  // "/" sends a signed-in person to /app, so it counts as Home for every role.
  // "/app" also counts for a signed-out visitor: it sends them to sign-in, which is how an emailed link page leads home.
  const homes = ['/app', '/'];
  const home = homes[0];
  const paths = result.hrefs.map(NormalPath).filter((value) => value !== null);
  const isHome = homes.includes(finalPath);
  const parent = ParentOf[finalPath];
  if (!isHome && !NoWayHomeNeeded.has(finalPath) && !homes.some((entry) => paths.includes(entry)) && !(parent && paths.includes(parent)) && !(!role.username && paths.includes('/vacancies') && paths.includes('/'))) {
    problems.push('no link to Home (' + homes.join(' or ') + ')' + (parent ? ' or to its parent (' + parent + ')' : ''));
  }
  const notes = failedResponses.filter(unverifiedCandidate).map((entry) => 'expected ' + entry + ' (demo candidate email is unverified)');
  return { finalPath, status, problems, notes };
}

async function Main() {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-audit-'));
  const server = await StartServer(path.join(temporary, 'audit.db'));
  let browser;
  const rows = [];
  try {
    const launch = () => playwright.chromium.launch({ executablePath: process.env.UI_AUDIT_CHROMIUM || undefined, args: process.env.UI_AUDIT_NO_SANDBOX ? ['--no-sandbox', '--disable-dev-shm-usage'] : [] });
    for (const role of Roles.filter((r) => !process.env.UI_AUDIT_ROLE || r.name === process.env.UI_AUDIT_ROLE)) {
      // A fresh browser per role keeps one long run from exhausting memory in small containers.
      browser = await launch();
      let storageState;
      if (role.username) {
        const signIn = await browser.newContext();
        const reply = await signIn.request.post(Origin + '/api/auth/login', { data: { username: role.username, password: DemoPassword }, headers: { Origin, 'X-Requested-With': Brand.requestMarker } });
        if (!reply.ok()) throw new Error('Could not sign in as ' + role.username + ' (' + reply.status() + ').');
        storageState = await signIn.storageState();
        await signIn.close();
      }
      const seen = new Set();
      for (const viewport of Viewports) {
        const context = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.touch, isMobile: viewport.touch,
          reducedMotion: 'reduce', storageState,
        });
        const outcomes = [];
        for (let start = 0; start < Pages.length; start += 5) {
          const batch = Pages.slice(start, start + 5);
          const results = await Promise.all(batch.map((pagePath) => AuditPage(context, role, viewport, pagePath, pagePath === '/this-page-does-not-exist' ? [404] : [403])));
          results.forEach((outcome, index) => outcomes.push({ pagePath: batch[index], outcome }));
        }
        for (const { pagePath, outcome } of outcomes) {
          // A page this role cannot open lands on the sign-in page or No access; judge each landing page once per width.
          const key = viewport.name + ' ' + outcome.finalPath + ' ' + outcome.status;
          if (seen.has(key) && outcome.finalPath !== pagePath) continue;
          seen.add(key);
          rows.push({ role: role.name, viewport: viewport.name, page: pagePath, landed: outcome.finalPath, status: outcome.status, problems: outcome.problems, notes: outcome.notes });
        }
        await context.close();
      }
      await browser.close();
      browser = null;
    }
  } finally {
    if (browser) await browser.close();
    // Windows will not delete a database file that the app still has open, so wait for the app to exit first, and never
    // let a cleanup problem hide the results.
    await new Promise((resolve) => { server.once('exit', resolve); server.kill(); setTimeout(resolve, 5000); });
    try {
      fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (error) {
      console.error('Note: could not delete the temporary folder ' + temporary + ' (' + error.code + '). It is safe to delete by hand.');
    }
  }

  const failures = rows.filter((row) => row.problems.length);
  console.table(rows.map((row) => ({
    role: row.role, width: row.viewport, page: row.page + (row.landed !== row.page ? ' -> ' + row.landed : ''), http: row.status,
    result: row.problems.length ? 'FAIL (' + row.problems.length + ')' : 'ok',
  })));
  for (const row of failures) {
    console.log('\n' + row.role + ' | ' + row.viewport + ' | ' + row.page);
    for (const problem of row.problems) console.log('  - ' + problem);
  }
  const notes = Array.from(new Set(rows.flatMap((row) => row.notes || [])));
  if (notes.length) console.log('\nNotes (not failures):\n  - ' + notes.join('\n  - '));
  console.log('\n' + rows.length + ' page checks, ' + failures.length + ' failing.');
  process.exit(failures.length ? 1 : 0);
}

Main().catch((error) => { console.error(error.message || error); process.exit(2); });
