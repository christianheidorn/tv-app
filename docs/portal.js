/*
 * TV Browser portal (home screen). TizenBrew opens this page first.
 * Sites open as the main page (location.href), so sites that block
 * frames still load. ES5 for Tizen 3.0+.
 */
(function () {
  'use strict';

  var KEY = {
    LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009, ESC: 27,
    RED: 403, GREEN: 404, IME_DONE: 65376, IME_CANCEL: 65385
  };
  var STORE_KEY = 'tvb.bookmarks';
  var HIST_KEY = 'tvb.history';
  var HIST_MAX = 12;
  var DEFAULT_BOOKMARKS = [
    { title: 'Internet Archive', url: 'https://archive.org' },
    { title: 'Apple HLS test stream', url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8' }
  ];

  var $ = function (id) { return document.getElementById(id); };
  var toastTimer = null;

  function toast(msg, ms) {
    var t = $('toast');
    t.textContent = msg;
    t.className = 'show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = ''; }, ms || 3000);
  }

  function normalizeUrl(s) {
    s = (s || '').trim();
    if (!s) return '';
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
    return s;
  }

  function shortLabel(u) {
    var m = /^https?:\/\/([^\/?#]+)([^?#]*)/i.exec(u);
    if (!m) return u;
    return m[1] + (m[2].length > 40 ? '…' + m[2].slice(-40) : m[2]);
  }

  function open(url, title) {
    url = normalizeUrl(url);
    if (!url) { toast('Type an address first'); return; }
    addHistory(url, title);
    toast('Opening ' + shortLabel(url) + '…', 10000);
    location.href = url;
  }

  /* ---------- Recent sites ---------- */

  function sameUrl(a, b) { return a.replace(/#.*$/, '').replace(/\/$/, '') === b.replace(/#.*$/, '').replace(/\/$/, ''); }

  function loadHistory() {
    try {
      var h = JSON.parse(localStorage.getItem(HIST_KEY));
      if (h && typeof h.length === 'number') return h;
    } catch (e) { /* ignore */ }
    return [];
  }

  function saveHistory(list) {
    try { localStorage.setItem(HIST_KEY, JSON.stringify(list.slice(0, HIST_MAX))); } catch (e) { /* ignore */ }
  }

  // Puts the site at the top of the list. A known title is kept when no new title comes.
  function addHistory(url, title) {
    if (!/^https?:\/\//i.test(url)) return;
    var list = loadHistory(), old = null;
    for (var i = list.length - 1; i >= 0; i--) {
      if (sameUrl(list[i].url, url)) { old = list[i]; list.splice(i, 1); }
    }
    var t = (title || (old && old.title) || shortLabel(url)).slice(0, 80);
    list.unshift({ title: t, url: url, t: Date.now() });
    saveHistory(list);
  }

  // A site sends ?visit=<url>&title=<title> when you press Yellow (home).
  function handleVisit(p) {
    if (!p.visit) return;
    addHistory(p.visit, p.title);
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
  }

  /* ---------- Bookmarks ---------- */

  function load() {
    try {
      var b = JSON.parse(localStorage.getItem(STORE_KEY));
      if (b && typeof b.length === 'number') return b;
    } catch (e) { /* ignore */ }
    return DEFAULT_BOOKMARKS.slice();
  }

  function save(list) { localStorage.setItem(STORE_KEY, JSON.stringify(list)); }

  function renderList(ul, list, kind, emptyText) {
    ul.innerHTML = '';
    list.forEach(function (b, i) {
      var li = document.createElement('li');
      li.className = 'focusable card' + (kind === 'r' ? ' recent' : '');
      li.tabIndex = 0;
      li.setAttribute('data-kind', kind);
      li.setAttribute('data-index', i);
      var s = document.createElement('strong');
      s.textContent = b.title;
      var u = document.createElement('span');
      u.textContent = shortLabel(b.url);
      li.appendChild(s);
      li.appendChild(u);
      ul.appendChild(li);
    });
    if (!list.length) {
      var e = document.createElement('li');
      e.className = 'empty';
      e.textContent = emptyText;
      ul.appendChild(e);
    }
  }

  function render() {
    renderList($('recent'), loadHistory(), 'r', 'The sites that you open show here.');
    renderList($('bookmarks'), load(), 'b', 'No bookmarks yet. On a site, press Red and select "Save as bookmark".');
  }

  function entryOf(el) {
    if (!el || !el.hasAttribute || !el.hasAttribute('data-index')) return null;
    var kind = el.getAttribute('data-kind'), i = +el.getAttribute('data-index');
    var list = kind === 'r' ? loadHistory() : load();
    return list[i] ? { kind: kind, index: i, item: list[i] } : null;
  }

  // The fixed key legend covers the bottom of the screen: keep the focused element above it.
  document.addEventListener('focus', function (e) {
    var el = e.target, lg = $('legend');
    if (!el || !el.getBoundingClientRect || !lg) return;
    var r = el.getBoundingClientRect(), limit = window.innerHeight - lg.offsetHeight - 16;
    if (r.bottom > limit) window.scrollBy(0, r.bottom - limit);
  }, true);

  function focusIn(ul, index) {
    var cards = ul.querySelectorAll('.focusable');
    if (cards.length) cards[Math.min(index, cards.length - 1)].focus();
    else $('url-box').focus();
  }

  function remove(en) {
    var list = en.kind === 'r' ? loadHistory() : load();
    var gone = list.splice(en.index, 1)[0];
    if (en.kind === 'r') saveHistory(list); else save(list);
    render();
    if (gone) toast((en.kind === 'r' ? 'Removed from recent sites: ' : 'Deleted: ') + gone.title);
    focusIn($(en.kind === 'r' ? 'recent' : 'bookmarks'), en.index);
  }

  function bookmark(en) {
    var list = load();
    var exists = list.some(function (b) { return sameUrl(b.url, en.item.url); });
    if (exists) { toast('This site is already a bookmark'); return; }
    list.push({ title: en.item.title, url: en.item.url });
    save(list);
    render();
    toast('Bookmark saved: ' + en.item.title);
    focusIn($('recent'), en.index);
  }

  function params() {
    var q = location.search.replace(/^\?/, '').split('&'), p = {};
    q.forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i > 0) {
        try { p[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' ')); } catch (e) { /* bad value */ }
      }
    });
    return p;
  }

  // A site sends ?add=<url>&title=<title> to save a bookmark, then goes back to the site.
  function handleAdd(p) {
    if (!p.add || !/^https?:\/\//i.test(p.add)) return false;
    var list = load();
    var exists = list.some(function (b) { return sameUrl(b.url, p.add); });
    if (!exists) {
      list.push({ title: (p.title || shortLabel(p.add)).slice(0, 80), url: p.add });
      save(list);
    }
    document.body.innerHTML = '<main><h1>' + (exists ? 'Bookmark already saved' : 'Bookmark saved') +
      '</h1><p class="hint">Going back to the site…</p></main>';
    setTimeout(function () { location.replace(p.add); }, 900);
    return true;
  }

  /* ---------- Focus ---------- */

  function focusables() {
    return Array.prototype.slice.call(document.querySelectorAll('.focusable'));
  }

  function moveFocus(dir) {
    var items = focusables(), cur = document.activeElement;
    if (items.indexOf(cur) < 0) { if (items[0]) items[0].focus(); return; }
    var r = cur.getBoundingClientRect();
    var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    var best = null, bestScore = Infinity;
    items.forEach(function (el) {
      if (el === cur) return;
      var b = el.getBoundingClientRect();
      var dx = b.left + b.width / 2 - cx, dy = b.top + b.height / 2 - cy, p, s;
      // Side distance = gap between the two elements (0 when they overlap),
      // so a wide element (the address field) reaches the nearest row first.
      var gapX = Math.max(0, b.left - r.right, r.left - b.right);
      var gapY = Math.max(0, b.top - r.bottom, r.top - b.bottom);
      if (dir === KEY.LEFT) { if (b.right > r.left + 1) return; p = -dx; s = gapY; }
      else if (dir === KEY.RIGHT) { if (b.left < r.right - 1) return; p = dx; s = gapY; }
      else if (dir === KEY.UP) { if (b.bottom > r.top + 1) return; p = -dy; s = gapX; }
      else { if (b.top < r.bottom - 1) return; p = dy; s = gapX; }
      s += Math.abs(dir === KEY.UP || dir === KEY.DOWN ? dx : dy) / 10;   // tie-break: nearer center
      var score = p + s * 2;
      if (score < bestScore) { bestScore = score; best = el; }
    });
    if (best) {
      best.focus();
      try { best.scrollIntoView({ block: 'nearest' }); } catch (e) { best.scrollIntoView(false); }
    }
  }

  /* ---------- Keys ---------- */

  function editUrl() {
    var input = $('url');
    input.focus();
    try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) { /* ignore */ }
  }

  function onKey(e) {
    var k = e.keyCode;
    var input = $('url');

    if (document.activeElement === input) {
      if (k === KEY.IME_DONE || k === KEY.ENTER) {
        e.preventDefault();
        input.blur();
        $('url-box').focus();
        if (input.value.trim()) open(input.value);
      } else if (k === KEY.IME_CANCEL || k === KEY.BACK || k === KEY.ESC) {
        e.preventDefault();
        input.blur();
        $('url-box').focus();
      } else if (k === KEY.UP || k === KEY.DOWN) {
        e.preventDefault();
        input.blur();
        $('url-box').focus();
        moveFocus(k);
      }
      return;
    }

    var el = document.activeElement, en;
    switch (k) {
      case KEY.LEFT: case KEY.RIGHT: case KEY.UP: case KEY.DOWN:
        e.preventDefault();
        moveFocus(k);
        break;
      case KEY.ENTER:
        e.preventDefault();
        if (el === $('url-box')) editUrl();
        else if ((en = entryOf(el))) open(en.item.url, en.item.title);
        break;
      case KEY.RED: case 112:   // 112 = F1 on a PC
        if ((en = entryOf(el))) { e.preventDefault(); remove(en); }
        break;
      case KEY.GREEN: case 113: // 113 = F2 on a PC
        if ((en = entryOf(el)) && en.kind === 'r') { e.preventDefault(); bookmark(en); }
        break;
      case KEY.BACK: case KEY.ESC:
        e.preventDefault();   // this is the start page: nothing to go back to
        break;
    }
  }

  function onClick(e) {
    var t = e.target;
    while (t && t !== document.body) {
      if (t.id === 'url-box') { editUrl(); return; }
      var en = entryOf(t);
      if (en) { open(en.item.url, en.item.title); return; }
      t = t.parentNode;
    }
  }

  function init() {
    var p = params();
    if (handleAdd(p)) return;
    handleVisit(p);
    try {
      if (window.tizen && tizen.tvinputdevice) {
        tizen.tvinputdevice.registerKey('ColorF0Red');
        tizen.tvinputdevice.registerKey('ColorF1Green');
      }
    } catch (e) { /* not available */ }
    render();
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    $('url-box').focus();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
