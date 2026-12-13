/*
 * TV Browser portal (home screen). TizenBrew opens this page first.
 * Sites open as the main page (location.href), so sites that block
 * frames still load. ES5 for Tizen 3.0+.
 */
(function () {
  'use strict';

  var KEY = {
    LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009, ESC: 27,
    RED: 403, IME_DONE: 65376, IME_CANCEL: 65385
  };
  var STORE_KEY = 'tvb.bookmarks';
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

  function open(url) {
    url = normalizeUrl(url);
    if (!url) { toast('Type an address first'); return; }
    toast('Opening ' + shortLabel(url) + '…', 10000);
    location.href = url;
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

  function render() {
    var ul = $('bookmarks');
    ul.innerHTML = '';
    var list = load();
    list.forEach(function (b, i) {
      var li = document.createElement('li');
      li.className = 'focusable card';
      li.tabIndex = 0;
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
      e.textContent = 'No bookmarks yet. On a site, press Red and select "Save as bookmark".';
      ul.appendChild(e);
    }
  }

  function remove(index) {
    var list = load();
    var gone = list.splice(index, 1)[0];
    save(list);
    render();
    if (gone) toast('Deleted: ' + gone.title);
    var cards = $('bookmarks').querySelectorAll('.focusable');
    if (cards.length) cards[Math.min(index, cards.length - 1)].focus();
    else $('url-box').focus();
  }

  // A site sends ?add=<url>&title=<title> to save a bookmark, then goes back to the site.
  function handleAdd() {
    var q = location.search.replace(/^\?/, '').split('&'), p = {};
    q.forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i > 0) p[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' '));
    });
    if (!p.add || !/^https?:\/\//i.test(p.add)) return false;
    var list = load();
    var exists = list.some(function (b) { return b.url === p.add; });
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
      if (dir === KEY.LEFT) { if (b.right > r.left + 1) return; p = -dx; s = Math.abs(dy); }
      else if (dir === KEY.RIGHT) { if (b.left < r.right - 1) return; p = dx; s = Math.abs(dy); }
      else if (dir === KEY.UP) { if (b.bottom > r.top + 1) return; p = -dy; s = Math.abs(dx); }
      else { if (b.top < r.bottom - 1) return; p = dy; s = Math.abs(dx); }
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

    var el = document.activeElement;
    switch (k) {
      case KEY.LEFT: case KEY.RIGHT: case KEY.UP: case KEY.DOWN:
        e.preventDefault();
        moveFocus(k);
        break;
      case KEY.ENTER:
        e.preventDefault();
        if (el === $('url-box')) editUrl();
        else if (el && el.hasAttribute('data-index')) open(load()[+el.getAttribute('data-index')].url);
        break;
      case KEY.RED: case 112:   // 112 = F1 on a PC
        if (el && el.hasAttribute('data-index')) { e.preventDefault(); remove(+el.getAttribute('data-index')); }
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
      if (t.hasAttribute && t.hasAttribute('data-index')) { open(load()[+t.getAttribute('data-index')].url); return; }
      t = t.parentNode;
    }
  }

  function init() {
    if (handleAdd()) return;
    try {
      if (window.tizen && tizen.tvinputdevice) tizen.tvinputdevice.registerKey('ColorF0Red');
    } catch (e) { /* not available */ }
    render();
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    $('url-box').focus();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
