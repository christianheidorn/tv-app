"""Test site for the TV view site layout: an invented media site with the markup
of the real sites (ul.navbar-nav with dropdown-menu, div.contentList with
div.cflip cards, ul.pagination with data-p, search at /search/<term>).

    python3 test/media_site.py 8083

Routes: /  /movies/<genre>  /series/<genre>  /top  /search/<term>
        /watch/<id>/<slug>  (a series when id is a multiple of 3: seasons and episodes)
        /watch/<id>/<slug>/season/<s>/episode/<e>
Media pages with a video use a JW Player-like video.jw-video. All media pages
show similar titles. Lists have 24 cards per page and take ?page=N.
/poster/<id>.svg draws a poster, /t/p/w<size>/<id>.jpg an episode picture of that width.
/dist/ and /test/ serve the project files (the module script, the test clip).
"""
import html, http.server, os, re, sys, urllib.parse

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
W1 = ['Quiet', 'Glass', 'Northern', 'Paper', 'Silver', 'Hidden', 'Last', 'Electric', 'Salt', 'Winter', 'Golden', 'Lost']
W2 = ['Harbor', 'Mountain', 'Lights', 'Garden', 'Signal', 'River', 'Summer', 'Atlas', 'Orchard', 'Station', 'Tide', 'Compass']
MOVIES = ['action', 'comedy', 'drama', 'horror', 'sci-fi', 'documentary']
SERIES = ['crime', 'fantasy', 'reality']
PER_PAGE = 24


