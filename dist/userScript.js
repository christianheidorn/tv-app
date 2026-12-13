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
  var st = { mode: 'none', cursor: true };   // mode: none | menu | videos | fs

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

  function fireMouse(el, type, x, y) {
    if (!el) return;
    var ev;
    try {
      ev = new MouseEvent(type, { bubbles: true, cancelable: true, view: window,
        clientX: x, clientY: y, button: 0, buttons: type === 'mousedown' ? 1 : 0 });
    } catch (e) {
      ev = document.createEvent('MouseEvents');
      ev.initMouseEvent(type, true, true, window, 1, x, y, x, y, false, false, false, false, 0, null);
    }
    el.dispatchEvent(ev);
  }

  function firePointer(el, type, x, y) {
    if (!el || typeof window.PointerEvent !== 'function') return;
    try {
      el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, view: window,
        clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', isPrimary: true,
        button: 0, buttons: type === 'pointerdown' ? 1 : 0 }));
    } catch (e) { /* ignore */ }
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

  var hoverEl = null;
  function hoverAt(x, y) {
    var t = document.elementFromPoint(x, y);
    if (!t) return;
    if (isFrameEl(t)) {
      var p = localPoint(t, x, y);
      post(t.contentWindow, { type: 'hover', x: p.x, y: p.y });
      return;
    }
    if (t !== hoverEl) {
      if (hoverEl) { fireMouse(hoverEl, 'mouseout', x, y); firePointer(hoverEl, 'pointerout', x, y); }
      fireMouse(t, 'mouseover', x, y);
      firePointer(t, 'pointerover', x, y);
      hoverEl = t;
    }
    fireMouse(t, 'mousemove', x, y);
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
    if (!toastEl) { toastEl = mk('div', S.toast); document.documentElement.appendChild(toastEl); }
    toastEl.textContent = text;
    css(toastEl, { opacity: '1' });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { css(toastEl, { opacity: '0' }); }, ms || 3000);
  }

  function setMode(mode) {
    st.mode = mode;
    if (cursorEl) css(cursorEl, { display: mode === 'fs' || !st.cursor ? 'none' : 'block', transform: 'none' });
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

  function goPortal() { location.href = PORTAL_URL; }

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
    for (var i = 0; i < items.length; i++) {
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
      { label: 'Find videos  (Green)', act: openVideos },
      { label: 'Video full screen  (Blue)', act: function () { closePanel(); fsMain(); } },
      { label: 'Save as bookmark', act: saveBookmark },
      { label: 'Go back', act: function () { closePanel(); goBack(); } },
      { label: 'Reload page', act: function () { location.reload(); } },
      { label: 'Cursor: ' + (st.cursor ? 'on' : 'off') + '  (switch)', act: function () { closePanel(); toggleCursor(); } },
      { label: 'Close menu', act: function () { closePanel(); } }
    ], 'Arrows: select · OK: run · Back: close');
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
    if (st.mode === 'menu' || st.mode === 'videos') { panelKey(k); return; }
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
      // The portal handles its own keys. Stop the capture handlers.
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUpPress, true);
      window.removeEventListener('keypress', onKeyUpPress, true);
      return;
    }
    try { st.cursor = localStorage.getItem('tvb.cursor') !== '0'; } catch (e) { st.cursor = true; }
    cursorEl = mk('div', S.cursor);
    document.documentElement.appendChild(cursorEl);
    cx = Math.round(window.innerWidth / 2);
    cy = Math.round(window.innerHeight / 2);
    placeCursor();
    setMode('none');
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

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
