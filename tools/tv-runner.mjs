#!/usr/bin/env node
/*
 * TV runner: emulates the TizenBrew module on this computer.
 *
 * It does what TizenBrew does on the TV: it opens the start page in a browser
 * with a DevTools Protocol (CDP) connection, and each time a page or frame
 * starts (Runtime.executionContextCreated) it runs dist/userScript.js in it.
 * The difference: the script comes from this folder, not from jsDelivr, and
 * the runner injects it again when you save the file.
 *
 *   node tools/tv-runner.mjs [start-url] [options]
 *
 * Options:
 *   --remote-portal  Use the published home screen (GitHub Pages), not docs/ from this folder
 *   --size WxH       Window size (default 1280x720). The page still sees a 1920x1080 TV screen.
 *   --tv-ua          Send a Samsung Tizen TV user agent
 *   --mouse          Report "mouse present" (the TV reports no mouse)
 *   --chrome PATH    Browser to use (also env CHROME). An older Chromium is closer to the TV.
 *   --port N         Port for the local files server (default 8099)
 *   --headless       No window (for automated tests); --cdp-port N fixes the DevTools port
 *
 * Keys: arrows, Enter = OK, Esc = Back, F1-F4 (fn+F1-F4 on a Mac) or Option+1-4 = Red, Green,
 * Yellow, Blue. Node 22 or newer (uses the built-in WebSocket).
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, watch, statSync, createReadStream } from 'node:fs';
import { dirname, join, normalize, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'dist', 'userScript.js');
const PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

/* ----- Options ----- */

const args = process.argv.slice(2);
const opt = { size: '1280x720', port: 8099, chrome: process.env.CHROME || '' };
let startUrl = '';
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--remote-portal') opt.remotePortal = true;
  else if (a === '--tv-ua') opt.tvUa = true;
  else if (a === '--mouse') opt.mouse = true;
  else if (a === '--size') opt.size = args[++i];
  else if (a === '--chrome') opt.chrome = args[++i];
  else if (a === '--port') opt.port = Number(args[++i]);
  else if (a === '--cdp-port') opt.cdpPort = Number(args[++i]);
  else if (a === '--headless') opt.headless = true;
  else if (a === '-h' || a === '--help') { usage(); process.exit(0); }
  else if (a.startsWith('-')) { console.error('Unknown option: ' + a); usage(); process.exit(1); }
  else startUrl = a;
}
function usage() {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(10, 23).join('\n').replace(/^ \* ?/gm, ''));
}

const [winW, winH] = opt.size.split('x').map(Number);
if (!winW || !winH) { console.error('--size must be like 1280x720'); process.exit(1); }
const TV_W = 1920, TV_H = 1080;
const LOCAL = `http://localhost:${opt.port}`;
const PORTAL = opt.remotePortal ? PKG.websiteURL : `${LOCAL}/docs/index.html`;
if (!startUrl) startUrl = PORTAL;
const TIZEN_UA = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36';

/* ----- The script that the runner injects ----- */

// Option+1..4 = color keys. Mac keyboards send F1-F4 only with fn.
const PRELUDE = `(function () {
  if (window.__tvbRunnerKeys) return; window.__tvbRunnerKeys = true;
  function map(e) {
    if (!e.altKey || e.ctrlKey || e.metaKey || !/^Digit[1-4]$/.test(e.code)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    var ev = new KeyboardEvent(e.type, { bubbles: true, cancelable: true });
    var code = 402 + Number(e.code.slice(5));
    Object.defineProperty(ev, 'keyCode', { get: function () { return code; } });
    Object.defineProperty(ev, 'which', { get: function () { return code; } });
    (document.activeElement || document).dispatchEvent(ev);
  }
  window.addEventListener('keydown', map, true);
  window.addEventListener('keyup', map, true);
})();
`;