def title(i):
    return 'The %s %s' % (W1[i % 12], W2[(i * 5 + 3 + i // 12) % 12])


GENRES = ['Action', 'Animation', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'History', 'Music', 'Mystery',
          'News', 'Reality', 'Romance', 'Sci-Fi & Fantasy', 'Soap', 'Talk', 'War', 'Western']


def genre(i):
    return GENRES[(i * 7) % len(GENRES)]


def year(i):
    return 1984 + (i * 7) % 41


def rating(i):
    return '%.1f' % (5 + (i * 37 % 45) / 10)


def ids(kind):
    seed = sum(map(ord, kind))
    return [(seed * 13 + n * 17) % 400 for n in range(100 if kind != 'top' else 60)]


def poster(i):
    hue = (i * 47) % 360
    return ('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600">'
            '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(%d,70%%,55%%)"/>'
            '<stop offset="1" stop-color="hsl(%d,60%%,16%%)"/></linearGradient></defs>'
            '<rect width="400" height="600" fill="url(#g)"/>'
            '<circle cx="%d" cy="%d" r="%d" fill="rgba(255,255,255,.18)"/>'
            '<rect x="40" y="430" width="%d" height="16" rx="8" fill="rgba(255,255,255,.35)"/></svg>'
            % (hue, (hue + 70) % 360, 120 + i % 160, 120 + i % 220, 50 + i % 60, 140 + i % 180))


def slug(i):
    return title(i).lower().replace(' ', '-')


def is_series(i):
    return i % 3 == 0


EPISODE_WORDS = ['Pilot', 'Arrival', 'The Map', 'Low Tide', 'Signals', 'Crossing', 'Old Friends', 'The Storm', 'Return', 'Finale']


def still(i, width):
    # Labeled with the requested width (like TMDB's w45, w300), so the screenshots show which size loaded.
    hue = (i * 29) % 360
    return ('<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 640 360">'
            % (width, width * 9 // 16) +
            '<rect width="640" height="360" fill="hsl(%d,45%%,30%%)" opacity=".9"/>'
            '<rect y="240" width="640" height="120" fill="hsl(%d,40%%,18%%)"/>'
            '<circle cx="%d" cy="130" r="%d" fill="hsl(%d,80%%,70%%)" opacity=".7"/>'
            '<text x="24" y="70" font-size="56" font-family="sans-serif" fill="#fff">w%d</text></svg>'
            % (hue, (hue + 40) % 360, 120 + i * 37 % 400, 30 + i % 50, (hue + 180) % 360, width))


def card(i):
    return ('<div class="cflip" data-href="/watch/%d/%s"><div class="cflip-inner"><div class="cardthumb">'
            '<img src="/poster/%d.svg" alt="">'
            '<div class="card-badge top"><span>%d</span></div>'
            '<div class="card-badge bottom">%s</div></div>'
            '<div class="card-footer">%s</div></div></div>' % (i, slug(i), i, year(i), rating(i), html.escape(title(i))))


def content_list(items, cls='contentList'):
    return '<div class="%s">%s</div>' % (cls, ''.join(card(i) for i in items))


def pagination(page, pages):
    if pages < 2:
        return ''
    li = ['<li class="page-item%s" data-p="%d"><span class="page-link">&laquo;</span></li>' % (' disabled' if page == 1 else '', max(1, page - 1))]
    for p in range(1, pages + 1):
        li.append('<li class="page-item%s" data-p="%d"><span class="page-link">%d</span></li>' % (' active' if p == page else '', p, p))
    li.append('<li class="page-item%s" data-p="%d"><span class="page-link">&raquo;</span></li>' % (' disabled' if page == pages else '', min(pages, page + 1)))
    return '<ul class="pagination">%s</ul>' % ''.join(li)


def navbar(path):
    def link(href, label):
        return '<a class="nav-link%s" href="%s">%s</a>' % (' active' if path == href else '', href, label)
    movies = ''.join(link('/movies/' + g, g.title()) for g in MOVIES)
    series = ''.join(link('/series/' + g, g.title()) for g in SERIES)
    return ('<nav class="navbar"><a class="navbar-brand" href="/">CineShelf</a><ul class="navbar-nav">'
            '<li class="nav-item">%s</li>'
            '<li class="nav-item dropdown"><a class="nav-link dropdown-toggle" href="#">Movies</a><div class="dropdown-menu">%s</div></li>'
            '<li class="nav-item dropdown"><a class="nav-link dropdown-toggle" href="/series/all">Series</a><div class="dropdown-menu">%s</div></li>'
            '<li class="nav-item">%s</li><li class="nav-item dropdown"><a class="nav-link dropdown-toggle" href="#">'
            '<i class="fa fa-list"></i> My Lists <span class="badge">3</span></a><div class="dropdown-menu">'
            '<a class="nav-link" href="/mylists/watchlist">Watchlist</a><a class="nav-link" href="/mylists/seen">Seen</a></div></li></ul>'
            '<form class="search" onsubmit="location.href=\'/search/\'+encodeURIComponent(this.q.value);return false">'
            '<input name="q" placeholder="Search"%s></form></nav>'
            % (link('/', 'Home'), movies, series, link('/top', 'Top rated'), ' autofocus' if path.startswith('/search/') else ''))


CSS = '''body{margin:0;font:14px sans-serif;background:#f4f4f4}
.navbar{display:flex;align-items:center;gap:16px;background:#222;padding:8px 16px}
.navbar a{color:#ddd;text-decoration:none}.navbar-brand{font-weight:bold;color:#fff!important}
.navbar-nav{display:flex;list-style:none;margin:0;padding:0;gap:4px}.nav-item{position:relative}
.nav-item>.nav-link{display:block;padding:6px 10px}.nav-link.active{color:#fff;font-weight:bold}
.dropdown-menu{display:none;position:absolute;top:100%;left:0;background:#333;padding:6px 0;min-width:140px;z-index:5}
.dropdown:hover .dropdown-menu{display:block}.dropdown-menu .nav-link{display:block;padding:6px 12px}
.search{margin-left:auto}main{padding:8px 16px}h2{margin:16px 0 8px}
.contentList{display:flex;flex-wrap:wrap;gap:10px}.cflip{width:120px;cursor:pointer}
.cardthumb{position:relative}.cardthumb img{width:120px;height:180px;display:block}
.card-badge{position:absolute;left:4px;background:rgba(0,0,0,.7);color:#fff;font-size:11px;padding:1px 4px}
.card-badge.top{top:4px}.card-badge.bottom{bottom:4px}.card-footer{font-size:12px;padding:4px 0}
.pagination{display:flex;list-style:none;padding:0;gap:4px}.page-item{border:1px solid #aaa;padding:4px 10px;cursor:pointer}
.page-item.active{background:#222;color:#fff}
.season-head{display:flex;gap:10px;align-items:center;margin:16px 0 6px}.watch-season-thumb{width:60px;height:90px}
.table-episodes{border-collapse:collapse}.table-episodes td,.table-episodes th{padding:4px 8px;text-align:left}
.rowclick{cursor:pointer}.watch-episode-thumb{width:128px;height:72px;display:block}.page-item.disabled{color:#aaa}'''

JS = r'''document.addEventListener('click', function (e) {
  var c = e.target.closest('.cflip'); if (c) location.href = c.getAttribute('data-href');
  var r = e.target.closest('tr.rowclick');
  if (r) location.href = location.pathname.replace(/\/season\/.*$/, '') + '/season/' + r.getAttribute('data-pes') + '/episode/' + r.getAttribute('data-pep');
  var p = e.target.closest('.page-item[data-p]');
  if (p && !p.classList.contains('disabled')) location.href = location.pathname + '?page=' + p.getAttribute('data-p');
});'''


def page(path, title_text, body, head=''):
    return ('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>%s · CineShelf</title>%s'
            '<style>%s</style><script src="/dist/userScript.js"></script></head><body>%s<main>%s</main>'
            '<script>%s</script></body></html>' % (html.escape(title_text), head, CSS, navbar(path), body, JS))


def list_page(path, heading, items, page_no):
    pages = max(1, (len(items) + PER_PAGE - 1) // PER_PAGE)
    page_no = min(max(1, page_no), pages)
    shown = items[(page_no - 1) * PER_PAGE:page_no * PER_PAGE]
    body = '<h2>%s</h2>%s%s%s' % (html.escape(heading), pagination(page_no, pages), content_list(shown), pagination(page_no, pages))
    return page(path, heading, body)


def player(i):
    # Like JW Player: the video appears after setup (1.5 s), starts by itself with captions on, and on
    # each play puts the video back into its own box.
    return ('<div class="jwplayer"><div class="jw-wrapper"><div class="jw-media"></div>'
            '<div class="jw-captions">Caption text</div></div></div>'
            '<script>setTimeout(function () {'
            ' var m = document.querySelector(".jw-media");'
            ' m.innerHTML = \'<video class="jw-video" src="/test/clip.mp4" muted autoplay controls width="640">'
            '<track kind="subtitles" src="/captions.vtt" srclang="en" label="English" default></video>\';'
            ' var v = m.firstChild; v.addEventListener("play", function () {'
            '  setTimeout(function () { if (v.parentNode !== m) m.appendChild(v); v.style.width = "640px"; }, 300); });'
            '}, 1500);</script>')


def seasons(i):
    out = []
    for s in range(1 + (i // 3) % 3, 0, -1):
        rows = ''.join(
            '<tr class="rowclick eplist" data-pes="%d" data-pep="%d"><th scope="row">%d</th>'
            '<td><img class="watch-episode-thumb" src="/t/p/w45/%d.jpg" alt=""></td>'
            '<td><div class="epTitle">%s</div><small>%d min</small></td></tr>'
            % (s, e, e, i * 100 + s * 10 + e, EPISODE_WORDS[(e - 1 + s) % 10], 40 + e % 15) for e in range(8 + s, 0, -1))
        out.append('<div class="section-watch-season"><div class="season-head">'
                   '<img class="watch-season-thumb" src="/poster/%d.svg" alt="">'
                   '<div class="season-name"><span>Season: </span><span>%d</span></div></div>'
                   '<table class="table-episodes"><tbody>%s</tbody></table></div>' % (i + s, s, rows))
    return ''.join(out)


def media_page(path, i, episode):
    head = '<meta property="og:title" content="%s"><meta property="og:image" content="/poster/%d.svg">' % (html.escape(title(i)), i)
    name = '%s (%d) · %s' % (html.escape(title(i)), year(i), rating(i))
    if is_series(i) and not episode:
        main = seasons(i)
    else:
        if episode:
            name += ' · Season %s, Episode %s' % (episode[1], episode[3])
        main = player(i) + (seasons(i) if episode else '')    # episode pages keep the season list
    main = ('<div class="trailer-slot"></div><script>setTimeout(function () { document.querySelector(".trailer-slot").innerHTML ='
            ' \'<span class="js-trailer-open" ytlink="aqz-KE-bpKQ">Trailer</span>\'; }, 2500);</script>'
            '<div class="moreless-content">%s is a %s title from %d. A quiet town keeps an old secret, and one '
            'stubborn person decides to follow the map that everyone else forgot, across the river and into the hills.'
            '</div>' % (html.escape(title(i)), genre(i), year(i))) + main
    similar = '<h2>Similar titles</h2>' + content_list([(i * 7 + n * 11) % 400 for n in range(12)])
    return page(path, title(i), '<h1>%s</h1>%s%s' % (name, main, similar), head)


def route(path, query):
    page_no = int((query.get('page') or ['1'])[0] or 1)
    parts = [urllib.parse.unquote(p) for p in path.strip('/').split('/')] if path != '/' else []
    if not parts:
        body = ''.join('<section><h2>%s</h2>%s</section>' % (h, content_list(ids(k)[:14], c)) for h, k, c in
                       [('Recommended for you', 'trend', 'contentListR'), ('Latest episodes', 'new', 'contentListE'),
                        ('New TV shows', 'salt', 'contentListT'), ('New movies', 'mov', 'contentListM')])
        return page(path, 'Home', body)
    if parts[0] in ('movies', 'series') and len(parts) == 2:
        return list_page(path, '%s: %s' % (parts[0].title(), parts[1].title()), ids(parts[1]), page_no)
    if parts == ['top']:
        return list_page(path, 'Top rated', ids('top'), page_no)
    if parts[0] == 'search' and len(parts) <= 2:
        term = parts[1].lower() if len(parts) == 2 else ''
        q = lambda k, d: (query.get(k) or [d])[0]
        yrf, yrt, rat, gen = int(q('yrf', 0)), int(q('yrt', 9999)), float(q('rating', 0)), q('genre', 'all')
        found = [i for i in range(400) if (term in title(i).lower() or term == str(year(i)))
                 and yrf <= year(i) <= yrt and float(rating(i)) >= rat and gen.lower() in ('all', genre(i).lower())]
        parts = ['search', '%s%s' % (parts[1] if len(parts) == 2 else '', ' ' + urllib.parse.urlencode(
            {k: v[0] for k, v in query.items() if k != 'page'}) if len(query) > ('page' in query) else '')]
        return list_page(path, 'Results for "%s" (%d)' % (parts[1], len(found)), found, page_no)
    if parts[0] == 'watch' and len(parts) in (3, 7) and parts[1].isdigit():
        return media_page(path, int(parts[1]), parts[3:])
    return None


class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        if u.path.startswith(('/dist/', '/test/')):
            return super().do_GET()
        m = re.match(r'^/t/p/w(\d+)/(\d+)\.jpg$', u.path)
        if u.path == '/captions.vtt':
            return self.reply('WEBVTT\n\n00:00.000 --> 01:00.000\nCaption text\n', 'text/vtt')
        if m:
            return self.reply(still(int(m.group(2)), int(m.group(1))), 'image/svg+xml')
        if u.path.startswith('/poster/') and u.path.endswith('.svg'):
            return self.reply(poster(int(u.path[8:-4] or 0)), 'image/svg+xml')
        doc = route(u.path, urllib.parse.parse_qs(u.query))
        if doc is None:
            return self.send_error(404)
        self.reply(doc, 'text/html; charset=utf-8')

    def reply(self, text, ctype):
        data = text.encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)


http.server.ThreadingHTTPServer(('', int(sys.argv[1]) if len(sys.argv) > 1 else 8083), H).serve_forever()
