/*
 * TV Browser - TizenBrew module script.
 *
 * TizenBrew injects this file into every page and every frame. The site
 * loads as the main page, so X-Frame-Options does not block it.
 *
 * Top page:  remote-control cursor, menu (Red), video finder (Green),
 *            home (Yellow), full-screen video (Blue), media keys.
 * Frames:    report their videos and stream URLs to the top page, forward
 *            remote keys to it, and run clicks / full screen on its command.
 *
 * ES5 only, so that it runs on Tizen 3.0+ (Chrome 47+).
 */
(function () {
  'use strict';
  if (window.__tvbLoaded) return;
  window.__tvbLoaded = true;

  // Set by scripts/configure.sh. Not configured = local test setup.
  var PORTAL_URL = 'https://christianheidorn.github.io/tv-app/';
  if (PORTAL_URL.indexOf('__') === 0) PORTAL_URL = '/docs/index.html';

  var IS_TOP = false;
  try { IS_TOP = window.top === window.self; } catch (e) { IS_TOP = false; }

  var VERSION = '2.11.0';
  var TAG = 'tvb1';
  var Z = '2147483647';
  var K = {
    LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009, ESC: 27,
    RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406,
    PLAYPAUSE: 10252, PLAY: 415, PAUSE: 19, STOP: 413, FF: 417, RW: 412,
    IME_DONE: 65376, IME_CANCEL: 65385
  };
  var MEDIA_RE = /\.(m3u8|mpd|mp4|webm|m4v|mov)(\?|#|$)/i;

  // Shared state. In frames this is a copy that the top page sends.
  var st = { mode: 'none', cursor: true };   // mode: none | menu | videos | links | tv | fs

  /*
   * "This device has a mouse." A TV remote has no mouse, so the TV reports
   * hover: none. Many sites put their hover effects (menus, flip cards) in
   * @media (hover: hover) blocks, or ask matchMedia. The remote cursor works
   * like a mouse, so we change these conditions to "mouse present".
   */
  var MQ_YES_RE = /\(\s*(any-)?(hover|pointer)\s*(:\s*(hover|fine)\s*)?\)/gi;
  var MQ_NO_RE = /\(\s*(any-)?(hover\s*:\s*none|pointer\s*:\s*(none|coarse))\s*\)/gi;
  function unlockMq(q) {
    return String(q).replace(MQ_NO_RE, '(max-width: 0px)').replace(MQ_YES_RE, '(min-width: 0px)');
  }
  var DEVICE_HOVER = null;   // what the device itself reports (for the Hover check)
  (function () {
    var orig = window.matchMedia;
    if (typeof orig !== 'function') return;
    try { DEVICE_HOVER = orig.call(window, '(hover: hover)').matches; } catch (e) { /* old engine */ }
    try {
      window.matchMedia = function (q) { return orig.call(window, unlockMq(q)); };
    } catch (e) { /* read-only */ }
  })();

  /* =====================================================================
   * Helpers
   * ===================================================================== */

  function post(win, msg) {
    msg.tvb = TAG;
    try { win.postMessage(msg, '*'); } catch (e) { /* frame is gone */ }
  }

  /*
   * Styles are set only through CSSOM (element.style.setProperty). A strict site
   * CSP (style-src without 'unsafe-inline') blocks <style> elements and style
   * attributes, but it does not block CSSOM. All values are !important, so that
   * site CSS cannot change our elements.
   */
  function css(el, props) {
    for (var k in props) {
      if (props.hasOwnProperty(k)) {
        try { el.style.setProperty(k, String(props[k]), 'important'); } catch (e) { /* old engine */ }
      }
    }
    return el;
  }

  // Every element we make starts from 'all: initial', so site CSS has no effect.
  var BASE = {
    all: 'initial', display: 'block', 'box-sizing': 'border-box', color: 'inherit',
    'font-family': 'inherit', 'font-size': 'inherit', 'font-weight': 'inherit', 'line-height': 'inherit'
  };

  function mk(tag, style, text) {
    var el = document.createElement(tag);
    if (style) { css(el, BASE); css(el, style); }
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }

  function frames() { return document.querySelectorAll('iframe, frame'); }

  function frameAt(i) { return frames()[i] || null; }

  function frameIndexOf(win) {
    var fs = frames();
    for (var i = 0; i < fs.length; i++) if (fs[i].contentWindow === win) return i;
    return -1;
  }

  function isFrameEl(el) { return el && (el.tagName === 'IFRAME' || el.tagName === 'FRAME'); }

  function broadcast(msg) {
    var fs = frames();
    for (var i = 0; i < fs.length; i++) {
      var copy = {};
      for (var k in msg) if (msg.hasOwnProperty(k)) copy[k] = msg[k];
      post(fs[i].contentWindow, copy);
    }
  }

  function isEditable(el) {
    if (!el || el === document.body) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
    if (el.tagName !== 'INPUT') return false;
    return !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/i.test(el.type || '');
  }

  function closestTag(el, tag) {
    while (el && el.nodeType === 1) {
      if (el.tagName === tag) return el;
      el = el.parentElement;
    }
    return null;
  }

  function fmt(s) {
    if (s === Infinity) return 'LIVE';
    if (!isFinite(s)) return '--:--';
    s = Math.max(0, Math.floor(s));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
  }

  function shortUrl(u) {
    var m = /^https?:\/\/([^\/?#]+)([^?#]*)/i.exec(u);
    if (!m) return u;
    var path = m[2].length > 50 ? '…' + m[2].slice(-50) : m[2];
    return m[1] + path;
  }

  function stop(e) {
    e.preventDefault();
    e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  }

  var FONT = 'Helvetica, Arial, sans-serif';

  var S = {
    cursor: {
      position: 'fixed', left: '0', top: '0', 'z-index': Z, width: '1.7vw', height: '1.7vw',
      margin: '-.85vw 0 0 -.85vw', 'border-radius': '50%', background: 'rgba(77,163,255,.45)',
      border: '.2vw solid #fff', 'box-shadow': '0 0 .5vw rgba(0,0,0,.9)', 'pointer-events': 'none',
      transition: 'transform .1s'
    },
    fsBox: {
      position: 'fixed', top: '0', left: '0', width: '100vw', height: '100vh', 'z-index': Z,
      background: '#000', overflow: 'hidden', color: '#fff',
      'font-family': FONT, 'font-size': '1.5vw', 'line-height': '1.4'
    },
    osd: {
      position: 'absolute', left: '0', right: '0', bottom: '0', padding: '4vw 5vw 3vw',
      background: 'linear-gradient(transparent, rgba(0,0,0,.85))', opacity: '0',
      transition: 'opacity .3s', 'pointer-events': 'none'
    },
    osdTitle: {
      'font-size': '1.8vw', 'margin-bottom': '1.2vw', 'white-space': 'nowrap',
      overflow: 'hidden', 'text-overflow': 'ellipsis'
    },
    bar: { height: '.5vw', background: 'rgba(255,255,255,.25)', 'border-radius': '.25vw', overflow: 'hidden' },
    fill: { height: '100%', width: '0', background: '#4da3ff' },
    row: { display: 'flex', 'justify-content': 'space-between', 'margin-top': '1vw', color: '#cfd5e2' },
    inline: { display: 'inline' },
    msg: {
      position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%,-50%)',
      'max-width': '60vw', 'text-align': 'center', 'font-size': '1.8vw', 'text-shadow': '0 .1vw .4vw #000'
    },
    panel: {
      position: 'fixed', top: '0', right: '0', width: '36vw', height: '100vh', 'z-index': Z,
      background: 'rgba(14,17,23,.97)', color: '#e8eaf0', 'font-family': FONT, 'font-size': '1.4vw',
      'line-height': '1.4', padding: '3vw 2.5vw', 'box-shadow': '-.5vw 0 2vw rgba(0,0,0,.6)'
    },
    panelTitle: { color: '#fff', 'font-size': '2vw', 'font-weight': 'bold', 'line-height': '1.3', margin: '0 0 1.5vw' },
    list: { 'max-height': '72vh', overflow: 'hidden' },
    item: {
      padding: '1vw 1.2vw', 'border-radius': '.6vw', 'margin-bottom': '.5vw', background: '#1b2130',
      'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis'
    },
    itemSel: { background: '#3b6fd9', color: '#fff' },
    itemOff: { background: 'transparent', color: '#8a93a6', 'white-space': 'normal' },
    hint: { color: '#8a93a6', 'font-size': '1.1vw', 'margin-top': '1.5vw' },
    toast: {
      position: 'fixed', left: '50%', bottom: '5vh', transform: 'translateX(-50%)', 'z-index': Z,
      'max-width': '70vw', background: 'rgba(30,36,50,.96)', color: '#fff', 'font-family': FONT,
      'font-size': '1.4vw', 'line-height': '1.4', padding: '1vw 2vw', 'border-radius': '.7vw',
      opacity: '0', transition: 'opacity .25s', 'pointer-events': 'none'
    },
    // Site elements in full screen: no 'all: initial', only the layout changes.
    fsVideo: {
      position: 'absolute', top: '0', left: '0', width: '100%', height: '100%', 'max-width': 'none',
      'max-height': 'none', 'min-width': '0', 'min-height': '0', margin: '0', transform: 'none',
      'object-fit': 'contain', background: '#000', display: 'block', visibility: 'visible', opacity: '1'
    },
    fsFrame: {
      position: 'fixed', top: '0', left: '0', width: '100vw', height: '100vh', 'max-width': 'none',
      'max-height': 'none', margin: '0', border: '0', transform: 'none', 'z-index': Z, background: '#000',
      display: 'block', visibility: 'visible', opacity: '1'
    }
  };

  var savedOverflow = null;
  function lockScroll(on) {
    var de = document.documentElement;
    if (on && savedOverflow === null) {
      savedOverflow = { v: de.style.getPropertyValue('overflow'), p: de.style.getPropertyPriority('overflow') };
      de.style.setProperty('overflow', 'hidden', 'important');
    }
    if (!on && savedOverflow !== null) {
      if (savedOverflow.v) de.style.setProperty('overflow', savedOverflow.v, savedOverflow.p);
      else de.style.removeProperty('overflow');
      savedOverflow = null;
    }
  }

  /* =====================================================================
   * Media discovery (all contexts)
   * ===================================================================== */

  var vidSeq = 0;
  function vidId(v) { if (!v.__tvbId) v.__tvbId = ++vidSeq; return v.__tvbId; }

  function findVideo(id) {
    var vs = document.getElementsByTagName('video');
    for (var i = 0; i < vs.length; i++) if (vs[i].__tvbId === id) return vs[i];
    return null;
  }

  try { performance.setResourceTimingBufferSize(1000); } catch (e) { /* old engine */ }

  var seenUrls = {}, urlList = [];
  function addUrl(u) {
    if (!u || seenUrls[u] || !/^https?:/i.test(u) || !MEDIA_RE.test(u)) return;
    seenUrls[u] = true;
    urlList.push(u);
    if (urlList.length > 60) urlList.shift();
  }

  function harvest() {
    try {
      var es = performance.getEntriesByType('resource');
      for (var i = 0; i < es.length; i++) addUrl(es[i].name);
      if (es.length > 500) performance.clearResourceTimings();
    } catch (e) { /* no resource timing */ }
    var els = document.querySelectorAll('video, source');
    for (var j = 0; j < els.length; j++) addUrl(els[j].currentSrc || els[j].src);
  }
  try { performance.addEventListener('resourcetimingbufferfull', harvest); } catch (e) { /* ignore */ }

  function localMedia() {
    harvest();
    var out = [], vs = document.getElementsByTagName('video');
    for (var i = 0; i < vs.length; i++) {
      var v = vs[i];
      if (v.__tvbOwn) continue;
      var r = v.getBoundingClientRect();
      out.push({
        id: vidId(v), path: [],
        w: Math.round(r.width), h: Math.round(r.height),
        playing: !v.paused && !v.ended, d: v.duration
      });
    }
    return { vids: out, urls: urlList.slice() };
  }

  var childReports = [];   // { win, data, ts }

  // Media of this document and of all frames below it. Paths are frame indexes.
  function collect() {
    var mine = localMedia(), now = Date.now();
    var res = { vids: mine.vids, urls: mine.urls };
    for (var i = 0; i < childReports.length; i++) {
      var c = childReports[i];
      if (now - c.ts > 6000) continue;
      var idx = frameIndexOf(c.win);
      if (idx < 0) continue;
      for (var j = 0; j < c.data.vids.length; j++) {
        var v = c.data.vids[j];
        res.vids.push({ id: v.id, path: [idx].concat(v.path), w: v.w, h: v.h, playing: v.playing, d: v.d });
      }
      for (var k = 0; k < c.data.urls.length; k++) {
        if (res.urls.indexOf(c.data.urls[k]) < 0) res.urls.push(c.data.urls[k]);
      }
    }
    return res;
  }

  function pushUp() { if (!IS_TOP) post(window.parent, { type: 'report', data: collect() }); }

  function storeReport(win, data) {
    for (var i = 0; i < childReports.length; i++) {
      if (childReports[i].win === win) { childReports[i].data = data; childReports[i].ts = Date.now(); return; }
    }
    childReports.push({ win: win, data: data, ts: Date.now() });
  }

  function pauseAll() {
    var vs = document.getElementsByTagName('video');
    for (var i = 0; i < vs.length; i++) if (!vs[i].__tvbOwn) { try { vs[i].pause(); } catch (e) { /* ignore */ } }
    broadcast({ type: 'pauseall' });
  }

  /* =====================================================================
   * Full-screen video (the context that owns the video)
   * ===================================================================== */

  var fs = null;   // { v, ph, box, osd, fill, time, msg, saved, timer, handlers }

  var SUBS = 'tvb.subs.';
  function subsOn() { try { return localStorage.getItem(SUBS + location.host) === '1'; } catch (e) { return false; } }

  // Subtitles follow the setting: the video's text tracks, and JW Player's own captions.
  function applySubs(v) {
    var on = subsOn(), first = true, i;
    try {
      var tt = v ? v.textTracks : null;
      for (i = 0; tt && i < tt.length; i++) {
        if (!/subtitles|captions/.test(tt[i].kind)) continue;
        var want = on && first ? 'showing' : 'disabled';
        if (tt[i].mode !== want) tt[i].mode = want;
        first = false;
      }
    } catch (e) { /* old engine */ }
    try {
      var jw = typeof window.jwplayer === 'function' ? window.jwplayer() : null;
      if (jw && jw.setCurrentCaptions && jw.getCurrentCaptions) {
        var cur = jw.getCurrentCaptions();
        if (!on && cur) jw.setCurrentCaptions(0);
        if (on && !cur && jw.getCaptionsList && jw.getCaptionsList().length > 1) jw.setCurrentCaptions(1);
      }
    } catch (e) { /* not JW Player */ }
    var jc = document.querySelectorAll('.jw-captions, .jw-text-track-container');
    for (i = 0; i < jc.length; i++) css(jc[i], { display: on ? '' : 'none' });
  }

  function enterFs(v) {
    if (fs) exitFs();
    var box = mk('div', S.fsBox);
    var osd = mk('div', S.osd);
    var title = mk('div', S.osdTitle, document.title || location.hostname);
    var bar = mk('div', S.bar), fill = mk('div', S.fill);
    var row = mk('div', S.row), time = mk('span', S.inline, '');
    var hint = mk('span', S.inline, 'OK: play/pause · ◀ ▶: 10 s · ▲ ▼: 1 min · Back: close');
    var msg = mk('div', S.msg, '');
    bar.appendChild(fill);
    row.appendChild(time);
    row.appendChild(hint);
    osd.appendChild(title);
    osd.appendChild(bar);
    osd.appendChild(row);

    // Move the video into our full-screen box. Done in one task, so it keeps playing.
    var ph = null;
    if (!v.__tvbOwn && v.parentNode) {
      ph = document.createComment('tvb-video');
      v.parentNode.insertBefore(ph, v);
    }
    document.documentElement.appendChild(box);
    var saved = { css: v.style.cssText, controls: v.controls };
    box.appendChild(v);
    box.appendChild(msg);
    box.appendChild(osd);
    v.controls = false;
    css(v, S.fsVideo);
    applySubs(v);
    lockScroll(true);

    var h = {
      time: function () { updOsd(); },
      play: function () { msg.textContent = ''; showOsd(); },
      pause: function () { showOsd(); },
      wait: function () { msg.textContent = 'Loading…'; },
      err: function () { msg.textContent = 'This video cannot play here (DRM, login or special header). Press Back.'; }
    };
    v.addEventListener('timeupdate', h.time);
    v.addEventListener('durationchange', h.time);
    v.addEventListener('playing', h.play);
    v.addEventListener('pause', h.pause);
    v.addEventListener('waiting', h.wait);
    v.addEventListener('error', h.err);

    fs = { v: v, ph: ph, box: box, osd: osd, fill: fill, time: time, msg: msg, saved: saved, timer: null, h: h };
    fs.guard = setInterval(function () {
      if (!fs || fs.v !== v) return;
      if (v.parentNode !== box) box.insertBefore(v, box.firstChild);
      css(v, S.fsVideo);
      if (v.controls) v.controls = false;
      applySubs(v);
    }, 400);
    updOsd();
    showOsd();
    if (v.paused) { var p = v.play(); if (p && p.catch) p.catch(function () { /* shown by events */ }); }
  }

  function exitFs() {
    if (!fs) return;
    var v = fs.v, h = fs.h;
    v.removeEventListener('timeupdate', h.time);
    v.removeEventListener('durationchange', h.time);
    v.removeEventListener('playing', h.play);
    v.removeEventListener('pause', h.pause);
    v.removeEventListener('waiting', h.wait);
    v.removeEventListener('error', h.err);
    clearTimeout(fs.timer);
    clearInterval(fs.guard);
    if (v.__tvbOwn) {
      v.pause();
      v.removeAttribute('src');
      try { v.load(); } catch (e) { /* ignore */ }
    } else {
      v.style.cssText = fs.saved.css;
      v.controls = fs.saved.controls;
      if (fs.ph && fs.ph.parentNode) { fs.ph.parentNode.insertBefore(v, fs.ph); fs.ph.parentNode.removeChild(fs.ph); }
    }
    if (fs.box.parentNode) fs.box.parentNode.removeChild(fs.box);
    lockScroll(false);
    fs = null;
  }

  function updOsd() {
    if (!fs) return;
    var v = fs.v, d = v.duration;
    fs.time.textContent = fmt(v.currentTime) + ' / ' + fmt(d);
    css(fs.fill, { width: isFinite(d) && d > 0 ? (v.currentTime / d * 100) + '%' : (d === Infinity ? '100%' : '0') });
  }

  function showOsd() {
    if (!fs) return;
    css(fs.osd, { opacity: '1' });
    clearTimeout(fs.timer);
    fs.timer = setTimeout(function () { if (fs && !fs.v.paused) css(fs.osd, { opacity: '0' }); }, 4000);
  }

  // Make a frame element cover the screen, so that its full-screen video is visible.
  function frameFull(f, on) {
    if (on) {
      if (f.__tvbCss === undefined) f.__tvbCss = f.style.cssText;
      css(f, S.fsFrame);
      lockScroll(true);
      // A transformed parent can keep the frame small. Then use real full screen.
      var r = f.getBoundingClientRect();
      if (r.width < window.innerWidth * 0.9 || r.height < window.innerHeight * 0.9) {
        var rf = f.requestFullscreen || f.webkitRequestFullscreen;
        if (rf) { try { rf.call(f); } catch (e) { /* no user gesture */ } }
      }
    } else {
      if (f.__tvbCss !== undefined) f.style.cssText = f.__tvbCss;
      f.__tvbCss = undefined;
      lockScroll(false);
      var fe = document.fullscreenElement || document.webkitFullscreenElement;
      if (fe === f) {
        var ex = document.exitFullscreen || document.webkitExitFullscreen;
        if (ex) { try { ex.call(document); } catch (e) { /* ignore */ } }
      }
    }
  }

  // Run a command in this context or route it down the frame path.
  function sendCmd(path, cmd) {
    if (!path.length) { execCmd(cmd); return; }
    var f = frameAt(path[0]);
    if (!f) return;
    if (cmd.op === 'fs-on') frameFull(f, true);
    if (cmd.op === 'fs-off') frameFull(f, false);
    post(f.contentWindow, { type: 'cmd', path: path.slice(1), cmd: cmd });
  }

  function execCmd(cmd) {
    if (cmd.op === 'fs-on') { var t = findVideo(cmd.vid); if (t) enterFs(t); return; }
    if (cmd.op === 'fs-off') { exitFs(); return; }
    var v = fs && fs.v.__tvbId === cmd.vid ? fs.v : findVideo(cmd.vid);
    if (!v) return;
    switch (cmd.op) {
      case 'toggle': if (v.paused) v.play(); else v.pause(); break;
      case 'play': v.play(); break;
      case 'pause': v.pause(); break;
      case 'seek':
        if (isFinite(v.duration)) v.currentTime = Math.max(0, Math.min(v.duration - 1, v.currentTime + cmd.arg));
        break;
    }
    showOsd();
  }

  /* =====================================================================
   * Pointer simulation (all contexts)
   * ===================================================================== */

  // Real browsers send enter/leave events without bubbling, all others bubble.
  function noBubble(type) { return /(enter|leave)$/.test(type); }

  function fireMouse(el, type, x, y, related) {
    if (!el) return;
    var ev, b = !noBubble(type);
    try {
      ev = new MouseEvent(type, { bubbles: b, cancelable: b, view: window, detail: /click|down|up/.test(type) ? 1 : 0,
        clientX: x, clientY: y, screenX: x, screenY: y, button: 0,
        buttons: type === 'mousedown' ? 1 : 0, relatedTarget: related || null });
    } catch (e) {
      ev = document.createEvent('MouseEvents');
      ev.initMouseEvent(type, b, b, window, 1, x, y, x, y, false, false, false, false, 0, related || null);
    }
    el.dispatchEvent(ev);
  }

  function firePointer(el, type, x, y, related) {
    if (!el || typeof window.PointerEvent !== 'function') return;
    var b = !noBubble(type);
    try {
      el.dispatchEvent(new PointerEvent(type, { bubbles: b, cancelable: b, view: window,
        clientX: x, clientY: y, screenX: x, screenY: y, pointerId: 1, pointerType: 'mouse', isPrimary: true,
        width: 1, height: 1, button: type === 'pointermove' ? -1 : 0,
        buttons: type === 'pointerdown' ? 1 : 0, relatedTarget: related || null }));
    } catch (e) { /* ignore */ }
  }

  /* ----- CSS :hover emulation -----
   * Scripts cannot turn on the CSS :hover state. For each site rule with :hover
   * (or :active) we add a copy that uses an attribute instead, and we set that
   * attribute on the element below the cursor and on its ancestors.
   * The copy goes into the same sheet, directly after the original rule, so the
   * cascade order and the @media conditions stay the same. CSP does not block
   * CSSOM changes (insertRule). Cross-origin sheets cannot be read; we load
   * them again with XHR when the server allows CORS.
   */
  var HOV = 'data-tvb-hover', ACT = 'data-tvb-active';
  var PSEUDO_RE = /:(hover|active)(?![\w-])/g;
  var hoverSheets = [];     // sheets already done: { sheet, n }
  var hoverExtra = null;    // sheet that holds copies of cross-origin rules
  var fetchedCss = {};      // href -> true (requested)
  // Numbers for the "Hover check" screen (menu).
  var hovStat = { sheets: 0, readable: 0, cross: 0, crossOk: 0, crossFail: 0, unlocked: 0,
    rules: 0, copies: 0, failed: 0, failSel: '', moves: 0, last: '', err: '' };

  function hasPseudo(sel) { PSEUDO_RE.lastIndex = 0; return PSEUDO_RE.test(sel); }

  // Splits a selector list at top-level commas (not inside brackets or strings).
  function splitList(sel) {
    var out = [], depth = 0, q = '', start = 0;
    for (var i = 0; i < sel.length; i++) {
      var c = sel.charAt(i);
      if (q) { if (c === '\\') i++; else if (c === q) q = ''; continue; }
      if (c === '"' || c === "'") q = c;
      else if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (c === ',' && depth === 0) { out.push(sel.slice(start, i)); start = i + 1; }
    }
    out.push(sel.slice(start));
    return out;
  }

  // Only the parts of a list that have :hover/:active, with the pseudo-class replaced.
  // Returns '' when no part has one.
  function mapSelector(sel) {
    var parts = splitList(sel), out = [];
    for (var i = 0; i < parts.length; i++) {
      if (!hasPseudo(parts[i])) continue;
      out.push(parts[i].replace(PSEUDO_RE, function (m, p) {
        return p === 'hover' ? '[' + HOV + ']' : '[' + ACT + ']';
      }).replace(/^\s+|\s+$/g, ''));
    }
    return out.join(', ');
  }

  function absUrls(text, base) {
    if (!base) return text;
    return text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, function (m, q, u) {
      if (/^(data:|https?:|\/\/|#|blob:)/i.test(u)) return m;
      try { return 'url("' + new URL(u, base).href + '")'; } catch (e) { return m; }
    });
  }

  // Changes a hover-only media condition (see unlockMq) in place. CSSOM, so CSP allows it.
  function unlockMedia(ml) {
    if (!ml) return;
    var t = ml.mediaText, u = unlockMq(t);
    if (u === t) return;
    try { ml.mediaText = u; hovStat.unlocked++; } catch (e) { /* ignore */ }
  }

  // Adds copies inside one rule list.
  function patchRules(owner, list) {
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (r.type === 3 && r.styleSheet) {           // @import
        var imp = r.styleSheet, il;
        try { il = imp.cssRules; } catch (e) { il = null; }
        if (il) patchRules(imp, il); else fetchCrossOrigin(imp);
        continue;
      }
      if (r.cssRules && r.type !== 1) {             // @media, @supports, ...
        if (r.media) unlockMedia(r.media);
        try { patchRules(r, r.cssRules); } catch (e) { /* ignore */ }
        continue;
      }
      if (r.type !== 1 || !r.selectorText || r.selectorText.indexOf(':') < 0) continue;
      if (r.selectorText.indexOf(HOV) >= 0 || r.selectorText.indexOf(ACT) >= 0) continue;
      if (!hasPseudo(r.selectorText)) continue;
      var sel = mapSelector(r.selectorText);
      if (!sel) continue;
      var next = list[i + 1];
      if (next && next.selectorText === sel) { i++; continue; }   // copy exists
      hovStat.rules++;
      try {
        owner.insertRule(sel + '{' + r.style.cssText + '}', i + 1);
        hovStat.copies++;
        i++;
      } catch (e) { hovStat.failed++; hovStat.failSel = sel.slice(0, 80); }
    }
  }

  function inDocument(sheet) {
    return Array.prototype.indexOf.call(document.styleSheets, sheet) >= 0;
  }

  // A sheet for the copies of cross-origin rules.
  function extraSheet() {
    if (hoverExtra) return hoverExtra;
    // 1. A constructed sheet (newer engines). CSP does not block it.
    try {
      if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in document) {
        var cs = new CSSStyleSheet();
        document.adoptedStyleSheets = document.adoptedStyleSheets.concat([cs]);
        hoverExtra = cs;
        return cs;
      }
    } catch (e) { /* not supported */ }
    // 2. Our own <style> element. A strict CSP blocks it: then it is not in document.styleSheets.
    try {
      var el = document.createElement('style');
      el.__tvbOwn = true;
      (document.head || document.documentElement).appendChild(el);
      if (el.sheet && inDocument(el.sheet)) { hoverExtra = el.sheet; return hoverExtra; }
      el.parentNode.removeChild(el);
    } catch (e) { /* blocked */ }
    // 3. The last sheet of the site that we can change.
    for (var i = document.styleSheets.length - 1; i >= 0; i--) {
      try { var sh = document.styleSheets[i]; if (sh.cssRules) { hoverExtra = sh; return sh; } } catch (e) { /* cross-origin */ }
    }
    return null;
  }

  // Top-level blocks of CSS text: [{ pre: 'selector or @rule', body: '...' }].
  function cssBlocks(text) {
    var out = [], i = 0, n = text.length, start = 0, q = '';
    while (i < n) {
      var c = text.charAt(i);
      if (q) { if (c === '\\') i++; else if (c === q) q = ''; i++; continue; }
      if (c === '"' || c === "'") { q = c; i++; continue; }
      if (c === ';') { start = i + 1; i++; continue; }        // @import, @charset
      if (c === '{') {
        var depth = 1, j = i + 1, q2 = '';
        while (j < n && depth) {
          var d = text.charAt(j);
          if (q2) { if (d === '\\') j++; else if (d === q2) q2 = ''; }
          else if (d === '"' || d === "'") q2 = d;
          else if (d === '{') depth++;
          else if (d === '}') depth--;
          j++;
        }
        out.push({ pre: text.slice(start, i).replace(/^\s+|\s+$/g, ''), body: text.slice(i + 1, j - 1) });
        i = j;
        start = j;
        continue;
      }
      if (c === '}') start = i + 1;
      i++;
    }
    return out;
  }

  // Copies of :hover rules from CSS text (a cross-origin sheet loaded with XHR).
  // Rules in a hover-only block (now unlocked) are all copied, the others only with :hover.
  function hoverRulesFromText(text, base, media) {
    var out = [];
    var top = media && media !== 'all' ? '@media ' + media : '';
    var topU = top ? unlockMq(top) : '';
    (function walk(src, wrap, gated) {
      var blocks = cssBlocks(src);
      for (var i = 0; i < blocks.length; i++) {
        var b = blocks[i];
        if (/^@(media|supports)/i.test(b.pre)) {
          var u = unlockMq(b.pre);
          walk(b.body, wrap.concat([u]), gated || u !== b.pre);
          continue;
        }
        if (b.pre.charAt(0) === '@') continue;
        var sel = hasPseudo(b.pre) ? (gated ? b.pre.replace(PSEUDO_RE, function (m, p) {
          return p === 'hover' ? '[' + HOV + ']' : '[' + ACT + ']';
        }) : mapSelector(b.pre)) : (gated ? b.pre : '');
        if (!sel) continue;
        var txt = sel + '{' + absUrls(b.body, base) + '}';
        for (var w = wrap.length - 1; w >= 0; w--) txt = wrap[w] + '{' + txt + '}';
        out.push(txt);
      }
    })(text.replace(/\/\*[\s\S]*?\*\//g, ''), topU ? [topU] : [], topU !== top);
    return out;
  }

  function fetchCrossOrigin(sheet) {
    var href = sheet.href;
    if (!href || fetchedCss[href]) return;
    fetchedCss[href] = true;
    var media = sheet.media && sheet.media.mediaText;
    try {
      var x = new XMLHttpRequest();
      x.open('GET', href, true);
      x.onload = function () {
        if (x.status < 200 || x.status >= 300) { hovStat.crossFail++; return; }
        hovStat.crossOk++;
        var rules = hoverRulesFromText(x.responseText, href, media);
        if (!rules.length) return;
        var target = extraSheet();
        if (!target) { hovStat.failed += rules.length; return; }
        for (var i = 0; i < rules.length; i++) {
          hovStat.rules++;
          try { target.insertRule(rules[i], target.cssRules.length); hovStat.copies++; }
          catch (e) { hovStat.failed++; hovStat.failSel = rules[i].slice(0, 80); }
        }
      };
      x.onerror = function () { hovStat.crossFail++; };
      x.send();
    } catch (e) { hovStat.crossFail++; }
  }

  function sheetDone(sheet) {
    for (var i = 0; i < hoverSheets.length; i++) if (hoverSheets[i].sheet === sheet) return hoverSheets[i];
    return null;
  }

  // Runs often, but does real work only for new sheets or sheets with new rules.
  function patchHoverRules() {
    var sheets = document.styleSheets, readable = 0, cross = 0;
    for (var i = 0; i < sheets.length; i++) {
      var sh = sheets[i], list;
      if (sh.ownerNode && sh.ownerNode.__tvbOwn) continue;
      unlockMedia(sh.media);                       // <link media="(hover: hover)">
      try { list = sh.cssRules; } catch (e) { list = null; }
      if (!list) { cross++; fetchCrossOrigin(sh); continue; }
      readable++;
      var d = sheetDone(sh);
      if (d && d.n === list.length) continue;
      try { patchRules(sh, list); } catch (e) { hovStat.err = 'patch: ' + e; }
      if (d) d.n = list.length; else hoverSheets.push({ sheet: sh, n: list.length });
    }
    hovStat.sheets = sheets.length;
    hovStat.readable = readable;
    hovStat.cross = cross;
  }

  function describe(el) {
    if (!el || el.nodeType !== 1) return '(none)';
    var d = el.tagName.toLowerCase();
    if (el.id) d += '#' + el.id;
    var c = typeof el.className === 'string' ? el.className.replace(/^\s+|\s+$/g, '') : '';
    if (c) d += '.' + c.split(/\s+/).slice(0, 3).join('.');
    return d.slice(0, 60);
  }

  var hoverChain = [];       // hovered element and its ancestors, deepest first

  function chainOf(el) {
    var c = [];
    for (var n = el; n && n.nodeType === 1; n = n.parentElement) c.push(n);
    return c;
  }

  function setHover(t, x, y) {
    var old = hoverChain[0] || null;
    if (t === old) return;
    var chain = t ? chainOf(t) : [];
    var i;
    if (old) {
      firePointer(old, 'pointerout', x, y, t);
      for (i = 0; i < hoverChain.length; i++) {
        if (chain.indexOf(hoverChain[i]) < 0) firePointer(hoverChain[i], 'pointerleave', x, y, t);
      }
      fireMouse(old, 'mouseout', x, y, t);
      for (i = 0; i < hoverChain.length; i++) {
        if (chain.indexOf(hoverChain[i]) < 0) {
          fireMouse(hoverChain[i], 'mouseleave', x, y, t);
          try { hoverChain[i].removeAttribute(HOV); } catch (e) { /* ignore */ }
        }
      }
    }
    if (t) {
      firePointer(t, 'pointerover', x, y, old);
      for (i = chain.length - 1; i >= 0; i--) {
        if (hoverChain.indexOf(chain[i]) < 0) firePointer(chain[i], 'pointerenter', x, y, old);
      }
      fireMouse(t, 'mouseover', x, y, old);
      for (i = chain.length - 1; i >= 0; i--) {
        if (hoverChain.indexOf(chain[i]) < 0) {
          fireMouse(chain[i], 'mouseenter', x, y, old);
          try { chain[i].setAttribute(HOV, ''); } catch (e) { /* ignore */ }
        }
      }
    }
    hoverChain = chain;
  }

  var hoverFrame = null;     // frame element that has the cursor

  // x < 0 means: the cursor left this document.
  function hoverAt(x, y) {
    var t = x < 0 ? null : document.elementFromPoint(x, y);
    if (hoverFrame && t !== hoverFrame) {
      post(hoverFrame.contentWindow, { type: 'hover', x: -1, y: -1 });
      hoverFrame = null;
    }
    // A fault in one step must not stop the others.
    try { patchHoverRules(); } catch (e) { hovStat.err = 'rules: ' + e; }
    try { setHover(t, x, y); } catch (e) { hovStat.err = 'events: ' + e; }
    hovStat.moves++;
    hovStat.last = describe(t);
    if (!t) return;
    if (isFrameEl(t)) {
      var p = localPoint(t, x, y);
      hoverFrame = t;
      post(t.contentWindow, { type: 'hover', x: p.x, y: p.y });
      return;
    }
    try {
      firePointer(t, 'pointermove', x, y);
      fireMouse(t, 'mousemove', x, y);
    } catch (e) { hovStat.err = 'move: ' + e; }
  }

  function setActive(t, on) {
    var c = chainOf(t);
    for (var i = 0; i < c.length; i++) {
      try { if (on) c[i].setAttribute(ACT, ''); else c[i].removeAttribute(ACT); } catch (e) { /* ignore */ }
    }
  }

  function focusTarget(el) {
    while (el && el.nodeType === 1) {
      if (el.isContentEditable || el.tabIndex >= 0 ||
          /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el.tagName) || (el.tagName === 'A' && el.href)) return el;
      el = el.parentElement;
    }
    return null;
  }

  function localPoint(f, x, y) {
    var r = f.getBoundingClientRect();
    return { x: x - r.left - f.clientLeft, y: y - r.top - f.clientTop };
  }

  function clickAt(x, y) {
    var t = document.elementFromPoint(x, y);
    if (!t) return;
    if (isFrameEl(t)) {
      var p = localPoint(t, x, y);
      try { t.focus(); } catch (e) { /* ignore */ }
      post(t.contentWindow, { type: 'click', x: p.x, y: p.y });
      return;
    }
    hoverAt(x, y);            // real clicks always come after a hover
    setActive(t, true);
    setTimeout(function () { setActive(t, false); }, 150);
    firePointer(t, 'pointerdown', x, y);
    fireMouse(t, 'mousedown', x, y);
    var f = focusTarget(t);
    if (f) { try { f.focus(); } catch (e) { /* ignore */ } }
    firePointer(t, 'pointerup', x, y);
    fireMouse(t, 'mouseup', x, y);
    // Links that open a new window: open them in this window instead.
    var a = closestTag(t, 'A'), oldTarget = null;
    if (a && a.target && !/^_(self|top|parent)$/i.test(a.target)) {
      oldTarget = a.target;
      a.target = IS_TOP ? '_self' : '_top';
    }
    fireMouse(t, 'click', x, y);
    if (oldTarget !== null) setTimeout(function () { a.target = oldTarget; }, 0);
  }

  function scrollAt(x, y, dx, dy) {
    var t = document.elementFromPoint(x, y);
    if (isFrameEl(t)) {
      var p = localPoint(t, x, y);
      post(t.contentWindow, { type: 'scroll', x: p.x, y: p.y, dx: dx, dy: dy });
      return;
    }
    var ay = dy * Math.round(window.innerHeight * 0.35), ax = dx * Math.round(window.innerWidth * 0.35);
    for (var n = t; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      var cs = window.getComputedStyle(n);
      if (dy && /(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 2) {
        var by = n.scrollTop; n.scrollTop += ay;
        if (n.scrollTop !== by) return;
      }
      if (dx && /(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 2) {
        var bx = n.scrollLeft; n.scrollLeft += ax;
        if (n.scrollLeft !== bx) return;
      }
    }
    window.scrollBy(ax, ay);
  }

  /* =====================================================================
   * Keys (all contexts)
   * ===================================================================== */

  function normKey(k) {
    if (k === K.ESC) return K.BACK;                 // desktop testing
    if (k >= 112 && k <= 115) return K.RED + (k - 112);   // F1-F4 = color keys on a PC
    return k;
  }
  function isArrow(k) { return k >= 37 && k <= 40; }
  function isColor(k) { return k >= 403 && k <= 406; }
  function isMedia(k) {
    return k === K.PLAYPAUSE || k === K.PLAY || k === K.PAUSE || k === K.STOP || k === K.FF || k === K.RW;
  }

  function wants(k) {
    if (isColor(k) || isMedia(k)) return true;
    if (st.mode !== 'none') return isArrow(k) || k === K.ENTER || k === K.BACK;
    return st.cursor && (isArrow(k) || k === K.ENTER || k === K.BACK);
  }

  var handled = {};

  function onKeyDown(e) {
    var k = normKey(e.keyCode);
    var ae = document.activeElement;
    if (st.mode === 'tv' && tv && tv.sp && ae === tv.sp.input) {
      if (k === K.ENTER || k === K.IME_DONE) { stop(e); ae.blur(); tvSpSubmit(); return; }
      if (k === K.BACK || k === K.IME_CANCEL || k === K.UP || k === K.DOWN) {
        stop(e); ae.blur();
        if (k === K.UP || k === K.DOWN) tvSpKey(k); else tvSpShow();
        return;
      }
      if (!isColor(k)) return;                                       // typing
    }
    if (st.mode === 'tv' && tv && tv.searchInput && ae === tv.searchInput) {
      if (k === K.ENTER || k === K.IME_DONE) { stop(e); tvSearchSend(); return; }
      if (k === K.BACK || k === K.IME_CANCEL || k === K.DOWN) { stop(e); tvSearchCancel(); if (k === K.DOWN) tvKey(K.DOWN); return; }
      if (!isColor(k)) return;                                       // typing
    }
    if (ae && ae.__tvbSynthetic) return;                             // our Enter for the site's search field
    if (st.mode === 'none' && isEditable(ae)) {
      if (k === K.IME_CANCEL || k === K.BACK) { ae.blur(); stop(e); return; }
      if ((k === K.UP || k === K.DOWN) && st.cursor) ae.blur();   // leave the field, move the cursor
      else if (!isColor(k)) return;                                 // typing, Left/Right, Enter: field
    }
    if (!wants(k)) return;
    stop(e);
    handled[e.keyCode] = true;
    if (IS_TOP) handleKey(k, !!e.repeat);
    else post(window.parent, { type: 'key', k: k, r: !!e.repeat });
  }

  function onKeyUpPress(e) {
    if (handled[e.keyCode]) {
      stop(e);
      if (e.type === 'keyup') handled[e.keyCode] = false;
    }
  }

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUpPress, true);
  window.addEventListener('keypress', onKeyUpPress, true);

  /* =====================================================================
   * Messages (all contexts)
   * ===================================================================== */

  window.addEventListener('message', function (e) {
    var m = e.data;
    if (!m || m.tvb !== TAG) return;
    switch (m.type) {
      case 'report':
        storeReport(e.source, m.data);
        break;
      case 'key':
        if (IS_TOP) handleKey(m.k, m.r); else post(window.parent, { type: 'key', k: m.k, r: m.r });
        break;
      case 'state':
        if (!IS_TOP) { st = m.st; broadcast({ type: 'state', st: m.st }); }
        break;
      case 'ping':
        broadcast({ type: 'ping' });
        setTimeout(pushUp, 30);
        break;
      case 'pauseall':
        pauseAll();
        break;
      case 'cmd':
        sendCmd(m.path, m.cmd);
        break;
      case 'click': clickAt(m.x, m.y); break;
      case 'hover': hoverAt(m.x, m.y); break;
      case 'scroll': scrollAt(m.x, m.y, m.dx, m.dy); break;
    }
  });

  if (!IS_TOP) {
    setInterval(pushUp, 1500);
    return;   // frames have no UI of their own
  }

  /* =====================================================================
   * Top page UI
   * ===================================================================== */

  var cursorEl = null, cx = 0, cy = 0, speed = 0, lastMoveT = 0, lastScrollT = 0, hoverTimer = null;
  var panel = null, items = [], sel = 0, listEl = null;
  var fsTarget = null;   // { path, vid } of the full-screen video
  var toastEl = null, toastTimer = null;
  var isPortal = false;

  function toast(text, ms) {
    if (!toastEl) toastEl = mk('div', S.toast);
    document.documentElement.appendChild(toastEl);   // last child: above the TV view
    toastEl.textContent = text;
    css(toastEl, { opacity: '1' });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { css(toastEl, { opacity: '0' }); }, ms || 3000);
  }

  // ☰ Menu on the page: the cursor clicks it to open the module menu (Red key).
  var menuBtn = null;

  function setMode(mode) {
    st.mode = mode;
    if (menuBtn) css(menuBtn, { display: mode === 'none' && st.cursor ? 'block' : 'none' });
    if (cursorEl) css(cursorEl, { display: mode === 'fs' || mode === 'tv' || !st.cursor ? 'none' : 'block', transform: 'none' });
    broadcast({ type: 'state', st: { mode: st.mode, cursor: st.cursor } });
  }

  /* ----- Cursor ----- */

  function placeCursor() {
    if (!cursorEl) return;
    css(cursorEl, { left: cx + 'px', top: cy + 'px' });
  }

  function moveCursor(dx, dy, rep) {
    var now = Date.now();
    speed = rep || now - lastMoveT < 250 ? Math.min(speed + 5, 60) : 14;
    lastMoveT = now;
    var w = window.innerWidth, h = window.innerHeight;
    var step = speed * w / 1920, m = Math.round(h * 0.02);
    var nx = cx + dx * step, ny = cy + dy * step;
    var sx = 0, sy = 0;
    if (ny < m) { ny = m; sy = -1; }
    if (ny > h - m) { ny = h - m; sy = 1; }
    if (nx < m) { nx = m; sx = -1; }
    if (nx > w - m) { nx = w - m; sx = 1; }
    cx = nx; cy = ny;
    placeCursor();
    if ((sx || sy) && now - lastScrollT > 300) { lastScrollT = now; scrollAt(cx, cy, sx, sy); }
    // After a scroll, another element is below the cursor. The hover runs 150 ms later.
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(function () { hoverAt(cx, cy); }, 150);
  }

  function clickCursor() {
    if (cursorEl) {
      css(cursorEl, { transform: 'scale(.6)' });
      setTimeout(function () { setMode(st.mode); }, 150);
    }
    clickAt(cx, cy);
  }

  function toggleCursor() {
    st.cursor = !st.cursor;
    try { localStorage.setItem('tvb.cursor', st.cursor ? '1' : '0'); } catch (e) { /* ignore */ }
    setMode(st.mode);
    toast(st.cursor ? 'Cursor on: arrows move the cursor, OK clicks'
                    : 'Cursor off: arrows go to the site. Red opens the menu.');
  }

  /* ----- Navigation ----- */

  // The portal adds the current page to its "Recent" list (?visit=).
  function goPortal() {
    var sep = PORTAL_URL.indexOf('?') < 0 ? '?' : '&';
    var url = PORTAL_URL;
    if (/^https?:/i.test(location.href)) {
      url += sep + 'visit=' + encodeURIComponent(location.href) +
        '&title=' + encodeURIComponent((document.title || location.hostname).slice(0, 120));
    }
    location.href = url;
  }

  function goBack() {
    var here = location.href;
    if (history.length > 1) {
      history.back();
      setTimeout(function () { if (location.href === here) goPortal(); }, 800);
    } else {
      goPortal();
    }
  }

  function saveBookmark() {
    var sep = PORTAL_URL.indexOf('?') < 0 ? '?' : '&';
    location.href = PORTAL_URL + sep + 'add=' + encodeURIComponent(location.href) +
      '&title=' + encodeURIComponent(document.title || location.hostname);
  }

  /* ----- Panels (menu and video list) ----- */

  function openPanel(mode, title, list, hint) {
    closePanel(true);
    panel = mk('div', S.panel);
    panel.appendChild(mk('div', S.panelTitle, title));
    listEl = mk('div', S.list);
    panel.appendChild(listEl);
    panel.appendChild(mk('div', S.hint, hint));
    document.documentElement.appendChild(panel);
    items = list;
    sel = 0;
    while (sel < items.length && items[sel].off) sel++;
    renderPanel();
    setMode(mode);
  }

  function renderPanel() {
    if (!panel) return;
    listEl.innerHTML = '';
    var selEl = null;
    // Long lists (links): render only the part near the selection, so the TV stays fast.
    var from = 0, to = items.length;
    if (items.length > 80) { from = Math.max(0, sel - 30); to = Math.min(items.length, from + 80); }
    for (var i = from; i < to; i++) {
      var it = mk('div', S.item, items[i].label);
      if (items[i].off) css(it, S.itemOff);
      if (i === sel) css(it, S.itemSel);
      listEl.appendChild(it);
      if (i === sel) selEl = it;
    }
    if (selEl) listEl.scrollTop = Math.max(0, selEl.offsetTop - listEl.offsetTop - listEl.clientHeight / 2);
  }

  function closePanel(silent) {
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    panel = null;
    if (!silent) setMode('none');
  }

  function panelKey(k) {
    var i;
    switch (k) {
      case K.UP:
        for (i = sel - 1; i >= 0; i--) if (!items[i].off) { sel = i; break; }
        renderPanel();
        break;
      case K.DOWN:
        for (i = sel + 1; i < items.length; i++) if (!items[i].off) { sel = i; break; }
        renderPanel();
        break;
      case K.RIGHT: case K.FF:   // 10 down
        for (i = Math.min(items.length - 1, sel + 10); i > sel; i--) if (!items[i].off) { sel = i; break; }
        renderPanel();
        break;
      case K.RW:                 // 10 up
        for (i = Math.max(0, sel - 10); i < sel; i++) if (!items[i].off) { sel = i; break; }
        renderPanel();
        break;
      case K.ENTER:
        if (items[sel] && !items[sel].off) items[sel].act();
        break;
      case K.BACK: case K.LEFT:
        closePanel();
        break;
      case K.RED:
        if (st.mode === 'menu') closePanel(); else openMenu();
        break;
      case K.GREEN:
        if (st.mode === 'videos') closePanel(); else openVideos();
        break;
      case K.BLUE:
        closePanel(true); setMode('none'); fsMain();
        break;
    }
  }

  function openMenu() {
    openPanel('menu', 'TV Browser', [
      { label: 'Home  (Yellow)', act: goPortal },
      { label: 'TV view of this page', act: function () { tvOpen(); } },
      { label: 'Links on this page', act: openLinks },
      { label: 'Find videos  (Green)', act: openVideos },
      { label: 'Video full screen  (Blue)', act: function () { closePanel(); fsMain(); } },
      { label: 'Save as bookmark', act: saveBookmark },
      { label: 'Go back', act: function () { closePanel(); goBack(); } },
      { label: 'Reload page', act: function () { location.reload(); } },
      { label: 'Cursor: ' + (st.cursor ? 'on' : 'off') + '  (switch)', act: function () { closePanel(); toggleCursor(); } },
      { label: 'Subtitles: ' + (subsOn() ? 'on' : 'off') + '  (switch)', act: function () { closePanel(); subsToggle(); } },
      { label: 'Hover check', act: openHoverCheck },
      { label: 'Close menu', act: function () { closePanel(); } }
    ], 'Version ' + VERSION + ' · Arrows: select · OK: run · Back: close');
  }

  // Shows what the hover emulation did on this page. Numbers to report a problem.
  function openHoverCheck() {
    try { patchHoverRules(); } catch (e) { hovStat.err = 'rules: ' + e; }
    var h = hovStat, ua = navigator.userAgent;
    var eng = (/Chrome\/(\d+)/.exec(ua) || [])[1];
    var line = function (t) { return { off: true, label: t }; };
    openPanel('menu', 'Hover check · version ' + VERSION, [
      line('Browser engine: ' + (eng ? 'Chrome ' + eng : ua.slice(0, 60))),
      line('Pointer events: ' + (typeof window.PointerEvent === 'function' ? 'yes' : 'no (mouse events only)')),
      line('Device reports a mouse: ' + (DEVICE_HOVER === null ? 'unknown' : DEVICE_HOVER ? 'yes' : 'no') +
        ' · hover-only blocks turned on: ' + h.unlocked),
      line('Style sheets: ' + h.sheets + ' · readable: ' + h.readable + ' · other server: ' + h.cross),
      line('Other-server sheets loaded: ' + h.crossOk + ' · blocked: ' + h.crossFail),
      line('Hover rules found: ' + h.rules + ' · copies added: ' + h.copies + ' · failed: ' + h.failed),
      line('Last failed rule: ' + (h.failSel || '(none)')),
      line('Cursor hovers sent: ' + h.moves),
      line('Element below cursor: ' + h.last),
      line('Marked elements now: ' + document.querySelectorAll('[' + HOV + ']').length),
      line('Last error: ' + (h.err || '(none)')),
      { label: 'Close', act: function () { closePanel(); } }
    ], 'Move the cursor onto a menu first, then open this check.');
  }

  /* ----- Link list -----
   * All links of the page, also the ones in closed menus (hover does not open
   * them on every site). OK opens the link in this window.
   */
  function absUrl(v) {
    var a = document.createElement('a');
    a.href = v;
    return a.href;
  }

  function linkText(el) {
    var t = (el.textContent || '').replace(/\s+/g, ' ').replace(/^ | $/g, '');
    var img = el.querySelector && el.querySelector('img[alt]');
    // A large clickable block (card): its image text is the better name.
    if (img && img.alt && (el.tagName !== 'A' || !t || t.length > 60)) t = img.alt;
    if (!t) t = el.getAttribute('aria-label') || el.getAttribute('title') || '';
    return t.length > 90 ? t.slice(0, 89) + '…' : t;
  }

  function collectLinks() {
    var els = document.querySelectorAll('a[href], area[href], [data-href]');
    var here = location.href.split('#')[0], seen = {}, out = [];
    for (var i = 0; i < els.length; i++) {
      var el = els[i], tag = el.tagName;
      var raw = (tag === 'A' || tag === 'AREA') && el.getAttribute('href') !== null
        ? el.href : absUrl(el.getAttribute('data-href') || '');
      if (!raw || !/^https?:/i.test(raw)) continue;              // javascript:, mailto:, ...
      if (raw.split('#')[0] === here && raw.indexOf('#') >= 0) continue;   // jump on this page
      var text = linkText(el);
      if (seen.hasOwnProperty(raw)) {
        if (!out[seen[raw]].text && text) out[seen[raw]].text = text;
        continue;
      }
      seen[raw] = out.length;
      out.push({ url: raw, text: text });
    }
    return out;
  }

  function openLinks() {
    var links = collectLinks(), list = [];
    for (var i = 0; i < links.length; i++) {
      (function (l) {
        list.push({
          label: (l.text ? l.text + '  ·  ' : '') + shortUrl(l.url),
          act: function () { closePanel(); location.href = l.url; }
        });
      })(links[i]);
    }
    if (!list.length) list.push({ off: true, label: 'No links found on this page.' });
    openPanel('links', 'Links on this page (' + links.length + ')', list,
      'Up/Down: select · Right/FF: 10 down · RW: 10 up · OK: open · Back: close');
  }

  /* ----- TV view -----
   * A streaming-style home screen made from the page under it: the script
   * finds the cards (links with a picture), groups them into rows by their
   * list on the page, and shows them large. OK opens the site's own link.
   * No site rules: it works on each page that shows a list of cards.
   */
  var tv = null;
  var TV_AUTO = 'tvb.tvview';        // sessionStorage: open the view again on the next page

  var TVS = {
    box: {
      position: 'fixed', top: '0', left: '0', width: '100vw', height: '100vh', 'z-index': Z,
      background: '#0b0d12', color: '#fff', 'font-family': FONT, 'font-size': '1.3vw',
      'line-height': '1.3', overflow: 'hidden'
    },
    hero: { position: 'absolute', top: '0', left: '0', right: '0', height: '46vh', overflow: 'hidden' },
    heroBg: {
      position: 'absolute', top: '-3vw', left: '-3vw', right: '-3vw', bottom: '-3vw',
      'background-size': 'cover', 'background-position': 'center 25%', 'background-repeat': 'no-repeat', filter: 'blur(.8vw) brightness(.45)',
      transition: 'background-image .3s'
    },
    heroShade: {
      position: 'absolute', top: '0', left: '0', right: '0', bottom: '0',
      background: 'linear-gradient(90deg, rgba(11,13,18,.95) 0%, rgba(11,13,18,.55) 45%, rgba(11,13,18,0) 75%), linear-gradient(0deg, #0b0d12 0%, rgba(11,13,18,0) 45%)'
    },
    heroArt: {
      position: 'absolute', left: '5vw', top: '10vh', 'border-radius': '.6vw', 'background-size': 'cover',
      'background-position': 'center', 'background-repeat': 'no-repeat', 'box-shadow': '0 1vw 3vw rgba(0,0,0,.7)', 'background-color': '#1b2130'
    },
    heroText: { position: 'absolute', top: '12vh', right: '8vw' },
    heroKicker: { color: '#4da3ff', 'font-size': '1.1vw', 'font-weight': 'bold', 'letter-spacing': '.15vw', 'text-transform': 'uppercase' },
    heroTitle: { 'font-size': '3.2vw', 'font-weight': 'bold', 'line-height': '1.1', margin: '.8vw 0 1vw', 'max-height': '7.2vw', overflow: 'hidden' },
    heroSub: { color: '#b8bfcc', 'font-size': '1.2vw', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' },
    heroKeys: { 'margin-top': '1.6vw' },
    pill: {
      display: 'inline-block', padding: '.7vw 1.6vw', 'border-radius': '.4vw', 'margin-right': '.8vw',
      background: 'rgba(255,255,255,.16)', color: '#fff', 'font-size': '1.2vw', 'font-weight': 'bold'
    },
    pillMain: { background: '#fff', color: '#0b0d12' },
    // Menu bar: the site name, the site's menu items, and search at the right.
    navWrap: { position: 'absolute', top: '2.4vh', left: '5vw', right: '33vw', overflow: 'hidden' },
    navTrack: { 'white-space': 'nowrap', transition: 'transform .25s' },
    brand: { display: 'inline-block', 'vertical-align': 'middle', 'margin-right': '1.6vw', 'font-size': '1.2vw', color: '#8a93a6' },
    navItem: {
      display: 'inline-block', 'vertical-align': 'middle', padding: '.6vw 1.2vw', 'margin-right': '.4vw',
      border: '.15vw solid transparent', 'border-radius': '2vw', background: 'transparent', color: '#cfd5e2', 'font-size': '1.2vw', 'font-weight': 'normal'
    },
    navCur: { color: '#fff', 'font-weight': 'bold' },
    navOn: { background: '#fff', color: '#0b0d12' },
    dd: {
      position: 'absolute', top: '9vh', 'min-width': '16vw', 'max-height': '62vh', overflow: 'hidden', padding: '.6vw 0',
      background: '#1b2130', 'border-radius': '.6vw', 'box-shadow': '0 1vw 3vw rgba(0,0,0,.8)'
    },
    ddIn: { transition: 'transform .2s' },
    ddItem: { padding: '.7vw 1.6vw', 'font-size': '1.2vw', 'white-space': 'nowrap', background: 'transparent', color: '#cfd5e2', 'font-weight': 'normal' },
    badge: {
      position: 'absolute', top: '.5vw', left: '.5vw', padding: '.15vw .5vw', 'border-radius': '.3vw',
      background: 'rgba(0,0,0,.72)', 'font-size': '.85vw', 'font-weight': 'bold', 'white-space': 'pre'
    },
    star: { display: 'inline', color: '#ffd34d' },
    clamp: { display: '-webkit-box', '-webkit-box-orient': 'vertical', '-webkit-line-clamp': '2', overflow: 'hidden' },
    pageCard: {
      display: 'inline-block', 'vertical-align': 'top', position: 'relative', 'margin-right': '1vw', padding: '1.2vw 2.2vw',
      'border-radius': '.5vw', background: '#1b2130', 'font-size': '1.5vw', 'font-weight': 'bold', transition: 'transform .15s, box-shadow .15s'
    },
    pageCur: { background: '#4da3ff', color: '#0b0d12' },
    menuBtn: {
      position: 'fixed', right: '1.2vw', bottom: '1.2vw', 'z-index': Z, padding: '.5vw 1vw', 'border-radius': '2vw',
      background: 'rgba(11,13,18,.82)', color: '#fff', 'font-family': FONT, 'font-size': '1vw', 'font-weight': 'bold',
      border: '.12vw solid rgba(255,255,255,.5)', cursor: 'pointer'
    },
    heroDesc: {
      'margin-top': '.6vw', 'max-width': '55vw', color: '#cfd5e2', 'font-size': '1.15vw', 'line-height': '1.45',
      display: '-webkit-box', '-webkit-box-orient': 'vertical', '-webkit-line-clamp': '3', overflow: 'hidden'
    },
    heart: {
      position: 'absolute', top: '2.4vw', right: '.5vw', padding: '.1vw .45vw', 'border-radius': '.3vw',
      background: 'rgba(0,0,0,.72)', color: '#ff5a7a', 'font-size': '1vw', display: 'none'
    },
    progBack: { position: 'absolute', left: '0', right: '0', bottom: '0', height: '.4vw', background: 'rgba(255,255,255,.25)' },
    prog: { position: 'absolute', left: '0', bottom: '0', height: '.4vw', background: '#e50914' },
    modal: { position: 'absolute', top: '0', left: '0', right: '0', bottom: '0', background: 'rgba(0,0,0,.92)' },
    modalFrame: { position: 'absolute', top: '7vh', left: '10vw', width: '80vw', height: '45vw', border: '0', background: '#000' },
    modalHint: { position: 'absolute', bottom: '3vh', left: '0', right: '0', 'text-align': 'center', color: '#8a93a6', 'font-size': '1.1vw' },
    sp: {
      position: 'absolute', top: '9vh', right: '5vw', width: '36vw', padding: '.8vw 0', background: '#1b2130',
      'border-radius': '.6vw', 'box-shadow': '0 1vw 3vw rgba(0,0,0,.8)'
    },
    spRow: { padding: '.8vw 1.6vw', 'font-size': '1.2vw', color: '#cfd5e2', background: 'transparent', 'white-space': 'nowrap', 'font-weight': 'normal' },
    spGo: { 'text-align': 'center', 'font-weight': 'bold' },
    spLabel: { display: 'inline-block', width: '10vw', opacity: '.7' },
    spVal: { display: 'inline-block' },
    spInput: {
      display: 'inline-block', width: '21vw', background: 'rgba(255,255,255,.12)', border: '0', outline: 'none', color: 'inherit',
      'font-size': '1.2vw', 'font-family': FONT, padding: '.3vw .6vw', 'border-radius': '.3vw'
    },
    wait: { position: 'absolute', top: '56vh', left: '0', right: '0', 'text-align': 'center', color: '#8a93a6', 'font-size': '1.6vw' },
    waitOver: { position: 'absolute', top: '0', left: '0', right: '0', bottom: '0', 'padding-top': '56vh', 'text-align': 'center',
      background: 'rgba(11,13,18,.7)', color: '#cfd5e2', 'font-size': '1.6vw' },
    search: {
      position: 'absolute', top: '2.4vh', right: '5vw', width: '26vw', padding: '.6vw 1.2vw',
      'border-radius': '2vw', background: 'rgba(255,255,255,.12)', color: '#cfd5e2', 'font-size': '1.2vw',
      border: '.15vw solid transparent'
    },
    searchOn: { border: '.15vw solid #fff', background: 'rgba(255,255,255,.22)', color: '#fff' },
    input: {
      display: 'inline-block', width: '88%', background: 'transparent', border: '0', outline: 'none',
      color: '#fff', 'font-size': '1.2vw', 'font-family': FONT
    },
    rows: { position: 'absolute', top: '44vh', left: '0', right: '0', bottom: '0', overflow: 'hidden' },
    rowsIn: { transition: 'transform .25s' },
    row: { height: '27vh', 'padding-left': '5vw' },
    rowTitle: { 'font-size': '1.5vw', 'font-weight': 'bold', margin: '0 0 1vh', color: '#e8eaf0', 'white-space': 'nowrap' },
    rowCount: { display: 'inline', color: '#8a93a6', 'font-weight': 'normal', 'font-size': '1.1vw', 'margin-left': '.8vw' },
    track: { 'white-space': 'nowrap', transition: 'transform .25s', height: '22vh' },
    card: {
      display: 'inline-block', 'vertical-align': 'top', position: 'relative', height: '20vh',
      'margin-right': '1vw', 'border-radius': '.5vw', overflow: 'hidden', 'background-color': '#1b2130',
      'background-size': 'cover', 'background-position': 'center', 'background-repeat': 'no-repeat', transition: 'transform .15s, box-shadow .15s'
    },
    cardOn: { transform: 'scale(1.08)', 'box-shadow': '0 0 0 .25vw #fff, 0 .8vw 2vw rgba(0,0,0,.8)', 'z-index': '2' },
    cardLabel: {
      position: 'absolute', left: '0', right: '0', bottom: '0', padding: '2vw .7vw .6vw',
      background: 'linear-gradient(transparent, rgba(0,0,0,.85))', 'font-size': '1vw', 'white-space': 'normal',
      'max-height': '5vw', overflow: 'hidden'
    },
    keys: { position: 'absolute', bottom: '2vh', right: '5vw', color: '#8a93a6', 'font-size': '1vw' }
  };

  function goodUrl(u) {
    if (!u) return '';
    u = String(u).replace(/^\s+|\s+$/g, '');
    if (/^data:/i.test(u)) return u.length > 300 ? u : '';   // skip 1x1 placeholders
    if (/^(https?:)?\/\//i.test(u) || /^[\/.\w]/.test(u)) return absUrl(u);
    return '';
  }

  function firstOfSrcset(v) { return v ? v.split(',')[0].replace(/^\s+/, '').split(' ')[0] : ''; }

  function bgUrl(el) {
    var b = '';
    try { b = getComputedStyle(el).backgroundImage || ''; } catch (e) { return ''; }
    var m = /url\((?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^)]*))\)/.exec(b);
    return m ? goodUrl(m[1] || m[2] || m[3]) : '';
  }

  // The picture of a card: <img> (also lazy ones), <picture>/<source>, or a CSS background.
  function imageOf(root) {
    var im = root.tagName === 'IMG' ? root : root.querySelector('img');
    if (im) {
      var c = [im.getAttribute('data-src'), im.getAttribute('data-lazy-src'), im.getAttribute('data-original'),
        im.getAttribute('data-lazy'), firstOfSrcset(im.getAttribute('data-srcset')), im.currentSrc, im.getAttribute('src')];
      for (var i = 0; i < c.length; i++) { var u = goodUrl(c[i]); if (u) return { url: u, el: im }; }
    }
    var src = root.querySelector('source[srcset]');
    if (src) { var s = goodUrl(firstOfSrcset(src.getAttribute('srcset'))); if (s) return { url: s, el: src }; }
    var els = [root].concat(Array.prototype.slice.call(root.querySelectorAll('*'), 0, 12));
    for (var j = 0; j < els.length; j++) { var bu = bgUrl(els[j]); if (bu) return { url: bu, el: els[j] }; }
    return null;
  }

  function cleanText(t) {
    t = (t || '').replace(/\s+/g, ' ').replace(/^ | $/g, '');
    return t.length > 80 ? t.slice(0, 79) + '…' : t;
  }

  function cardTitle(a, box, img) {
    var t = '';
    var h = box.querySelector('h1,h2,h3,h4,h5,h6,[class*="title"],[class*="name"]');
    if (h) t = cleanText(h.textContent);
    if (!t) t = cleanText(a.getAttribute('aria-label') || a.getAttribute('title'));
    if (!t) t = cleanText(a.textContent);
    if (!t && img && img.el.getAttribute) t = cleanText(img.el.getAttribute('alt') || img.el.getAttribute('title'));
    if (!t && box !== a) t = cleanText(box.textContent);
    return t;
  }

  // One card per link address. The "box" is the card element: the link, or its parent
  // when the picture or the title is next to the link (image and title in one card).
  function findCards() {
    var as = document.querySelectorAll('a[href]');
    var here = location.href.split('#')[0], byHref = {}, out = [];
    for (var i = 0; i < as.length; i++) {
      var a = as[i], href = a.href;
      if (!/^https?:/i.test(href) || href.split('#')[0] === here) continue;
      if (panel && panel.contains(a)) continue;
      var r = a.getBoundingClientRect();
      if (!r.width && !r.height && !a.getClientRects().length) continue;     // display: none
      var box = a, img = imageOf(a);
      for (var up = 0; !img && up < 2 && box.parentNode && box.parentNode.nodeType === 1; up++) {
        var p = box.parentNode;
        if (p.querySelectorAll('a[href]').length > 3) break;                 // a list, not a card
        box = p;
        img = imageOf(p);
      }
      if (!img) continue;
      var key = href.split('#')[0];
      if (byHref.hasOwnProperty(key)) {
        var old = out[byHref[key]];
        if (!old.title) old.title = cardTitle(a, box, img);
        continue;
      }
      var title = cardTitle(a, box, img);
      // Title next to the link: look in the card around it (one link only).
      for (var up2 = 0, q = box; !title && up2 < 2 && q.parentNode && q.parentNode.nodeType === 1; up2++) {
        q = q.parentNode;
        if (q.querySelectorAll('a[href]').length > 1) break;
        title = cardTitle(a, q, img);
      }
      var iw = img.el.naturalWidth || img.el.offsetWidth || 0, ih = img.el.naturalHeight || img.el.offsetHeight || 0;
      byHref[key] = out.length;
      out.push({ a: a, box: box, href: href, img: img.url, title: title,
        wide: iw && ih ? iw > ih * 1.15 : null, area: (r.width || 0) * (r.height || 0) });
    }
    return out;
  }

  function headingBefore(el) {
    var re = /^H[1-6]$/;
    for (var lv = 0; el && lv < 4; lv++, el = el.parentNode) {
      if (!el || el.nodeType !== 1) break;
      var lab = el.getAttribute('aria-label');
      if (lab && lv > 0) return cleanText(lab);
      for (var s = el.previousElementSibling, n = 0; s && n < 3; s = s.previousElementSibling, n++) {
        var h = re.test(s.tagName) ? s : s.querySelector('h1,h2,h3,h4,h5,h6');
        if (h && cleanText(h.textContent)) return cleanText(h.textContent);
        if (/title|heading|header/i.test(s.className || '') && cleanText(s.textContent).length < 60 && cleanText(s.textContent)) return cleanText(s.textContent);
      }
    }
    return '';
  }

  // Rows: the cards that share the nearest list element (ul, grid, carousel) form one row.
  function buildRows(cards) {
    var gen = ++buildRows.gen, i, el, lv;
    for (i = 0; i < cards.length; i++) {
      for (el = cards[i].box.parentNode, lv = 0; el && el.nodeType === 1 && lv < 10; el = el.parentNode, lv++) {
        if (el.__tvbGen !== gen) { el.__tvbGen = gen; el.__tvbCnt = 0; }
        el.__tvbCnt++;
      }
    }
    var rows = [], byEl = [], rest = [];
    for (i = 0; i < cards.length; i++) {
      var box = null;
      for (el = cards[i].box.parentNode, lv = 0; el && el.nodeType === 1 && lv < 10; el = el.parentNode, lv++) {
        if (el.__tvbCnt >= 3) { box = el; break; }
      }
      if (!box || box === document.body || box === document.documentElement) { rest.push(cards[i]); continue; }
      var k = byEl.indexOf(box);
      if (k < 0) { byEl.push(box); rows.push({ title: headingBefore(box), items: [] }); k = rows.length - 1; }
      rows[k].items.push(cards[i]);
    }
    if (rest.length) rows.push({ title: '', items: rest });
    for (i = 0; i < rows.length; i++) {
      if (!rows[i].title) rows[i].title = i === rows.length - 1 && rest.length ? 'More on this page' : 'On this page';
      var w = 0, t = 0;
      for (var j = 0; j < rows[i].items.length; j++) if (rows[i].items[j].wide !== null) { t++; if (rows[i].items[j].wide) w++; }
      rows[i].wide = t ? w * 2 > t : false;
    }
    return rows;
  }
  buildRows.gen = 0;

  function findSearch() {
    var ins = document.querySelectorAll('input');
    for (var i = 0; i < ins.length; i++) {
      var x = ins[i], ty = (x.type || '').toLowerCase();
      if (ty !== 'search' && ty !== 'text') continue;
      var hint = ((x.name || '') + ' ' + (x.id || '') + ' ' + (x.placeholder || '') + ' ' +
        (x.getAttribute('aria-label') || '') + ' ' + (x.className || '')).toLowerCase();
      if (ty === 'search' || /search|suche|query|\bq\b|^q |^s /.test(hint)) return x;
    }
    return null;
  }

  /* ----- Site layout -----
   * Some sites share one markup. The TV view reads it directly:
   *   menu:   ul.navbar-nav > li > a.nav-link, submenus in div.dropdown-menu (a.nav-link)
   *   media:  div.contentList (home pages: contentListR recommended, contentListE newest episodes,
   *           contentListT newest TV shows, contentListM newest movies)
   *           > div.cflip[data-href] with .cardthumb img (portrait poster),
   *           .card-badge.top span (year), .card-badge.bottom (rating), .card-footer (title)
   *   pages:  ul.pagination > li.page-item[data-p]; the page is <list URL>?page=N
   *   search: <site>/search/<term>
   */
  var KIT_KEY = 'tvb.kit.';          // localStorage: this site has the layout (for its search URL)

  function txt(el) { return el ? cleanText(el.textContent) : ''; }

  function store(key, def) {
    try { return JSON.parse(localStorage.getItem(key)) || def; } catch (e) { return def; }
  }
  function storeSet(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* full or blocked */ } }
  function ext(a, b) { var o = {}, k; for (k in a) o[k] = a[k]; for (k in b) o[k] = b[k]; return o; }

  // A page address without query and hash; a media address also without /season/N/episode/M.
  function pageKey(u) { return String(u || location.href).split('#')[0].split('?')[0].replace(/\/+$/, ''); }
  function mediaKey(u) { return pageKey(u).replace(/\/season\/.*$/, ''); }

  /* Favorites (movies and shows, not episodes): localStorage tvb.fav.<host>, newest first. */
  var FAV = 'tvb.fav.';
  function favList() { return store(FAV + location.host, []); }

  function favToggle(it) {
    var l = favList(), at = -1;
    for (var i = 0; i < l.length; i++) if (l[i].href === it.key) at = i;
    if (at >= 0) l.splice(at, 1);
    else l.unshift({ href: it.key, title: it.favTitle || it.title || '', img: it.favImg || it.img || '', year: it.year || '', rating: it.rating || '' });
    storeSet(FAV + location.host, l);
    toast(at >= 0 ? 'Removed from favorites' : 'Added to favorites', 2000);
    if (tv) { tvMarks(); tvShow(); }
  }

  /* Watch progress per page (movie or episode): localStorage tvb.prog.<host>, { key: { t, d, at } }. */
  var PROG = 'tvb.prog.';
  function progAll() { return store(PROG + location.host, {}); }

  // The progress of a page; for a show, of its episode watched last.
  function progFor(key, all) {
    var p = all[key], k = key;
    if (!p) {
      for (var x in all) {
        if (all.hasOwnProperty(x) && x.indexOf(key + '/season/') === 0 && (!p || all[x].at > p.at)) { p = all[x]; k = x; }
      }
    }
    return p ? { t: p.t, d: p.d, k: k } : null;
  }

  // Watched to the end (the last 5 %, at most the last minute, are credits).
  function progDone(p) { return p.t >= p.d - Math.min(60, p.d * 0.05); }
  function progResume(p) { return !!p && p.t > 5 && !progDone(p); }

  function progText(p) {
    var m = /\/season\/([^\/]+)\/episode\/([^\/]+)$/.exec(p.k), ep = m ? 'S' + m[1] + ' E' + m[2] + ':  ' : '';
    return ep + (progDone(p) ? '✓ Watched' : fmt(p.t) + ' of ' + fmt(p.d));
  }

  function progSave(v) {
    var d = v.duration, t = v.ended ? d : v.currentTime;
    if (!isFinite(d) || d <= 0 || t < 5) return;
    var all = progAll(), keys = [];
    all[pageKey()] = { t: Math.round(t), d: Math.round(d), at: new Date().getTime() };
    for (var k in all) if (all.hasOwnProperty(k)) keys.push(k);
    if (keys.length > 300) {                            // keep the 300 newest
      keys.sort(function (a, b) { return all[a].at - all[b].at; });
      for (var i = 0; i < keys.length - 300; i++) delete all[keys[i]];
    }
    storeSet(PROG + location.host, all);
  }

  // Records the progress of the site's player while it plays (every 5 s, on pause and at the end).
  function progWatch() {
    var v = kitPlayer();
    if (!v || v.__tvbProg) return;
    v.__tvbProg = true;
    // The site starts its player by itself: no playing behind the TV view, only after Play.
    v.addEventListener('playing', function () {
      if (st.mode !== 'fs' && (tv || tvCover)) { try { v.pause(); } catch (e) { /* ignore */ } }
      applySubs(v);
    });
    v.addEventListener('loadedmetadata', function () { applySubs(v); });
    var last = 0;
    v.addEventListener('timeupdate', function () {
      var n = new Date().getTime();
      if (n - last > 5000) { last = n; progSave(v); }
    });
    v.addEventListener('pause', function () { progSave(v); });
    v.addEventListener('ended', function () { progSave(v); });
  }

  function subsToggle() {
    try { localStorage.setItem(SUBS + location.host, subsOn() ? '0' : '1'); } catch (e) { /* ignore */ }
    var vs = document.getElementsByTagName('video');
    for (var i = 0; i < vs.length; i++) applySubs(vs[i]);
    toast(subsOn() ? 'Subtitles on' : 'Subtitles off', 2000);
  }

  function subsLabel() { return 'CC  Subtitles: ' + (subsOn() ? 'on' : 'off'); }

  // The YouTube trailer link: span.js-trailer-open[ytlink], also with data-ytlink or a YouTube address.
  function kitTrailer() {
    var els = document.querySelectorAll('.js-trailer-open, [ytlink], [data-ytlink]');
    for (var i = 0; i < els.length; i++) {
      var e = els[i], inner = e.querySelector('[ytlink], [data-ytlink]') || e;
      var v = inner.getAttribute('ytlink') || inner.getAttribute('data-ytlink') || e.getAttribute('data-yt') ||
        e.getAttribute('data-id') || e.getAttribute('href') || '';
      var id = /youtu/.test(v) || /^[\w-]{6,}$/.test(v.replace(/^\s+|\s+$/g, '')) ? ytId(v) : '';
      if (id) return id;
    }
    return '';
  }

  function ytId(v) {
    var m = /(?:[?&]v=|youtu\.be\/|embed\/)([\w-]{6,})/.exec(v || '');
    return m ? m[1] : String(v || '').replace(/[^\w-]/g, '');
  }

  function longText(el) {
    var t = (el.textContent || '').replace(/\s+/g, ' ').replace(/^ | $/g, '');
    return t.length > 600 ? t.slice(0, 599) + '…' : t;
  }

  function navHref(a) {
    var h = a && a.getAttribute('href');
    if (!h || h.charAt(0) === '#' || /^javascript:/i.test(h)) return '';
    return a.href;
  }

  function isCurrent(a) {
    var h = navHref(a);
    return !!a && (/(^|\s)active(\s|$)/.test(a.className || '') || (!!h && h.split('#')[0] === location.href.split('#')[0]));
  }

  function inDropdown(el, stopAt) {
    for (; el && el !== stopAt; el = el.parentNode) if (/(^|\s)dropdown-menu(\s|$)/.test(el.className || '')) return true;
    return false;
  }

  // The site menu: [{ label, href, on, sub: [{ label, href, on }] }]
  function kitNav() {
    var uls = document.querySelectorAll('ul.navbar-nav'), out = [], seen = {};
    for (var u = 0; u < uls.length; u++) {
      for (var li = uls[u].firstElementChild; li; li = li.nextElementSibling) {
        if (li.tagName !== 'LI') continue;
        var links = li.querySelectorAll('a.nav-link, .dropdown-menu a.dropdown-item'), main = null, sub = [], subSeen = {};
        for (var j = 0; j < links.length; j++) {
          var a = links[j];
          if (!inDropdown(a, li)) { if (!main) main = a; continue; }
          var h = navHref(a), l = txt(a);
          if (!h || !l || subSeen[h]) continue;
          subSeen[h] = true;
          sub.push({ label: l, href: h, on: isCurrent(a) });
        }
        var label = txt(main) || (sub.length ? txt(li.firstElementChild) : '');
        var href = navHref(main);
        if (!label || (!href && !sub.length)) continue;
        if (href && sub.length && !subSeen[href]) sub.unshift({ label: label, href: href, on: isCurrent(main) });
        var key = label + ' ' + href;
        if (seen[key]) continue;           // the same menu twice (desktop and mobile)
        seen[key] = true;
        var on = isCurrent(main);
        for (var s = 0; s < sub.length; s++) if (sub[s].on) on = true;
        out.push({ label: label, href: href, on: on, sub: sub });
      }
    }
    return out;
  }

  var KIT_LISTS = { contentList: 'Results', contentListR: 'Recommended', contentListE: 'Newest episodes',
    contentListT: 'Newest TV shows', contentListM: 'Newest movies' };
  var KIT_LIST_SEL = Object.keys(KIT_LISTS).map(function (c) { return 'div.' + c; }).join(', ');
  var KIT_CARD_SEL = Object.keys(KIT_LISTS).map(function (c) { return 'div.' + c + ' div.cflip[data-href]'; }).join(', ');

  // The site's "My Lists" menu item, also with an icon, a count or a submenu ("My Lists (3) ▾").
  function isMyLists(n) {
    return /^mylists?/.test(n.label.toLowerCase().replace(/[^a-z]/g, '')) ||
      /\/my[-_]?lists?(\/|\?|#|$)/i.test(n.href || '');
  }

  function kitList() { return document.querySelector(KIT_CARD_SEL); }

  // The default title of a media list: by its class.
  function listName(el) {
    var cs = (el.className || '').split(/\s+/);
    for (var i = 0; i < cs.length; i++) if (KIT_LISTS.hasOwnProperty(cs[i])) return KIT_LISTS[cs[i]];
    return 'Results';
  }

  // Media page with a video (JW Player): its video element.
  function kitPlayer() { return document.querySelector('video.jw-video'); }

  function kitEpisodes() { return document.querySelectorAll('tr.eplist[data-pes][data-pep]'); }

  // A page of the site layout: a media list, a season list, or (on a known site) a video.
  function kitPage() { return !!(kitList() || kitEpisodes().length || (kitPlayer() && isKitSite())); }

  function kitTitle() {
    var h = document.querySelector('h1'), m = document.querySelector('meta[property="og:title"]');
    return txt(h) || (m && cleanText(m.getAttribute('content'))) || cleanText(document.title);
  }

  function imgSrc(img) {
    return img ? goodUrl(img.getAttribute('data-src')) || goodUrl(img.getAttribute('src')) : '';
  }

  /* Seasons: div.section-watch-season with img.watch-season-thumb (cover) and the text
   * "Season: N"; episodes are tr.eplist[data-pes][data-pep] (season, episode) with
   * th[scope=row] (number), .epTitle (title) and img.watch-episode-thumb (picture).
   * An episode is <media URL>/season/<data-pes>/episode/<data-pep>. */
  function kitSeasons(show) {
    var trs = kitEpisodes(), secs = document.querySelectorAll('.section-watch-season');
    var base = location.protocol + '//' + location.host + location.pathname.replace(/\/season\/.*$/, '').replace(/\/+$/, '');
    var covers = {}, bySeason = {}, rows = [], seen = {};
    for (var i = 0; i < secs.length; i++) {
      var tr = secs[i].querySelector('tr.eplist[data-pes]'), m = /Season:?\s*(\d+)/i.exec(secs[i].textContent || '');
      var n = tr ? tr.getAttribute('data-pes') : m ? m[1] : '';
      if (n && !covers[n]) covers[n] = imgSrc(secs[i].querySelector('img.watch-season-thumb'));
    }
    for (var j = 0; j < trs.length; j++) {
      var s = trs[j].getAttribute('data-pes'), e = trs[j].getAttribute('data-pep');
      if (!s || !e || seen[s + '/' + e]) continue;
      seen[s + '/' + e] = true;
      var num = txt(trs[j].querySelector('th[scope="row"]')) || e;
      var t = txt(trs[j].querySelector('.epTitle')) || 'Episode ' + num;
      if (!bySeason[s]) { bySeason[s] = { title: 'Season ' + s, items: [], wide: true }; rows.push(bySeason[s]); }
      bySeason[s].items.push({ href: base + '/season/' + encodeURIComponent(s) + '/episode/' + encodeURIComponent(e),
        img: imgSrc(trs[j].querySelector('img.watch-episode-thumb')).replace(/\/t\/p\/w(\d+)\//, function (m, w) {
          return Number(w) < 300 ? '/t/p/w300/' : m;
        }), bg: covers[s] || '', title: t,
        label: num + '.  ' + t, sub: show, wide: true, n: num, es: Number(s), ee: Number(e) });
    }
    for (var r = 0; r < rows.length; r++) rows[r].count = rows[r].items.length + ' episodes';
    return rows;
  }

  // Play: the site's own player, full screen.
  // Opens an episode from the show page and plays it there.
  function tvPlayEpisode(it) {
    try { sessionStorage.setItem(AUTOPLAY, pageKey(it.href)); } catch (e) { /* ignore */ }
    tvGo(it.href);
  }
  var AUTOPLAY = 'tvb.autoplay';

  // Play: waits up to 10 s for the player's video (JW Player makes it after the page loads),
  // and starts the player when it waits for a click.
  function kitStart(n) {
    n = n || 0;
    if (kitPlayer() || n > 33) { kitPlay(); return; }
    if (n === 0) {
      toast('Starting the player…', 3000);
      var b = document.querySelector('.jw-display-icon-display, .jw-icon-display, .jw-display-icon-container, .jwplayer');
      if (b) try { b.click(); } catch (e) { /* ignore */ }
    }
    setTimeout(function () { kitStart(n + 1); }, 300);
  }

  function kitPlay() {
    var v = kitPlayer();
    tvClose(true);
    if (!v) {
      setMode('none');
      if (mainVideo()) fsMain(); else toast('No video found on this page. Try Find videos in ☰ Menu.', 4000);
      return;
    }
    var pr = progAll()[pageKey()];
    if (progResume(pr)) {                   // resume where it stopped
      if (v.readyState >= 1) v.currentTime = pr.t;
      else v.addEventListener('loadedmetadata', function once() { v.removeEventListener('loadedmetadata', once); v.currentTime = pr.t; });
    }
    fsOn([], vidId(v));
    try { var p = v.play(); if (p && p.catch) p.catch(function () { /* the site starts it later */ }); } catch (e) { /* ignore */ }
  }

  function isKitSite() {
    try { return localStorage.getItem(KIT_KEY + location.host) === '1'; } catch (e) { return false; }
  }

  function pageUrl(p) {
    var u = location.href.split('#')[0], q = u.indexOf('?'), keep = [];
    var parts = q < 0 ? [] : u.slice(q + 1).split('&');
    for (var i = 0; i < parts.length; i++) if (parts[i] && !/^page=/.test(parts[i])) keep.push(parts[i]);
    keep.push('page=' + encodeURIComponent(p));
    return (q < 0 ? u : u.slice(0, q)) + '?' + keep.join('&');
  }

  function kitPages() {
    var lis = document.querySelectorAll('ul.pagination li.page-item'), out = [], seen = {};
    for (var i = 0; i < lis.length; i++) {
      var li = lis[i], pe = li.hasAttribute('data-p') ? li : li.querySelector('[data-p]');
      var p = pe && pe.getAttribute('data-p');
      if (!p || /(^|\s)disabled(\s|$)/.test(li.className)) continue;
      var label = txt(li) || p;
      if (seen[label + ' ' + p]) continue;  // the same page numbers above and below the list
      seen[label + ' ' + p] = true;
      out.push({ label: label, title: label === p ? 'Page ' + p : label + '  (page ' + p + ')', href: pageUrl(p),
        img: '', page: true, on: /(^|\s)active(\s|$)/.test(li.className) });
    }
    return out;
  }

  // Rows from the media lists. One list (results) is a grid; several lists (a home page) are one row each.
  function kitRows() {
    var lists = document.querySelectorAll(KIT_LIST_SEL), found = [];
    for (var l = 0; l < lists.length; l++) {
      var cs = lists[l].querySelectorAll('div.cflip[data-href]'), items = [];
      for (var i = 0; i < cs.length; i++) {
        var c = cs[i], thumb = c.querySelector('.cardthumb') || c, img = imageOf(thumb);
        var title = txt(c.querySelector('.card-footer'));
        if (!title && img && img.el.getAttribute) title = cleanText(img.el.getAttribute('alt'));
        items.push({ href: absUrl(c.getAttribute('data-href')), img: img ? img.url : '', title: title,
          year: txt(c.querySelector('.card-badge.top span') || c.querySelector('.card-badge.top')),
          rating: txt(c.querySelector('.card-badge.bottom')), media: true, wide: false });
        items[items.length - 1].key = mediaKey(items[items.length - 1].href);
      }
      var name = listName(lists[l]);
      if (items.length) found.push({ title: name !== 'Results' ? name : headingBefore(lists[l]) || name, items: items });
    }
    var player = kitPlayer(), eps = kitEpisodes().length, trailer = kitTrailer();
    var media = !!(player || eps), show = media || trailer ? kitTitle() : '', seasons = eps ? kitSeasons(show) : [];
    if (!found.length && !seasons.length && !player && !trailer) return null;
    if (/\/season\/[^\/]+\/episode\/[^\/]+$/.test(pageKey())) media = true;
    if (found.length || seasons.length) {
      try { localStorage.setItem(KIT_KEY + location.host, '1'); } catch (e) { /* ignore */ }
    }
    // Media page: Watch (play, trailer, favorite), then the seasons, then the other lists (similar media).
    var rows = [];
    // An episode page (…/season/N/episode/M): its own Watch row, even before the player exists.
    var epKey = /\/season\/[^\/]+\/episode\/[^\/]+$/.test(pageKey()) ? pageKey() : '', ep = null, all = [];
    for (var si = 0; si < seasons.length; si++) {
      for (var ei = 0; ei < seasons[si].items.length; ei++) {
        var sit = seasons[si].items[ei];
        all.push(sit);
        if (epKey && pageKey(sit.href) === epKey) { ep = sit; sit.on = true; }
      }
    }
    if (media || trailer || epKey) {
      var og = document.querySelector('meta[property="og:image"]'), ogt = document.querySelector('meta[property="og:title"]');
      var de = document.querySelector('.moreless-content');
      var base = { title: show, desc: de ? longText(de) : '',
        img: (player && goodUrl(player.getAttribute('poster'))) || (og ? goodUrl(og.getAttribute('content')) : '') };
      var m2 = /\/season\/([^\/]+)\/episode\/([^\/]+)$/.exec(epKey);
      if (epKey) {
        var showName = ogt ? cleanText(ogt.getAttribute('content')) : show;
        base.title = 'S' + m2[1] + ' E' + m2[2] + (ep ? ' · ' + ep.title : '');
        if (ep && ep.img) { base.img = ep.img; base.bg = ep.bg; }
      }
      var watch = [];
      if (player || epKey) {
        var pr = progAll()[pageKey()], resume = progResume(pr);
        watch.push(ext(base, { play: true, href: location.href, label: resume ? '▶  Resume ' + fmt(pr.t) : '▶  Play',
          sub: (epKey ? showName + '  ·  ' : '') + (resume ? 'Continue at ' + fmt(pr.t) + ' of ' + fmt(pr.d) : 'OK: play full screen') }));
      } else if (all.length) {
        // Show page: continue with the episode watched last, or the next one when it is finished.
        var last = progFor(mediaKey(), progAll()), next = null;
        all.sort(function (x, y) { return x.es - y.es || x.ee - y.ee; });
        for (var ai = 0; last && ai < all.length; ai++) {
          if (pageKey(all[ai].href) !== last.k) continue;
          next = progDone(last) ? all[ai + 1] || null : all[ai];
        }
        if (!last) next = all[0];
        if (next) {
          var np = progResume(last) && pageKey(next.href) === last.k;
          watch.push(ext(base, { act: tvPlayEpisode, href: next.href, img: next.img || base.img, bg: next.bg, wide: !!next.img,
            title: 'S' + next.es + ' E' + next.ee + ' · ' + next.title,
            label: (np ? '▶  Continue ' : last ? '▶  Next ' : '▶  Play ') + 'S' + next.es + ' E' + next.ee,
            sub: np ? 'Continue at ' + fmt(last.t) + ' of ' + fmt(last.d) : 'OK: play this episode' }));
        }
      }
      if (trailer) watch.push(ext(base, { act: tvTrailer, yt: trailer, label: '▶  Trailer', sub: 'YouTube trailer' }));
      if (player || epKey) {
        watch.push(ext(base, { act: function (it) { subsToggle(); it.label = subsLabel(); tvRelabel(it); }, label: subsLabel(),
          sub: 'Subtitles in the player (OK: switch)' }));
      }
      if (media || epKey) {
        watch.push(ext(base, { act: favToggle, favBtn: true, key: mediaKey(), label: '♡  Add to favorites', sub: 'Green on a title adds it too',
          favTitle: ogt ? cleanText(ogt.getAttribute('content')) : show, favImg: og ? goodUrl(og.getAttribute('content')) : '' }));
      }
      rows.push({ title: epKey ? 'Episode' : 'Watch', count: '', items: watch, wide: !!(epKey && ep && ep.img) });
    }
    rows = rows.concat(seasons);
    if (found.length === 1 && !rows.length) {
      rows = gridRows(found[0].title, found[0].items);
    } else {
      for (var f = 0; f < found.length; f++) rows.push({ title: found[f].title, items: found[f].items, wide: false });
    }
    var pages = kitPages();
    if (pages.length) rows.push({ title: 'Pages', items: pages, pages: true });
    return rows;
  }

  // One list in several rows of posters (a grid): Up and Down keep the column.
  function gridRows(title, all) {
    var rows = [], cw = 20 * window.innerHeight / 100 * 2 / 3, gap = window.innerWidth / 100;
    var per = Math.max(1, Math.floor((window.innerWidth * 0.9 + gap) / (cw + gap)));
    for (var k = 0; k < all.length; k += per) {
      var part = all.slice(k, k + per);
      for (var n = 0; n < part.length; n++) part[n].n = k + n + 1;
      rows.push({ title: title, items: part, wide: false, group: 1, total: all.length,
        count: (k + 1) + '–' + (k + part.length) + ' of ' + all.length });
    }
    return rows;
  }

  function favRows() {
    var l = favList(), items = [];
    for (var i = 0; i < l.length; i++) {
      items.push({ href: l[i].href, key: l[i].href, img: l[i].img, title: l[i].title, year: l[i].year, rating: l[i].rating, media: true, wide: false });
    }
    if (!items.length) {
      return [{ title: 'Favorites', count: '', items: [{ act: function () { /* nothing */ }, label: 'No favorites yet',
        title: 'No favorites yet', sub: 'Press Green on a movie or show, or choose “Add to favorites” on its page.' }] }];
    }
    return gridRows('Favorites', items);
  }

  // Actions for a page without cards.
  function pageActions() {
    var out = [];
    if (kitPlayer() || mainVideo()) out.push({ act: kitStart, label: '▶  Play video', title: 'Play the video', sub: 'Full screen' });
    out.push({ act: function () { tvClose(); openLinks(); }, label: 'Links', title: 'Links on this page', sub: 'All links of the page in a list' });
    out.push({ act: function () { tvClose(); openVideos(); }, label: 'Videos', title: 'Find videos', sub: 'Players and stream addresses on this page' });
    out.push({ act: tvDismiss, label: 'Show page', title: 'Show the page', sub: 'Close the TV view and use the cursor (Back does the same)' });
    out.push({ act: goPortal, label: 'Home', title: 'TV Browser home', sub: 'Your recent sites and bookmarks' });
    return out;
  }

  // quiet: opened automatically (no message). empty: open even without cards.
  function tvOpen(quiet, empty, fav) {
    var pv = kitPlayer();                        // the view covers the player: pause it, keep its position
    if (pv && !pv.paused) { try { pv.pause(); } catch (e) { /* ignore */ } progSave(pv); }
    var rows = fav ? favRows() : kitRows(), nav = kitNav();
    if (!rows) {
      var cards = findCards();
      rows = cards.length >= 2 ? buildRows(cards) : [];
    }
    // Nothing to show: a quiet (automatic) open waits for the page, unless it waited long enough.
    if (!rows.length) {
      if (quiet && !empty) return false;
      rows = [{ title: 'This page', count: '', items: pageActions() }];
    }
    closePanel(true);
    tvClose(true);
    var searchUrl = nav.length && (kitList() || isKitSite()) ? location.protocol + '//' + location.host + '/search/' : '';
    if (searchUrl) {
      if (fav) for (var m0 = 0; m0 < nav.length; m0++) nav[m0].on = false;
      // The site's own "My Lists" (or "My List") becomes Favorites, in its place; otherwise Favorites goes last.
      // Every copy is removed (sites often have a desktop and a mobile menu); Favorites takes the first place.
      var favItem = { label: '♥  Favorites', href: '', fav: true, on: !!fav, sub: [] }, mine = -1;
      for (var m1 = nav.length - 1; m1 >= 0; m1--) {
        if (isMyLists(nav[m1])) { nav.splice(m1, 1); mine = m1; }
      }
      if (mine >= 0) nav.splice(mine, 0, favItem); else nav.push(favItem);
    }
    // The module menu (Red key) as a button, for remotes without easy color keys.
    nav.unshift({ label: '☰  Menu', href: '', menu: true, on: false, sub: [] });
    tv = { rows: rows, r: 0, c: [], tx: [], nav: nav, top: false, ti: 0, navTx: 0, fav: !!fav,
      searchUrl: searchUrl, search: searchUrl ? null : findSearch(), dd: null };
    for (var i = 0; i < rows.length; i++) {
      var c0 = 0;
      for (var j = 0; j < rows[i].items.length; j++) if (rows[i].items[j].on) c0 = j;
      tv.c.push(c0);
      tv.tx.push(0);
    }
    for (var n = 0; n < nav.length; n++) if (nav[n].on) tv.ti = n;

    var box = mk('div', TVS.box);
    var hero = mk('div', TVS.hero);
    tv.heroBg = mk('div', TVS.heroBg);
    hero.appendChild(tv.heroBg);
    hero.appendChild(mk('div', TVS.heroShade));
    tv.heroArt = mk('div', TVS.heroArt);
    hero.appendChild(tv.heroArt);
    tv.heroText = mk('div', TVS.heroText);
    tv.heroKicker = mk('div', TVS.heroKicker);
    tv.heroTitle = mk('div', TVS.heroTitle);
    tv.heroSub = mk('div', TVS.heroSub);
    var keys = tv.heroKeys = mk('div', TVS.heroKeys);
    tv.heroDesc = mk('div', TVS.heroDesc);
    var p1 = tv.okPill = mk('span', TVS.pill, '▶  OK  Open');
    css(p1, TVS.pillMain);
    keys.appendChild(p1);
    keys.appendChild(mk('span', TVS.pill, 'Back  Close view'));
    tv.heroText.appendChild(tv.heroKicker);
    tv.heroText.appendChild(tv.heroTitle);
    tv.heroText.appendChild(tv.heroSub);
    tv.heroText.appendChild(tv.heroDesc);
    tv.heroText.appendChild(keys);
    hero.appendChild(tv.heroText);
    box.appendChild(hero);

    var rowsEl = mk('div', TVS.rows);
    tv.rowsIn = mk('div', TVS.rowsIn);
    tv.rowEls = [];
    tv.cardEls = [];
    var cardH = 20 * window.innerHeight / 100, pall = progAll(), hasProg = false;
    for (var pk in pall) if (pall.hasOwnProperty(pk)) { hasProg = true; break; }
    for (var r = 0; r < rows.length; r++) {
      var rowEl = mk('div', TVS.row);
      var title = mk('div', TVS.rowTitle, rows[r].title);
      title.appendChild(mk('span', TVS.rowCount, rows[r].count != null ? rows[r].count : String(rows[r].items.length)));
      rowEl.appendChild(title);
      var track = mk('div', TVS.track);
      var list = [];
      for (var c = 0; c < rows[r].items.length; c++) {
        var it = rows[r].items[c], card;
        if (it.page || it.play || it.act) {
          card = mk('div', TVS.pageCard, it.label);
          if (it.on) css(card, TVS.pageCur);
        } else {
          card = mk('div', TVS.card);
          css(card, { width: Math.round(rows[r].wide ? cardH * 16 / 9 : cardH * 2 / 3) + 'px' });
          if (it.title && rows[r].wide) card.appendChild(mk('div', TVS.cardLabel, it.label || it.title));
          if (it.title && it.media) {
            var lab = css(mk('div', TVS.cardLabel), { 'max-height': 'none' });
            lab.appendChild(mk('div', TVS.clamp, it.title));
            card.appendChild(lab);
          }
          if (it.year || it.rating) {
            var bd = mk('div', TVS.badge, it.year ? it.year + (it.rating ? '  ' : '') : '');
            if (it.rating) bd.appendChild(mk('span', TVS.star, '★ ' + it.rating));
            card.appendChild(bd);
          }
          if (it.key) { card.__heart = mk('div', TVS.heart, '♥'); card.appendChild(card.__heart); }
          var pg = hasProg && (it.key || (rows[r].wide && it.href)) ? progFor(it.key || pageKey(it.href), pall) : null;
          if (pg) {
            it.prog = pg;
            card.appendChild(mk('div', TVS.progBack));
            card.appendChild(css(mk('div', TVS.prog), { width: Math.min(100, Math.round(pg.t * 100 / pg.d)) + '%' }));
          }
        }
        track.appendChild(card);
        list.push(card);
      }
      rowEl.appendChild(track);
      tv.rowsIn.appendChild(rowEl);
      tv.rowEls.push(track);
      tv.cardEls.push(list);
    }
    rowsEl.appendChild(tv.rowsIn);
    box.appendChild(rowsEl);

    tv.navWrap = mk('div', TVS.navWrap);
    tv.navTrack = mk('div', TVS.navTrack);
    tv.navTrack.appendChild(mk('span', TVS.brand, (nav.length ? '' : 'TV view · ') + location.hostname.replace(/^www\./, '')));
    tv.navEls = [];
    for (var m = 0; m < nav.length; m++) {
      var ne = mk('span', TVS.navItem, nav[m].label + (nav[m].sub.length ? '  ▾' : ''));
      tv.navTrack.appendChild(ne);
      tv.navEls.push(ne);
    }
    tv.navWrap.appendChild(tv.navTrack);
    box.appendChild(tv.navWrap);
    if (tv.search || tv.searchUrl) {
      tv.searchEl = mk('div', TVS.search, '⌕  Search this site');
      box.appendChild(tv.searchEl);
    }
    box.appendChild(mk('div', TVS.keys, 'Arrows: move · Up: menu bar (☰ Menu) · OK: open · Green: favorite · Back: close'));
    tv.el = box;
    document.documentElement.appendChild(box);
    tvMarks();
    tvCoverOff();
    tv.hasPlayer = !!kitPlayer();
    tv.hasTrailer = !!kitTrailer();
    var ap = '';
    try { ap = sessionStorage.getItem(AUTOPLAY); } catch (e) { /* ignore */ }
    if (ap && ap === pageKey()) {
      try { sessionStorage.removeItem(AUTOPLAY); } catch (e) { /* ignore */ }
      setTimeout(kitStart, 0);
    }
    tvShownHref = location.href;
    try {
      sessionStorage.setItem(TV_AUTO, '1');
      sessionStorage.setItem(TV_BAR, JSON.stringify({ brand: tv.navTrack.firstChild.textContent, search: !!tv.searchEl,
        items: Array.prototype.map.call(tv.navEls, function (e) { return e.textContent; }) }));
    } catch (e) { /* ignore */ }
    lockScroll(true);
    setMode('tv');
    pageUnfocus();
    tvShow();
    return true;
  }

  function tvClose(silent) {
    if (!tv) return;
    if (tv.el && tv.el.parentNode) tv.el.parentNode.removeChild(tv.el);
    tv = null;
    lockScroll(false);
    if (!silent) setMode('none');
  }

  // Pictures load only for the cards near the selection (TVs have little memory).
  function tvPaint() {
    for (var r = Math.max(0, tv.r - 1); r <= Math.min(tv.rows.length - 1, tv.r + 2); r++) {
      var from = Math.max(0, tv.c[r] - 4), to = Math.min(tv.rows[r].items.length, tv.c[r] + 12);
      for (var c = from; c < to; c++) {
        var el = tv.cardEls[r][c];
        var it = tv.rows[r].items[c];
        if (el.__tvbPainted || !it.img || it.play || it.act || it.page) continue;   // buttons keep their plain look
        el.__tvbPainted = true;
        css(el, { 'background-image': 'url("' + tv.rows[r].items[c].img.replace(/"/g, '%22') + '")' });
      }
    }
  }

  // Keeps the selected element of a scrolled strip in view; returns the new offset.
  function keepInView(pos, size, view, off, pad) {
    if (pos + size - off > view - pad) off = pos + size - view + pad;
    if (pos - off < pad) off = pos - pad;
    return Math.max(0, off);
  }

  function tvShowTop() {
    var n = tv.nav.length;
    for (var i = 0; i < n; i++) {
      css(tv.navEls[i], TVS.navItem);
      if (tv.nav[i].on) css(tv.navEls[i], TVS.navCur);
      if (tv.top && tv.ti === i) css(tv.navEls[i], TVS.navOn);
    }
    if (tv.searchEl) css(tv.searchEl, tv.top && tv.ti === n ? TVS.searchOn : TVS.search);
    if (tv.top && tv.ti < n) {
      var el = tv.navEls[tv.ti];
      tv.navTx = keepInView(el.offsetLeft, el.offsetWidth, tv.navWrap.offsetWidth, tv.navTx, 0);
      css(tv.navTrack, { transform: 'translateX(-' + tv.navTx + 'px)' });
    }
    if (tv.dd) {
      for (var d = 0; d < tv.ddEls.length; d++) {
        css(tv.ddEls[d], TVS.ddItem);
        if (tv.dd.items[d].on) css(tv.ddEls[d], TVS.navCur);
        if (d === tv.di) css(tv.ddEls[d], TVS.navOn);
      }
      var de = tv.ddEls[tv.di];
      tv.ddTy = keepInView(de.offsetTop, de.offsetHeight, tv.dd.el.clientHeight, tv.ddTy, 0);
      css(tv.ddIn, { transform: 'translateY(-' + tv.ddTy + 'px)' });
    }
  }

  function tvShow() {
    tvShowTop();
    var r = tv.r, c = tv.c[r], row = tv.rows[r], it = row.items[c];
    for (var i = 0; i < tv.cardEls.length; i++) {
      for (var j = 0; j < tv.cardEls[i].length; j++) {
        var on = !tv.top && i === r && j === tv.c[i];
        if (on !== !!tv.cardEls[i][j].__tvbOn) {
          tv.cardEls[i][j].__tvbOn = on;
          css(tv.cardEls[i][j], on ? TVS.cardOn : { transform: 'none', 'box-shadow': 'none', 'z-index': 'auto' });
        }
      }
    }
    // Rows: the selected row is the first one below the hero.
    css(tv.rowsIn, { transform: 'translateY(-' + (r * 27) + 'vh)' });
    // Cards: keep the selected card in view.
    var card = tv.cardEls[r][c], pad = window.innerWidth * 0.05, left = card.offsetLeft, w = card.offsetWidth, tx = tv.tx[r];
    if (left + w - tx > window.innerWidth - pad * 1.5) tx = left + w - window.innerWidth + pad * 1.5;
    if (left - tx < 0) tx = left;
    tv.tx[r] = Math.max(0, tx);
    css(tv.rowEls[r], { transform: 'translateX(-' + tv.tx[r] + 'px)' });
    // Hero: the selected card.
    var bg = it.img ? 'url("' + it.img.replace(/"/g, '%22') + '")' : 'none', back = it.bg || it.img;
    css(tv.heroBg, { 'background-image': back ? 'url("' + back.replace(/"/g, '%22') + '")' : 'none' });
    var ah = window.innerHeight * 0.32, aw = (it.wide != null ? it.wide : row.wide) ? ah * 16 / 9 : ah * 2 / 3;
    css(tv.heroArt, { display: it.img ? 'block' : 'none', 'background-image': bg, height: Math.round(ah) + 'px', width: Math.round(aw) + 'px' });
    css(tv.heroText, { left: (it.img ? 5 + aw * 100 / window.innerWidth + 3 : 5) + 'vw' });
    tv.heroKicker.textContent = row.items.length > 1 ? row.title + '  ·  ' + (it.n || c + 1) + ' / ' + (row.total || row.items.length) : row.title;
    tv.okPill.textContent = it.play ? '▶  OK  Play' : it.act ? '▶  OK  Select' : '▶  OK  Open';
    tv.heroTitle.textContent = it.title || '(no title)';
    var info = [];
    if (it.year) info.push(it.year);
    if (it.rating) info.push('★ ' + it.rating);
    if (it.fav && !it.favBtn) info.push('♥ Favorite');
    if (it.prog) info.push(progText(it.prog));
    tv.heroDesc.textContent = it.desc || '';
    css(tv.heroDesc, { display: it.desc ? '-webkit-box' : 'none' });
    css(tv.heroKeys, { display: it.desc ? 'none' : 'block' });
    tv.heroSub.textContent = info.length ? info.join('   ·   ') : it.sub ? it.sub : it.page ? it.href.replace(/^https?:\/\//, '') : shortUrl(it.href);
    tvPaint();
  }

  // Navigation from the view: the view stays, with "Loading…", until the next page shows its own.
  // Hearts on the cards and the label of the favorite button.
  function tvMarks() {
    var l = favList(), fav = {};
    for (var i = 0; i < l.length; i++) fav[l[i].href] = true;
    for (var r = 0; r < tv.rows.length; r++) {
      for (var c = 0; c < tv.rows[r].items.length; c++) {
        var it = tv.rows[r].items[c], el = tv.cardEls[r][c];
        if (!it.key) continue;
        it.fav = !!fav[it.key];
        if (el.__heart) css(el.__heart, { display: it.fav ? 'block' : 'none' });
        if (it.favBtn) el.textContent = it.fav ? '♥  In favorites' : '♡  Add to favorites';
      }
    }
  }

  function tvRelabel(it) {
    for (var r = 0; r < tv.rows.length; r++) {
      for (var c = 0; c < tv.rows[r].items.length; c++) if (tv.rows[r].items[c] === it) tv.cardEls[r][c].textContent = it.label;
    }
  }

  // Trailer: the YouTube player in a window over the view. Back closes it.
  function tvTrailer(it) {
    var m = mk('div', TVS.modal), f = mk('iframe', TVS.modalFrame);
    f.setAttribute('src', 'https://www.youtube.com/embed/' + it.yt + '?autoplay=1&rel=0&playsinline=1');
    f.setAttribute('allow', 'autoplay; encrypted-media; fullscreen');
    f.setAttribute('allowfullscreen', '');
    m.appendChild(f);
    m.appendChild(mk('div', TVS.modalHint, 'Trailer · Back: close'));
    tv.el.appendChild(m);
    tv.modal = m;
  }

  function tvTrailerClose() {
    if (tv.modal && tv.modal.parentNode) tv.modal.parentNode.removeChild(tv.modal);
    tv.modal = null;
  }

  /* Search with filters (site layout): <site>/search/<term>?yrf=&yrt=&rating=&genre= */
  var GENRES = ['All', 'Action', 'Animation', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'History', 'Music',
    'Mystery', 'News', 'Reality', 'Romance', 'Sci-Fi & Fantasy', 'Soap', 'Talk', 'War', 'Western'];

  function spChoices(k) {
    var out = ['Any'];
    if (k === 'genre') return GENRES;
    if (k === 'rating') { for (var r = 1; r <= 9; r++) out.push(r + '+'); return out; }
    for (var y = 1941, to = new Date().getFullYear(); y <= to; y++) out.push(String(y));
    return out;
  }

  function tvSpOpen() {
    var q = '', par = {}, m = /\/search\/([^\/?#]*)/.exec(location.pathname);
    if (m) {
      try { q = decodeURIComponent(m[1]); } catch (e) { q = m[1]; }
      var ps = location.search.slice(1).split('&');
      for (var i = 0; i < ps.length; i++) {
        var kv = ps[i].split('=');
        try { if (kv[0]) par[kv[0]] = decodeURIComponent((kv[1] || '').replace(/\+/g, ' ')); } catch (e) { /* ignore */ }
      }
    }
    var sp = { i: 0, rows: [], v: {} }, box = mk('div', TVS.sp);
    var defs = [['q', 'Title'], ['genre', 'Genre'], ['yrf', 'Year from'], ['yrt', 'Year to'], ['rating', 'Rating'], ['go', '⌕  Search']];
    for (var d = 0; d < defs.length; d++) {
      var k = defs[d][0], row = mk('div', TVS.spRow), it = { k: k, el: row };
      if (k === 'go') { row.textContent = defs[d][1]; css(row, TVS.spGo); }
      else row.appendChild(mk('span', TVS.spLabel, defs[d][1]));
      if (k === 'q') {
        sp.input = mk('input', TVS.spInput);
        sp.input.setAttribute('type', 'text');
        sp.input.setAttribute('placeholder', 'OK: type');
        sp.input.value = q;
        row.appendChild(sp.input);
      } else if (k !== 'go') {
        it.ch = spChoices(k);
        it.val = mk('span', TVS.spVal);
        row.appendChild(it.val);
        var want = (par[k] || '').toLowerCase().replace(/\+$/, ''), at = 0;
        for (var c = 1; c < it.ch.length; c++) if (it.ch[c].toLowerCase().replace(/\+$/, '') === want) at = c;
        sp.v[k] = at;
      }
      sp.rows.push(it);
      box.appendChild(row);
    }
    tv.el.appendChild(box);
    sp.el = box;
    tv.sp = sp;
    tvSpShow();
  }

  function tvSpShow() {
    var sp = tv.sp;
    for (var i = 0; i < sp.rows.length; i++) {
      var it = sp.rows[i], on = i === sp.i;
      css(it.el, TVS.spRow);
      if (it.k === 'go') css(it.el, TVS.spGo);
      if (on) css(it.el, TVS.navOn);
      if (it.val) it.val.textContent = (on ? '◀  ' : '') + it.ch[sp.v[it.k]] + (on ? '  ▶' : '');
    }
  }

  function tvSpClose() {
    try { tv.sp.input.blur(); } catch (e) { /* ignore */ }
    if (tv.sp.el.parentNode) tv.sp.el.parentNode.removeChild(tv.sp.el);
    tv.sp = null;
    tvShow();
  }

  function tvSpSubmit() {
    var sp = tv.sp, q = sp.input.value.replace(/^\s+|\s+$/g, ''), p = [], ch = spChoices('yrf');
    if (sp.v.genre) p.push('genre=' + encodeURIComponent(GENRES[sp.v.genre]));
    if (sp.v.yrf) p.push('yrf=' + ch[sp.v.yrf]);
    if (sp.v.yrt) p.push('yrt=' + ch[sp.v.yrt]);
    if (sp.v.rating) p.push('rating=' + sp.v.rating);
    if (!q && !p.length) { toast('Type a title or choose a filter', 2500); return; }
    var url = tv.searchUrl + encodeURIComponent(q) + (p.length ? '?' + p.join('&') : '');
    tvSpClose();
    tvGo(url);
  }

  // Up/Down: field · Left/Right (FF/RW: 10): change a filter · OK: type the title, or search.
  function tvSpKey(k) {
    var sp = tv.sp, it = sp.rows[sp.i];
    switch (k) {
      case K.BACK: tvSpClose(); return;
      case K.UP: sp.i = Math.max(0, sp.i - 1); break;
      case K.DOWN: sp.i = Math.min(sp.rows.length - 1, sp.i + 1); break;
      case K.LEFT: case K.RIGHT: case K.FF: case K.RW:
        if (it.ch) {
          var step = k === K.LEFT ? -1 : k === K.RIGHT ? 1 : k === K.FF ? 10 : -10, n = it.ch.length;
          sp.v[it.k] = ((sp.v[it.k] + step) % n + n) % n;
        }
        break;
      case K.ENTER:
        if (it.k === 'q') { sp.input.focus(); return; }
        tvSpSubmit();
        return;
    }
    tvSpShow();
  }

  function tvGo(href) {
    tvLoading();
    location.href = href;
  }

  function tvLoading() {
    if (!tv) return;
    tv.pending = location.href;
    tv.waited = 0;
    if (!tv.loadEl) { tv.loadEl = mk('div', TVS.waitOver, 'Loading…'); tv.el.appendChild(tv.loadEl); }
  }

  function tvLoadingOff() {
    if (!tv) return;
    tv.pending = null;
    if (tv.loadEl && tv.loadEl.parentNode) tv.loadEl.parentNode.removeChild(tv.loadEl);
    tv.loadEl = null;
  }

  // Back (or "Show page"): leave the TV view. It stays closed on this page and the next pages.
  function tvDismiss() {
    tvDismissed = location.href;
    try { sessionStorage.removeItem(TV_AUTO); } catch (e) { /* ignore */ }
    tvClose();
  }

  function tvActivate(it) {
    if (it.play) { kitStart(); return; }
    if (it.act) { it.act(it); return; }
    var a = it.a;
    // The site's own link first (single-page sites route it), the address second.
    if (a && document.documentElement.contains(a) && (a.target || '').toLowerCase() !== '_blank') {
      tvLoading();
      try { a.click(); return; } catch (e) { /* fall through */ }
    }
    tvGo(it.href);
  }

  function tvDdOpen() {
    var item = tv.nav[tv.ti], el = mk('div', TVS.dd), inner = mk('div', TVS.ddIn), els = [];
    for (var i = 0; i < item.sub.length; i++) {
      var e = mk('div', TVS.ddItem, item.sub[i].label);
      inner.appendChild(e);
      els.push(e);
    }
    el.appendChild(inner);
    var left = tv.navEls[tv.ti].getBoundingClientRect().left;
    css(el, { left: Math.round(Math.min(left, window.innerWidth * 0.78)) + 'px' });
    tv.el.appendChild(el);
    tv.dd = { el: el, items: item.sub };
    tv.ddIn = inner;
    tv.ddEls = els;
    tv.ddTy = 0;
    tv.di = 0;
    for (var j = 0; j < item.sub.length; j++) if (item.sub[j].on) tv.di = j;
  }

  function tvDdClose() {
    if (tv.dd && tv.dd.el.parentNode) tv.dd.el.parentNode.removeChild(tv.dd.el);
    tv.dd = null;
  }

  function setValue(input, v) {
    var d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (d && d.set) d.set.call(input, v); else input.value = v;   // also for React inputs
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function fireKey(el, type, code) {
    var e = document.createEvent('Event');
    e.initEvent(type, true, true);
    try { Object.defineProperty(e, 'keyCode', { get: function () { return code; } }); } catch (x) { /* ignore */ }
    try { Object.defineProperty(e, 'which', { get: function () { return code; } }); } catch (x) { /* ignore */ }
    try { Object.defineProperty(e, 'key', { get: function () { return 'Enter'; } }); } catch (x) { /* ignore */ }
    el.__tvbSynthetic = true;
    var ok = el.dispatchEvent(e);
    el.__tvbSynthetic = false;
    return ok;
  }

  // Search: our own field takes the text (TV keyboard). Then it opens the site's search
  // address, or fills in and sends the site's field.
  function tvSearch() {
    var input = mk('input', TVS.input);
    input.setAttribute('type', 'text');
    input.setAttribute('placeholder', 'Type, then OK');
    tv.searchEl.textContent = '⌕  ';
    tv.searchEl.appendChild(input);
    tv.searchInput = input;
    input.focus();
  }

  function tvSearchSend() {
    var q = tv.searchInput ? tv.searchInput.value.replace(/^\s+|\s+$/g, '') : '';
    var site = tv.search;
    if (!q || !(site || tv.searchUrl)) { tvSearchCancel(); return; }
    if (tv.searchUrl) { tvGo(tv.searchUrl + encodeURIComponent(q)); return; }
    tvSearchCancel();
    tvLoading();
    try { site.focus(); } catch (e) { /* ignore */ }
    setValue(site, q);
    var before = location.href;
    var go = fireKey(site, 'keydown', 13);
    fireKey(site, 'keypress', 13);
    fireKey(site, 'keyup', 13);
    var f = site.form;
    setTimeout(function () {
      if (location.href !== before || !f) return;               // the site did it
      var ev = document.createEvent('Event');
      ev.initEvent('submit', true, true);
      if (go && f.dispatchEvent(ev)) f.submit();
    }, 300);
  }

  function tvSearchCancel() {
    if (!tv || !tv.searchEl) return;
    try { tv.searchInput && tv.searchInput.blur(); } catch (e) { /* ignore */ }
    tv.searchInput = null;
    tv.searchEl.textContent = '⌕  Search this site';
    tvShow();
  }

  // Menu bar: Left/Right choose an item, OK opens it or its submenu, Down goes to the lists.
  function tvTopKey(k) {
    var n = tv.nav.length, last = n - (tv.searchEl ? 0 : 1);
    if (tv.dd) {
      switch (k) {
        case K.UP: if (tv.di > 0) tv.di--; else tvDdClose(); break;
        case K.DOWN: tv.di = Math.min(tv.dd.items.length - 1, tv.di + 1); break;
        case K.LEFT: case K.RIGHT:
          tvDdClose();
          tv.ti = Math.max(0, Math.min(last, tv.ti + (k === K.LEFT ? -1 : 1)));
          break;
        case K.ENTER: tvGo(tv.dd.items[tv.di].href); return;
      }
      tvShow();
      return;
    }
    switch (k) {
      case K.LEFT: tv.ti = Math.max(0, tv.ti - 1); break;
      case K.RIGHT: tv.ti = Math.min(last, tv.ti + 1); break;
      case K.DOWN:
        if (tv.ti < n && tv.nav[tv.ti].sub.length) { tvDdOpen(); break; }
        if (tv.rows.length) tv.top = false;
        break;
      case K.ENTER:
        if (tv.ti === n) {
          if (tv.searchUrl) tvSpOpen(); else if (tv.searchInput) tvSearchSend(); else tvSearch();
          return;
        }
        if (tv.nav[tv.ti].fav) { tvOpen(false, true, true); return; }
        if (tv.nav[tv.ti].menu) { tvClose(); openMenu(); return; }
        if (tv.nav[tv.ti].sub.length) tvDdOpen(); else { tvGo(tv.nav[tv.ti].href); return; }
        break;
    }
    tvShow();
  }

  function tvRowKey(k) {
    var r = tv.r;
    switch (k) {
      case K.UP:
        if (r > 0) tvMoveRow(-1);
        else if (tv.nav.length || tv.searchEl) tv.top = true;
        break;
      case K.DOWN: tvMoveRow(1); break;
      case K.LEFT: tv.c[r] = Math.max(0, tv.c[r] - 1); break;
      case K.RIGHT: tv.c[r] = Math.min(tv.rows[r].items.length - 1, tv.c[r] + 1); break;
      case K.FF: tv.c[r] = Math.min(tv.rows[r].items.length - 1, tv.c[r] + 5); break;
      case K.RW: tv.c[r] = Math.max(0, tv.c[r] - 5); break;
      case K.ENTER: tvActivate(tv.rows[r].items[tv.c[r]]); return;
      default: if (isMedia(k)) mediaMain(k); return;
    }
    tvShow();
  }

  // In a grid (one list in several rows) Up/Down keep the column.
  function tvMoveRow(d) {
    var from = tv.r, to = Math.max(0, Math.min(tv.rows.length - 1, from + d));
    if (to === from) return;
    if (tv.rows[from].group && tv.rows[from].group === tv.rows[to].group) {
      tv.c[to] = Math.min(tv.c[from], tv.rows[to].items.length - 1);
    }
    tv.r = to;
  }

  var tvDismissed = '';              // Back closed the view on this page: do not open it again here

  function tvKey(k) {
    if (tv.modal) { if (k === K.BACK) tvTrailerClose(); return; }
    if (tv.sp) { tvSpKey(k); return; }
    switch (k) {
      case K.BACK:
        if (tv.searchInput) { tvSearchCancel(); return; }
        if (tv.dd) { tvDdClose(); tvShow(); return; }
        if (tv.fav) { tvOpen(false, true); return; }       // Favorites: back to the page's view
        tvDismiss();
        return;
      case K.RED: tvClose(); openMenu(); return;
      case K.GREEN:                                          // on a movie or show: favorite
        if (!tv.top && tv.rows.length) {
          var gi = tv.rows[tv.r].items[tv.c[tv.r]];
          if (gi.key) { favToggle(gi); return; }
        }
        tvClose(); openVideos(); return;
      case K.BLUE: tvClose(); fsMain(); return;
    }
    if (tv.top) tvTopKey(k); else tvRowKey(k);
  }

  /* The TV view stays on until Back closes it: while it is open, each next page of the
   * site opens in it too (sessionStorage TV_AUTO). Pages of the site layout (see kitRows)
   * open it by themselves. A new page shows a cover with the menu bar and "Loading…" from
   * its first moment, so the site does not show between two pages.
   * Single-page sites change the content without a new page: watch the address. */
  function tvWanted() {
    if (tvDismissed === location.href) return false;
    var on = false;
    try { on = sessionStorage.getItem(TV_AUTO) === '1'; } catch (e) { /* ignore */ }
    return on || kitPage();
  }

  function tvAutoWatch() {
    var lastHref = location.href, tries = 0;
    if (tvWanted()) tvOpen(true);
    setInterval(function () {
      progWatch();
      pageUnfocus();
      // The player made its video after the view opened: build the view again, now with Play.
      if (tv && st.mode === 'tv' && (!tv.hasPlayer && kitPlayer() || !tv.hasTrailer && kitTrailer()) &&
          !tv.fav && !tv.pending && !tv.sp && !tv.modal && !tv.dd &&
          !tv.searchInput && !tv.top && tv.r === 0) {
        tvOpen(true, true);
      }
      // Full screen, but the player made a new video element and plays that one: show the new one.
      var kp = kitPlayer();
      if (st.mode === 'fs' && fs && fsTarget && !fsTarget.path.length && kp && kp !== fs.v && !fs.box.contains(kp) &&
          (!fs.v.currentSrc || fs.v.paused && !kp.paused)) {
        fsOn([], vidId(kp));
      }
      if (location.href !== lastHref) { lastHref = location.href; tries = 0; }
      if (tv && tv.pending) {
        if (location.href === tv.pending) {              // no new page (yet)
          if (++tv.waited > 12) tvLoadingOff();
          return;
        }
      } else if (st.mode !== 'none' || !tvWanted()) {
        tries = 0;
        if (tvCover && !tvWanted()) tvCoverOff();
        return;
      }
      tries++;
      // After ~3 s (or at once when this page had the view already): the view for a page without cards.
      tvOpen(true, tries >= 4 || tvShownHref === location.href);
    }, 700);
  }

  var tvCover = null;
  var tvShownHref = '';              // the page that had the view last
  var TV_BAR = 'tvb.tvbar';          // sessionStorage: the menu bar of the last view, for the cover

  function tvCoverEarly() {
    var on = false;
    try { on = sessionStorage.getItem(TV_AUTO) === '1'; } catch (e) { /* ignore */ }
    if (!on) return;
    if (document.documentElement) { tvCoverOn(); return; }
    var mo = new MutationObserver(function () {
      if (!document.documentElement) return;
      mo.disconnect();
      tvCoverOn();
    });
    mo.observe(document, { childList: true });
  }

  function tvCoverOn() {
    if (tvCover) return;
    var bar = {};
    try { bar = JSON.parse(sessionStorage.getItem(TV_BAR)) || {}; } catch (e) { /* ignore */ }
    var box = mk('div', TVS.box), wrap = mk('div', TVS.navWrap), track = mk('div', TVS.navTrack);
    track.appendChild(mk('span', TVS.brand, bar.brand || location.hostname.replace(/^www\./, '')));
    var items = bar.items || [];
    for (var i = 0; i < items.length; i++) track.appendChild(mk('span', TVS.navItem, items[i]));
    wrap.appendChild(track);
    box.appendChild(wrap);
    if (bar.search) box.appendChild(mk('div', TVS.search, '⌕  Search this site'));
    box.appendChild(mk('div', TVS.wait, 'Loading…'));
    document.documentElement.appendChild(box);
    tvCover = box;
  }

  function tvCoverOff() {
    if (tvCover && tvCover.parentNode) tvCover.parentNode.removeChild(tvCover);
    tvCover = null;
  }

  function score(v) { return (v.playing ? 1e9 : 0) + v.w * v.h; }

  function videoItems() {
    var data = collect();
    var list = [];
    var vids = data.vids.filter(function (v) { return v.w * v.h > 0; });
    vids.sort(function (a, b) { return score(b) - score(a); });
    vids.forEach(function (v, i) {
      list.push({
        label: 'Player ' + (i + 1) + ' · ' + v.w + '×' + v.h +
          (v.playing ? ' · playing' : '') +
          (v.d > 0 ? ' · ' + fmt(v.d) : '') + (v.path.length ? ' · in frame' : ''),
        act: function () { fsOn(v.path, v.id); }
      });
    });
    var urls = data.urls.slice().sort(function (a, b) {
      return (/\.m3u8/i.test(b) ? 1 : 0) - (/\.m3u8/i.test(a) ? 1 : 0);
    });
    urls.forEach(function (u) {
      var ext = (MEDIA_RE.exec(u) || [])[1] || '';
      var kind = ext === 'm3u8' ? 'HLS stream' : ext === 'mpd' ? 'DASH stream' : 'Video file';
      list.push({ label: kind + ': ' + shortUrl(u), act: function () { playOwn(u); } });
    });
    if (!list.length) {
      list.push({ off: true, label: 'No videos found yet. Start the video on the page, then press Green again.' });
    }
    return list;
  }

  function openVideos() {
    broadcast({ type: 'ping' });
    openPanel('videos', 'Videos on this page', videoItems(),
      'Player: full screen · Stream: play in own player · Back: close');
    // Frames answer the ping a moment later: refresh once.
    setTimeout(function () {
      if (st.mode !== 'videos') return;
      var label = items[sel] && items[sel].label;
      items = videoItems();
      sel = 0;
      for (var i = 0; i < items.length; i++) if (items[i].label === label) { sel = i; break; }
      while (sel < items.length - 1 && items[sel].off) sel++;
      renderPanel();
    }, 700);
  }

  /* ----- Full screen and media keys ----- */

  function mainVideo() {
    var vids = collect().vids.filter(function (v) { return v.w * v.h > 0; });
    vids.sort(function (a, b) { return score(b) - score(a); });
    return vids[0] || null;
  }

  function fsOn(path, vid) {
    if (fsTarget) fsOff();
    closePanel(true);
    fsTarget = { path: path, vid: vid };
    sendCmd(path, { op: 'fs-on', vid: vid });
    setMode('fs');
  }

  function fsOff() {
    if (!fsTarget) { setMode('none'); return; }
    sendCmd(fsTarget.path, { op: 'fs-off', vid: fsTarget.vid });
    fsTarget = null;
    setMode('none');
  }

  function fsMain() {
    var v = mainVideo();
    if (!v) { toast('No video on this page yet. Start it, or press Green to find streams.', 4000); return; }
    fsOn(v.path, v.id);
  }

  function playOwn(url) {
    if (fsTarget) fsOff();
    closePanel(true);
    pauseAll();
    var v = mk('video');
    v.__tvbOwn = true;
    v.src = url;
    fsTarget = { path: [], vid: vidId(v) };
    enterFs(v);
    setMode('fs');
  }

  function mediaCmd(k) {
    if (k === K.PLAYPAUSE) return { op: 'toggle' };
    if (k === K.PLAY) return { op: 'play' };
    if (k === K.PAUSE) return { op: 'pause' };
    if (k === K.FF) return { op: 'seek', arg: 10 };
    if (k === K.RW) return { op: 'seek', arg: -10 };
    return null;
  }

  function fsKey(k) {
    var c = null;
    switch (k) {
      case K.ENTER: c = { op: 'toggle' }; break;
      case K.LEFT: c = { op: 'seek', arg: -10 }; break;
      case K.RIGHT: c = { op: 'seek', arg: 10 }; break;
      case K.UP: c = { op: 'seek', arg: 60 }; break;
      case K.DOWN: c = { op: 'seek', arg: -60 }; break;
      case K.BACK: case K.BLUE: case K.STOP: fsOff(); return;
      case K.RED: fsOff(); openMenu(); return;
      case K.GREEN: fsOff(); openVideos(); return;
      default: c = mediaCmd(k);
    }
    if (c && fsTarget) { c.vid = fsTarget.vid; sendCmd(fsTarget.path, c); }
  }

  function mediaMain(k) {
    var c = mediaCmd(k), v = mainVideo();
    if (!c || !v) return;
    c.vid = v.id;
    sendCmd(v.path, c);
  }

  /* ----- Key dispatcher (top page) ----- */

  function handleKey(k, rep) {
    if (isPortal) return;   // the portal page has its own key handling
    if (k === K.YELLOW) { goPortal(); return; }
    if (st.mode === 'fs') { fsKey(k); return; }
    if (st.mode === 'tv') { tvKey(k); return; }
    if (st.mode === 'menu' || st.mode === 'videos' || st.mode === 'links') { panelKey(k); return; }
    if (!st.cursor && (isArrow(k) || k === K.ENTER || k === K.BACK)) return;
    switch (k) {
      case K.LEFT: moveCursor(-1, 0, rep); break;
      case K.RIGHT: moveCursor(1, 0, rep); break;
      case K.UP: moveCursor(0, -1, rep); break;
      case K.DOWN: moveCursor(0, 1, rep); break;
      case K.ENTER: clickCursor(); break;
      case K.BACK: goBack(); break;
      case K.RED: openMenu(); break;
      case K.GREEN: openVideos(); break;
      case K.BLUE: fsMain(); break;
      default: if (isMedia(k)) mediaMain(k);
    }
  }

  /* ----- Start ----- */

  function init() {
    isPortal = !!document.querySelector('meta[name="tvb-portal"]');
    if (isPortal) {
      tvCoverOff();
      // The portal handles its own keys. Stop the capture handlers.
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUpPress, true);
      window.removeEventListener('keypress', onKeyUpPress, true);
      return;
    }
    try { st.cursor = localStorage.getItem('tvb.cursor') !== '0'; } catch (e) { st.cursor = true; }
    cursorEl = mk('div', S.cursor);
    document.documentElement.appendChild(cursorEl);
    menuBtn = mk('div', TVS.menuBtn, '☰  Menu');
    menuBtn.addEventListener('click', function (e) { stop(e); openMenu(); }, true);
    document.documentElement.appendChild(menuBtn);
    cx = Math.round(window.innerWidth / 2);
    cy = Math.round(window.innerHeight / 2);
    placeCursor();
    setMode('none');
    if (tvCover) css(cursorEl, { display: 'none' });  // the TV view comes next
    setTimeout(patchHoverRules, 500);          // prepare the :hover copies early
    tvAutoWatch();
    setInterval(function () { broadcast({ type: 'state', st: { mode: st.mode, cursor: st.cursor } }); }, 2000);
    window.addEventListener('resize', function () {
      cx = Math.min(cx, window.innerWidth - 10);
      cy = Math.min(cy, window.innerHeight - 10);
      placeCursor();
    });
    var seen = false;
    try { seen = sessionStorage.getItem('tvb.hint') === '1'; sessionStorage.setItem('tvb.hint', '1'); } catch (e) { /* ignore */ }
    if (!seen) toast('TV Browser · Red: menu · Green: videos · Blue: full screen · Yellow: home', 5000);
  }

  // Under the TV view no page field may keep focus (the TV opens its keyboard for a focused field on OK).
  // The site's search field takes focus by itself on results pages (autofocus, its own script).
  function pageUnfocus(t) {
    t = t || document.activeElement;
    if ((st.mode === 'tv' && tv && tv.el && !tv.el.contains(t) || tvCover) && isEditable(t)) { try { t.blur(); } catch (x) { /* ignore */ } }
  }
  window.addEventListener('focusin', function (e) { pageUnfocus(e.target); }, true);

  tvCoverEarly();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