let scriptText = '', scriptServed = '';
function loadScript() {
  let s = readFileSync(SCRIPT, 'utf8');
  if (!opt.remotePortal) {
    // Point the Yellow key / "Home" to the local home screen.
    s = s.replace(/var PORTAL_URL = '[^']*';/, `var PORTAL_URL = '${PORTAL}';`);
  }
  scriptServed = s;   // test pages that load the file with a script tag get the same home screen
  scriptText = PRELUDE + s + '\n//# sourceURL=tvb-userScript.js';
  const v = (s.match(/var VERSION = '([^']+)'/) || [])[1] || '?';
  return v;
}

/* ----- Local files server (home screen and test pages) ----- */

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.mp4': 'video/mp4',
  '.m3u8': 'application/vnd.apple.mpegurl', '.ico': 'image/x-icon' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, LOCAL).pathname);
  let file = normalize(join(ROOT, path));
  if (!file.startsWith(ROOT + sep) && file !== ROOT) { res.writeHead(403).end(); return; }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) { res.writeHead(404).end('Not found'); return; }
  if (file === SCRIPT) {
    res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
    res.end(scriptServed);
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  createReadStream(file).pipe(res);
});

/* ----- Browser ----- */

function findChrome() {
  const list = [opt.chrome,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'];
  return list.find(p => p && existsSync(p));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitForCdp(port) {
  for (let i = 0; i < 100; i++) {
    try { return await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await sleep(100); }
  }
  throw new Error('The browser did not open its DevTools port.');
}

/* ----- CDP connection (one WebSocket, flat sessions) ----- */

let ws, nextId = 1;
const pending = new Map();
const handlers = [];
function send(method, params = {}, sessionId) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params, sessionId }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }));
}
function onEvent(fn) { handlers.push(fn); }

const sessions = new Map();   // sessionId -> promise of its setup

async function setupPage(sessionId) {
  const tries = [
    send('Runtime.enable', {}, sessionId),
    send('Page.enable', {}, sessionId),
    send('Emulation.setDeviceMetricsOverride', {
      width: TV_W, height: TV_H, deviceScaleFactor: 1, mobile: false,
      scale: Math.min(winW / TV_W, winH / TV_H), screenWidth: TV_W, screenHeight: TV_H
    }, sessionId),
  ];
  if (opt.tvUa) tries.push(send('Emulation.setUserAgentOverride', { userAgent: TIZEN_UA }, sessionId));
  for (const t of tries) { try { await t; } catch (e) { console.warn('  (setup) ' + e.message); } }
  await send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
}

function inject(sessionId, contextId) {
  send('Runtime.evaluate', { expression: scriptText, contextId }, sessionId).then(r => {
    if (r && r.exceptionDetails) console.log('  Script error: ' + describe(r.exceptionDetails));
  }).catch(() => { /* the context closed */ });
}

function describe(d) {
  const ex = d.exception && (d.exception.description || d.exception.value);
  return (ex || d.text || 'error').split('\n').slice(0, 3).join(' | ');
}

