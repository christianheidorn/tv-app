// Draws invented posters as SVG pictures and builds the catalog.
(function () {
  var words1 = ['Quiet', 'Glass', 'Northern', 'Paper', 'Silver', 'Hidden', 'Last', 'Electric', 'Salt', 'Winter', 'Golden', 'Lost'];
  var words2 = ['Harbor', 'Mountain', 'Lights', 'Garden', 'Signal', 'River', 'Summer', 'Atlas', 'Orchard', 'Station', 'Tide', 'Compass'];
  var hues = [210, 15, 160, 280, 40, 330, 190, 95, 250, 0, 120, 60];
  function title(i) { return 'The ' + words1[i % 12] + ' ' + words2[(i * 5 + 3) % 12]; }
  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
  function pic(i, w, h) {
    var hue = hues[i % 12], t = title(i).split(' ');
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(' + hue + ',70%,55%)"/>' +
      '<stop offset="1" stop-color="hsl(' + ((hue + 60) % 360) + ',60%,18%)"/></linearGradient></defs>' +
      '<rect width="100%" height="100%" fill="url(#g)"/>' +
      '<circle cx="' + (w * 0.7) + '" cy="' + (h * 0.3) + '" r="' + (Math.min(w, h) * 0.22) + '" fill="rgba(255,255,255,.18)"/>' +
      '<text x="' + (w * 0.08) + '" y="' + (h * 0.72) + '" font-family="Georgia,serif" font-size="' + Math.round(Math.min(w, h) * 0.13) + '" fill="#fff">' + esc(t.slice(0, 2).join(' ')) + '</text>' +
      '<text x="' + (w * 0.08) + '" y="' + (h * 0.72 + Math.min(w, h) * 0.16) + '" font-family="Georgia,serif" font-size="' + Math.round(Math.min(w, h) * 0.13) + '" fill="#fff">' + esc(t.slice(2).join(' ')) + '</text></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  var main = document.getElementById('main');
  var q = (/[?&]q=([^&]*)/.exec(location.search) || [])[1];
  function h2(t) { var h = document.createElement('h2'); h.textContent = t; main.appendChild(h); }
  function link(i) { return 'catalog.html?title=' + i; }

  if (q) {
    q = decodeURIComponent(q.replace(/\+/g, ' ')).toLowerCase();
    h2('Results for "' + q + '"');
    var ul0 = document.createElement('ul'); ul0.className = 'posters';
    for (var r = 0; r < 48; r++) if (title(r).toLowerCase().indexOf(q) >= 0) {
      ul0.insertAdjacentHTML('beforeend', '<li><a href="' + link(r) + '"><img alt="' + title(r) + '" src="' + pic(r, 200, 300) + '"><span>' + title(r) + '</span></a></li>');
    }
    main.appendChild(ul0);
    return;
  }

  // 1. Slider with wide pictures, title only in alt.
  h2('Featured');
  var sl = document.createElement('div'); sl.className = 'slider';
  for (var i = 0; i < 4; i++) sl.insertAdjacentHTML('beforeend', '<a href="' + link(i) + '"><img alt="' + title(i) + '" src="' + pic(i, 640, 260) + '"></a>');
  main.appendChild(sl);

  // 2. Poster list: ul > li > a > img + span.
  h2('Popular now');
  var ul = document.createElement('ul'); ul.className = 'posters';
  for (i = 4; i < 20; i++) ul.insertAdjacentHTML('beforeend', '<li><a href="' + link(i) + '"><img src="' + pic(i, 200, 300) + '"><span>' + title(i) + '</span></a></li>');
  main.appendChild(ul);

  // 3. Cards: picture as CSS background, title next to the link.
  h2('New this week');
  var grid = document.createElement('div'); grid.className = 'grid';
  for (i = 20; i < 32; i++) {
    var c = document.createElement('div'); c.className = 'card';
    c.innerHTML = '<a class="thumb" href="' + link(i) + '"></a><div class="card-title">' + title(i) + '</div>';
    c.firstChild.style.backgroundImage = 'url("' + pic(i, 320, 180) + '")';
    grid.appendChild(c);
  }
  main.appendChild(grid);

  // 4. Lazy pictures: a 1x1 placeholder in src, the real picture in data-src.
  h2('Documentaries');
  var ul2 = document.createElement('ul'); ul2.className = 'posters';
  var blank = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  for (i = 32; i < 44; i++) ul2.insertAdjacentHTML('beforeend', '<li><a href="' + link(i) + '" title="' + title(i) + '"><img src="' + blank + '" data-src="' + pic(i, 200, 300) + '"></a></li>');
  main.appendChild(ul2);
})();
