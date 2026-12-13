/*
 * TV Browser - a Tizen web app for Samsung TVs.
 * Open any site, find the video streams on it, and play them full screen.
 * Written in ES5 so that it runs on older Tizen TVs (Tizen 3.0, 2017+).
 */
(function () {
  'use strict';

  var KEY = {
    LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13,
    BACK: 10009, ESC: 27,
    PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, FF: 417, RW: 412,
    RED: 403, GREEN: 404,
    IME_DONE: 65376, IME_CANCEL: 65385
  };

  var VIDEO_EXT = /\.(m3u8|mpd|mp4|webm|m4v|mov)(\?|#|$)/i;
  var STORE_KEY = 'tvb.bookmarks';
  var DEFAULT_BOOKMARKS = [
    { title: 'Apple HLS test stream', url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8' },
    { title: 'Internet Archive', url: 'https://archive.org' }
  ];

  var isTizen = typeof window.tizen !== 'undefined';
  var $ = function (id) { return document.getElementById(id); };

  var viewStack = ['home'];
  var lastFocus = {};
  var resultsHistory = [];   // stack of { source, items } for nested scans
  var browseUrl = '';
  var osdTimer = null;
  var toastTimer = null;

  /* ---------- Helpers ---------- */

  function toast(msg, ms) {
    var t = $('toast');
    t.textContent = msg;
    t.className = 'show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = ''; }, ms || 3500);
  }

  function normalizeUrl(s) {
    s = (s || '').trim();
    if (!s) return '';
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
    return s;
  }

  function isVideoUrl(u) { return VIDEO_EXT.test(u); }

  function shortLabel(u) {
    try {
      var p = new URL(u);
      var path = p.pathname.length > 60 ? '…' + p.pathname.slice(-60) : p.pathname;
      return p.hostname + path;
    } catch (e) { return u; }
  }

  function fmtTime(s) {
    if (s === Infinity) return 'LIVE';
    if (!isFinite(s)) return '--:--';
    s = Math.max(0, Math.floor(s));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    var mm = (h && m < 10 ? '0' : '') + m, ss = (sec < 10 ? '0' : '') + sec;
    return (h ? h + ':' : '') + mm + ':' + ss;
  }

  function scrollIntoViewSafe(el) {
    try { el.scrollIntoView({ block: 'nearest' }); } catch (e) { el.scrollIntoView(false); }
  }

  function registerKeys() {
    if (!isTizen || !tizen.tvinputdevice) return;
    ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop',
     'MediaFastForward', 'MediaRewind', 'ColorF0Red', 'ColorF1Green'].forEach(function (k) {
      try { tizen.tvinputdevice.registerKey(k); } catch (e) { /* key not on this model */ }
    });
  }

  function exitApp() {
    if (isTizen) {
      try { tizen.application.getCurrentApplication().exit(); return; } catch (e) { /* fall through */ }
    }
    toast('Exit app (only on the TV)');
  }

  /* ---------- Views and focus ---------- */

  function current() { return viewStack[viewStack.length - 1]; }

  function render() {
    var name = current();
    Array.prototype.forEach.call(document.querySelectorAll('.view'), function (v) {
      v.className = v.id === name ? 'view active' : 'view';
    });
    var target = lastFocus[name];
    if (!target || !document.body.contains(target) || target.offsetParent === null) target = focusables()[0];
    if (target) target.focus();
  }

  function show(name) {
    if (document.activeElement && document.activeElement !== document.body) lastFocus[current()] = document.activeElement;
    if (current() !== name) viewStack.push(name);
    render();
  }

  function goBack() {
    var name = current();
    if (name === 'player') stopPlayer();
    if (name === 'browse') { $('frame').src = 'about:blank'; browseUrl = ''; }
    if (name === 'results' && resultsHistory.length > 1) {
      resultsHistory.pop();
      renderResults();
      return;
    }
    if (name === 'results') resultsHistory = [];
    if (viewStack.length > 1) {
      viewStack.pop();
      render();
    } else {
      exitApp();
    }
  }

  function focusables() {
    return Array.prototype.filter.call(
      document.querySelectorAll('.view.active .focusable'),
      function (el) { return el.offsetParent !== null; }
    );
  }

  // Simple spatial navigation: pick the nearest element in the arrow direction.
  function moveFocus(dir) {
    var items = focusables();
    var cur = document.activeElement;
    if (items.indexOf(cur) < 0) { if (items[0]) items[0].focus(); return; }
    var r = cur.getBoundingClientRect();
    var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    var best = null, bestScore = Infinity;
    items.forEach(function (el) {
      if (el === cur) return;
      var b = el.getBoundingClientRect();
      var dx = b.left + b.width / 2 - cx, dy = b.top + b.height / 2 - cy;
      var primary, secondary;
      if (dir === KEY.LEFT)       { if (b.right > r.left + 1) return;  primary = -dx; secondary = Math.abs(dy); }
      else if (dir === KEY.RIGHT) { if (b.left < r.right - 1) return;  primary = dx;  secondary = Math.abs(dy); }
      else if (dir === KEY.UP)    { if (b.bottom > r.top + 1) return;  primary = -dy; secondary = Math.abs(dx); }
      else                        { if (b.top < r.bottom - 1) return;  primary = dy;  secondary = Math.abs(dx); }
      var score = primary + secondary * 2;
      if (score < bestScore) { bestScore = score; best = el; }
    });
    if (best) { best.focus(); scrollIntoViewSafe(best); }
  }

  /* ---------- Bookmarks ---------- */

  function loadBookmarks() {
    try {
      var b = JSON.parse(localStorage.getItem(STORE_KEY));
      if (b && b.length !== undefined) return b;
    } catch (e) { /* ignore */ }
    return DEFAULT_BOOKMARKS.slice();
  }

  function saveBookmarks(list) { localStorage.setItem(STORE_KEY, JSON.stringify(list)); }

  function renderBookmarks() {
    var ul = $('bookmarks');
    ul.innerHTML = '';
    loadBookmarks().forEach(function (b, i) {
      var li = document.createElement('li');
      li.className = 'focusable card';
      li.tabIndex = 0;
      li.setAttribute('data-action', 'bookmark');
      li.setAttribute('data-index', i);
      li.innerHTML = '<strong></strong><span></span>';
      li.firstChild.textContent = b.title;
      li.lastChild.textContent = shortLabel(b.url);
      ul.appendChild(li);
    });
    if (!ul.children.length) {
      var empty = document.createElement('li');
      empty.className = 'hint';
      empty.textContent = 'No bookmarks yet. Type an address and select "Save bookmark".';
      ul.appendChild(empty);
    }
  }

  function addBookmark(url) {
    var list = loadBookmarks();
    for (var i = 0; i < list.length; i++) if (list[i].url === url) { toast('Bookmark already exists'); return; }
    list.push({ title: shortLabel(url).split('/')[0], url: url });
    saveBookmarks(list);
    renderBookmarks();
    toast('Bookmark saved');
  }

  function deleteBookmark(index) {
    var list = loadBookmarks();
    var removed = list.splice(index, 1)[0];
    saveBookmarks(list);
    renderBookmarks();
    if (removed) toast('Deleted: ' + removed.title);
    var cards = $('bookmarks').querySelectorAll('.focusable');
    if (cards.length) cards[Math.min(index, cards.length - 1)].focus();
    else $('url-box').focus();
  }

  /* ---------- Browse ---------- */

  function browse(url) {
    browseUrl = url;
    $('browse-url').textContent = shortLabel(url);
    $('frame').src = url;
    lastFocus.browse = null;
    show('browse');
    toast('Some sites block display in apps. If the page stays empty, use "Open in TV browser".', 6000);
  }

  function openExternal(url) {
    if (isTizen) {
      try {
        var ctrl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view', url);
        tizen.application.launchAppControl(ctrl, null, function () {}, function (e) {
          toast('Cannot open the TV browser: ' + e.message);
        });
        return;
      } catch (e) { toast('Cannot open the TV browser: ' + e.message); return; }
    }
    window.open(url, '_blank');
  }

  /* ---------- Video finder ---------- */

  function httpGet(url, cb) {
    var x = new XMLHttpRequest();
    x.open('GET', url, true);
    x.timeout = 15000;
    x.onload = function () {
      if (x.status >= 200 && x.status < 400) cb(null, x.responseText, x.responseURL || url);
      else cb(new Error('The site answered with HTTP ' + x.status));
    };
    x.onerror = function () { cb(new Error('Network error, or the site blocked the request')); };
    x.ontimeout = function () { cb(new Error('The site did not answer in time')); };
    x.send();
  }

  function extractVideos(html, base) {
    var seen = {}, out = [];
    function add(raw, kind) {
      var u;
      try { u = new URL(raw.replace(/&amp;/g, '&').trim(), base).href; } catch (e) { return; }
      if (!/^https?:/i.test(u) || seen[u]) return;
      seen[u] = true;
      if (kind !== 'embed') {
        var m = VIDEO_EXT.exec(u);
        var ext = m ? m[1].toLowerCase() : '';
        kind = ext === 'm3u8' ? 'HLS stream' : ext === 'mpd' ? 'DASH stream' : 'Video file';
      }
      out.push({ url: u, kind: kind });
    }
    var m;
    var text = html.replace(/\\\//g, '/');   // un-escape JSON "https:\/\/..."

    // 1. Absolute video URLs anywhere in the page (also inside scripts and JSON)
    var reAbs = /https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mpd|mp4|webm|m4v|mov)(?:\?[^\s"'<>\\]*)?(?=[\s"'<>\\]|$)/gi;
    while ((m = reAbs.exec(text))) add(m[0], 'video');

    // 2. <video src> and <source src>
    var reTag = /<(?:video|source)\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi;
    while ((m = reTag.exec(text))) add(m[1], 'video');

    // 3. Player configs: file: "...", hls: "...", src: "..."
    var reCfg = /["']?(?:file|src|source|hls|url|stream)["']?\s*[:=]\s*["']([^"']+\.(?:m3u8|mpd|mp4|webm)[^"']*)["']/gi;
    while ((m = reCfg.exec(text))) add(m[1], 'video');

    // 4. Open Graph video
    var reOg = /<meta\b[^>]*property\s*=\s*["']og:video(?::url|:secure_url)?["'][^>]*content\s*=\s*["']([^"']+)["']/gi;
    while ((m = reOg.exec(text))) add(m[1], isVideoUrl(m[1]) ? 'video' : 'embed');

    // 5. Embedded players (iframes) - can be scanned one level deeper
    var reFrame = /<iframe\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi;
    while ((m = reFrame.exec(text))) add(m[1], 'embed');

    // Streams first, then files, then embedded pages
    var order = { 'HLS stream': 0, 'DASH stream': 1, 'Video file': 2, 'embed': 3 };
    out.sort(function (a, b) { return order[a.kind] - order[b.kind]; });
    return out;
  }

  function scan(url) {
    if (!url) { toast('Type an address first'); return; }
    if (isVideoUrl(url)) { play(url); return; }
    toast('Searching for videos…', 15000);
    httpGet(url, function (err, html, finalUrl) {
      if (err) { toast(err.message + '. Try "Open page" or "Open in TV browser".', 6000); return; }
      var items = extractVideos(html, finalUrl);
      toast(items.length ? items.length + ' result(s) found' : 'No videos found on this page', 3000);
      if (!items.length) return;
      resultsHistory.push({ source: finalUrl, items: items });
      lastFocus.results = null;
      if (current() === 'results') renderResults(); else { renderResults(); show('results'); }
    });
  }

  function renderResults() {
    var entry = resultsHistory[resultsHistory.length - 1];
    if (!entry) return;
    $('results-source').textContent = 'Source: ' + shortLabel(entry.source);
    var ul = $('result-list');
    ul.innerHTML = '';
    entry.items.forEach(function (it, i) {
      var li = document.createElement('li');
      li.className = 'focusable row';
      li.tabIndex = 0;
      li.setAttribute('data-action', 'result');
      li.setAttribute('data-index', i);
      li.innerHTML = '<span class="badge"></span><span class="u"></span>';
      li.firstChild.textContent = it.kind === 'embed' ? 'Embedded player → scan' : it.kind;
      li.lastChild.textContent = shortLabel(it.url);
      ul.appendChild(li);
    });
    if (current() === 'results') { var f = ul.querySelector('.focusable'); if (f) f.focus(); }
  }

  /* ---------- Player ---------- */

  function play(url, title) {
    var v = $('video');
    $('player-msg').textContent = '';
    $('osd-title').textContent = title || shortLabel(url);
    v.src = url;
    v.load();
    var p = v.play();
    if (p && p.catch) p.catch(function () { /* errors are shown by the error event */ });
    show('player');
    showOsd();
  }

  function stopPlayer() {
    var v = $('video');
    v.pause();
    v.removeAttribute('src');
    v.load();
    $('player-msg').textContent = '';
  }

  function seek(s) {
    var v = $('video');
    if (!isFinite(v.duration)) { toast('Live stream: seeking is not possible', 2000); return; }
    v.currentTime = Math.max(0, Math.min(v.duration - 1, v.currentTime + s));
  }

  function showOsd() {
    var osd = $('osd');
    osd.className = 'show';
    clearTimeout(osdTimer);
    osdTimer = setTimeout(function () { if (!$('video').paused) osd.className = ''; }, 4000);
  }

  function updateOsd() {
    var v = $('video');
    var d = v.duration;
    $('osd-time').textContent = fmtTime(v.currentTime) + ' / ' + fmtTime(d);
    $('progress-fill').style.width = isFinite(d) && d > 0 ? (v.currentTime / d * 100) + '%' : (d === Infinity ? '100%' : '0');
  }

  function setupPlayer() {
    var v = $('video');
    v.addEventListener('timeupdate', updateOsd);
    v.addEventListener('durationchange', updateOsd);
    v.addEventListener('pause', showOsd);
    v.addEventListener('waiting', function () { $('player-msg').textContent = 'Loading…'; });
    v.addEventListener('playing', function () { $('player-msg').textContent = ''; showOsd(); });
    v.addEventListener('error', function () {
      if (current() !== 'player' || !v.getAttribute('src')) return;
      $('player-msg').textContent = 'This video cannot play here. It may use DRM, ' +
        'need a login cookie, or need a special header. Press Back and try "Open in TV browser".';
    });
  }

  function playerKey(e) {
    var v = $('video'), k = e.keyCode;
    switch (k) {
      case KEY.ENTER: case KEY.PLAYPAUSE:
        if (v.paused) v.play(); else v.pause(); break;
      case KEY.PLAY: v.play(); break;
      case KEY.PAUSE: v.pause(); break;
      case KEY.LEFT: case KEY.RW: seek(-10); break;
      case KEY.RIGHT: case KEY.FF: seek(10); break;
      case KEY.UP: seek(60); break;
      case KEY.DOWN: seek(-60); break;
      case KEY.BACK: case KEY.ESC: case KEY.STOP: goBack(); return e.preventDefault();
      default: return;
    }
    e.preventDefault();
    showOsd();
  }

  /* ---------- Actions ---------- */

  function urlValue() { return normalizeUrl($('url').value); }

  function activate(el) {
    if (!el) return;
    var action = el.getAttribute('data-action');
    var url = urlValue();
    switch (action) {
      case 'browse':
        if (!url) return toast('Type an address first');
        if (isVideoUrl(url)) return play(url);
        return browse(url);
      case 'scan': return scan(url);
      case 'play':
        if (!url) return toast('Type an address first');
        return play(url);
      case 'external':
        if (!url) return toast('Type an address first');
        return openExternal(url);
      case 'save':
        if (!url) return toast('Type an address first');
        return addBookmark(url);
      case 'bookmark': {
        var b = loadBookmarks()[+el.getAttribute('data-index')];
        if (!b) return;
        $('url').value = b.url;
        if (isVideoUrl(b.url)) return play(b.url, b.title);
        var first = document.querySelector('#home .actions .focusable');
        if (first) first.focus();
        return toast('Select what to do with "' + b.title + '"');
      }
      case 'back': return goBack();
      case 'scan-current': return scan(browseUrl);
      case 'external-current': return openExternal(browseUrl);
      case 'enter-frame':
        $('frame').focus();
        return toast('You now control the page. If Back does not return, press the Home key and reopen the app.', 6000);
      case 'result': {
        var entry = resultsHistory[resultsHistory.length - 1];
        var it = entry && entry.items[+el.getAttribute('data-index')];
        if (!it) return;
        if (it.kind === 'embed') return scan(it.url);
        return play(it.url);
      }
    }
  }

  function startEditingUrl() {
    var input = $('url');
    input.focus();
    try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) { /* ignore */ }
  }

  function stopEditingUrl() {
    $('url').blur();
    $('url-box').focus();
  }

  /* ---------- Input ---------- */

  function onKeyDown(e) {
    var k = e.keyCode;
    var view = current();

    if (view === 'player') return playerKey(e);

    // While the on-screen keyboard is open, only handle "done" keys
    if (document.activeElement === $('url')) {
      if (k === KEY.IME_DONE || k === KEY.ENTER) {
        e.preventDefault();
        stopEditingUrl();
        var first = document.querySelector('#home .actions .focusable');
        if (first && $('url').value) first.focus();
      } else if (k === KEY.IME_CANCEL || k === KEY.BACK || k === KEY.ESC) {
        e.preventDefault();
        stopEditingUrl();
      } else if (k === KEY.UP || k === KEY.DOWN) {
        e.preventDefault();
        stopEditingUrl();
        moveFocus(k);
      }
      return;
    }

    switch (k) {
      case KEY.LEFT: case KEY.RIGHT: case KEY.UP: case KEY.DOWN:
        e.preventDefault();
        moveFocus(k);
        break;
      case KEY.ENTER:
        e.preventDefault();
        if (document.activeElement === $('url-box')) startEditingUrl();
        else activate(document.activeElement);
        break;
      case KEY.BACK: case KEY.ESC:
        e.preventDefault();
        goBack();
        break;
      case KEY.RED:
        if (view === 'home' && document.activeElement.getAttribute('data-action') === 'bookmark') {
          e.preventDefault();
          deleteBookmark(+document.activeElement.getAttribute('data-index'));
        }
        break;
      case KEY.GREEN:
        if (view === 'browse') { e.preventDefault(); scan(browseUrl); }
        break;
    }
  }

  function onClick(e) {
    // Mouse and touch support (useful with a USB mouse and for testing on a PC)
    var el = e.target.closest ? e.target.closest('[data-action], #url-box') : null;
    if (!el) return;
    if (el.id === 'url-box') { startEditingUrl(); return; }
    activate(el);
  }

  /* ---------- Start ---------- */

  function init() {
    registerKeys();
    renderBookmarks();
    setupPlayer();
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('click', onClick);
    // If the iframe has focus and the window gets it back, restore app focus
    window.addEventListener('focus', function () {
      if (document.activeElement === $('frame') || document.activeElement === document.body) render();
    });
    render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