async function main() {
  const chrome = findChrome();
  if (!chrome) { console.error('No Chrome found. Use --chrome PATH or set CHROME.'); process.exit(1); }
  if (typeof WebSocket !== 'function') { console.error('Node 22 or newer is needed.'); process.exit(1); }

  const version = loadScript();
  await new Promise((resolve, reject) => server.once('error', reject).listen(opt.port, '127.0.0.1', resolve))
    .catch(e => { console.error(`Port ${opt.port} is in use. Use --port N.`); process.exit(1); });

  const cdpPort = opt.cdpPort || 9300 + Math.floor(Math.random() * 500);
  // Headless runs (tests) get a fresh profile, so they also run next to an open runner.
  const profile = opt.headless ? mkdtempSync(join(tmpdir(), 'tv-runner-')) : join(ROOT, '.tv-runner-profile');
  const proc = spawn(chrome, [
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-default-apps',
    // One process for all frames, as on the TV. Then every frame is in one CDP session.
    '--disable-site-isolation-trials', '--disable-features=IsolateOrigins,site-per-process',
    '--autoplay-policy=no-user-gesture-required',
    // No mouse, as on the TV: (hover: none) and (pointer: none), and no touch screen.
    // (CDP media emulation does not cover hover/pointer, and touch emulation adds touch events.)
    ...(opt.mouse ? [] : ['--blink-settings=primaryHoverType=1,availableHoverTypes=1,primaryPointerType=1,availablePointerTypes=1']),
    `--window-size=${winW},${winH + 30}`,
    ...(opt.headless ? ['--headless=new', 'about:blank'] : ['--app=about:blank'])
  ], { stdio: 'ignore' });
  proc.on('exit', () => { console.log('Browser closed.'); server.close(); process.exit(0); });
  const quit = () => { try { proc.kill(); } catch { /* gone */ } };
  process.on('SIGINT', quit); process.on('SIGTERM', quit);

  const info = await waitForCdp(cdpPort);
  ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = m => {
    const msg = JSON.parse(m.data);
    if (msg.id) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (!p) return;
      if (msg.error) p.reject(new Error(p.method + ': ' + msg.error.message)); else p.resolve(msg.result);
      return;
    }
    for (const h of handlers) h(msg);
  };

  onEvent(async msg => {
    const { method, params, sessionId } = msg;
    if (method === 'Target.attachedToTarget' && params.targetInfo.type === 'page') {
      sessions.set(params.sessionId, setupPage(params.sessionId));
    } else if (method === 'Target.detachedFromTarget') {
      sessions.delete(params.sessionId);
    } else if (method === 'Runtime.executionContextCreated' && sessionId) {
      const ctx = params.context;
      // Like TizenBrew: every new page and frame context. Skip extension and blank contexts.
      if (ctx.auxData && ctx.auxData.isDefault && /^https?:/.test(ctx.origin)) inject(sessionId, ctx.id);
    } else if (method === 'Runtime.exceptionThrown') {
      const d = params.exceptionDetails;
      if (/tvb-userScript\.js/.test(JSON.stringify(d.stackTrace || d.url || ''))) console.log('  Script error: ' + describe(d));
    } else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      const st = JSON.stringify(params.stackTrace || '');
      if (/tvb-userScript\.js/.test(st)) console.log('  console.error: ' + params.args.map(a => a.value || a.description).join(' '));
    } else if (method === 'Page.frameNavigated' && params.frame && !params.frame.parentId) {
      console.log('Page: ' + params.frame.url);
    }
  });

  // Attaches to the open page and to each new tab or pop-up, so they all get the script.
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  for (let i = 0; i < 50 && !sessions.size; i++) await sleep(100);
  const [firstSession, ready] = sessions.entries().next().value || [];
  if (!firstSession) throw new Error('No browser page found.');
  await ready;
  await send('Page.navigate', { url: startUrl }, firstSession);

  console.log(`TV runner: ${PKG.appName} script version ${version}`);
  console.log(`  Start page:  ${startUrl}`);
  console.log(`  Home screen: ${PORTAL}`);
  console.log(`  TV screen 1920x1080 in a ${winW}x${winH} window · ${opt.mouse ? 'mouse present' : 'no mouse (hover: none), like the TV'}${opt.tvUa ? ' · Tizen user agent' : ''}`);
  console.log('  Keys: arrows, Enter = OK, Esc = Back, Option+1-4 or fn+F1-F4 = Red, Green, Yellow, Blue');
  console.log('  Save dist/userScript.js and the page reloads with the new script. Ctrl+C or close the window to stop.');

  let timer;
  watch(SCRIPT, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const v = loadScript();
        console.log(`Script changed (version ${v}): reload.`);
        for (const s of sessions.keys()) send('Page.reload', {}, s).catch(() => {});
      } catch (e) { console.log('Cannot read the script: ' + e.message); }
    }, 150);
  });
}

main().catch(e => { console.error(e.message); process.exit(1); });
