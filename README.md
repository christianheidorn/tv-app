# TV Browser for Samsung Smart TVs (TizenBrew module)

TV Browser opens web sites on a Samsung Tizen TV. You control the sites with the remote, find their videos, and play the videos full screen.

TV Browser is a **TizenBrew module**. TizenBrew is an open-source tool for Samsung TVs. It opens a site as the main page and adds a script of the module to each page. Thus sites that block display in frames (`X-Frame-Options`, `CSP frame-ancestors`) open correctly, and your login on the site stays active.

## Functions

| Function | Description |
|---|---|
| **Home screen (portal)** | Address field, recent sites and bookmarks. TizenBrew opens it when you start the module. |
| **Recent sites** | The home screen keeps the last 12 sites that you opened. When you push Yellow on a site, that page goes to the top of the list with its title. |
| **Remote cursor** | The arrows move a cursor. OK clicks. The page scrolls when the cursor touches an edge. Clicks also work in embedded frames from other sites. |
| **Hover** | The cursor sends the full set of mouse and pointer events (also `mouseenter`, `mouseleave`, `pointerenter`, `pointermove`). It also emulates the CSS states `:hover` and `:active` (see "Limits"). Sites often allow hover effects (menus, flip cards) only on devices with a mouse (`@media (hover: hover)`, `matchMedia`). The TV has no mouse, so the script changes these conditions to "mouse present". Red → **Hover check** shows the script version and what the emulation did on the current page. |
| **TV view** | Red → **TV view of this page** shows the cards of the page (links with a picture) as a TV home screen: one row for each list on the page, the selected card large at the top, and the site's search field. The data comes from the page itself, with no rules for a site. OK opens the site's own link. The view stays on (with "Loading…") while the next page loads, and every next page of the site shows in it until Back closes it. A page without cards shows a TV screen with actions: play its video, its links, find videos, show the page, home. |
| **Site layout in the TV view** | Some sites share one markup. On these sites the TV view opens by itself on each page with a media list, a season list or a video. It shows the site menu (`ul.navbar-nav`, submenus from `div.dropdown-menu`) as a menu bar, each media list (`div.contentList`; on home pages `contentListR` Recommended, `contentListE` Newest episodes, `contentListT` Newest TV shows, `contentListM` Newest movies; cards `div.cflip[data-href]`) with poster, year, rating and title, the page numbers (`ul.pagination li.page-item[data-p]`, opens `?page=N`), and searches with `/search/<term>`. One list shows as a grid; Up and Down keep the column. Up from the first row goes to the menu bar: Left/Right choose, OK or Down opens a submenu. Media pages show **Play** first when they have a video (`video.jw-video`; OK plays it full screen, Back returns here and pauses it; a video the site starts by itself stays paused until you press Play), then one row per season (`.section-watch-season`, episodes from `tr.eplist[data-pes][data-pep]`, pictures in the larger `w300` size, opened at `<media URL>/season/N/episode/M`), then the similar media. Episodes keep their own numbers (the site lists them newest first). Media pages also show the description (`.moreless-content`) and a **Trailer** button (`span.js-trailer-open[ytlink]`) that plays the YouTube trailer in a window over the view (Back closes it; the button also appears when the site adds the trailer link late). Subtitles are off by default; **CC Subtitles** in the Watch row, or "Subtitles" in the ☰ Menu, switches them on or off for the site. While the TV view is open, no field of the page keeps focus, so OK never opens the TV keyboard for the site's own search field. |
| **Favorites** | **Green** on a movie or show in the TV view, or **Add to favorites** on its page, saves it in the browser (local storage, per site). Episodes cannot be favorites. **♥ Favorites** in the menu bar shows all of them; Back returns to the page. |
| **Watch progress** | The browser remembers how far you watched each movie and episode (`video.jw-video`). Cards show a red progress bar, and Play becomes **Resume** at the saved time. A show page starts with **Continue S2 E3** (or **Next**, or **Play S1 E1**), which opens that episode and plays it. An episode page has its own view (S2 E3 · title, picture, Play/Resume) with the episode selected in its season. Play waits for the site's player to make its video (up to 10 s). |
| **Search filters** | On sites with the site layout, OK on search opens a panel: title, genre, year from, year to (1941 to this year) and minimum rating (1+ to 9+). Left/Right change a filter (FF/RW: 10 years). It opens `/search/<term>?yrf=&yrt=&rating=&genre=`; "Any" and "All" leave the filter out. |
| **Link list** | Red → **Links on this page** lists all links of the page with their text, also the links in closed menus. Up/Down selects, Right or FF jumps 10 down, RW 10 up, OK opens the link. Use it when hover does not open a menu. |
| **Video finder (Green)** | Shows all video players on the page, also the players in embedded frames. It also shows the stream addresses (`.m3u8`, `.mpd`, `.mp4`, `.webm`) that the page loads. This includes streams that a player makes with JavaScript. |
| **Full screen (Blue)** | Puts the largest video of the page in full screen, also when the video is in an embedded frame. |
| **Own player** | Plays a stream address from the video finder in a full-screen player. |
| **Bookmarks** | Red > "Save as bookmark" saves the current page on the home screen. |

## Remote control

### On a site

| Key | Result |
|---|---|
| Arrows | Move the cursor |
| OK | Click at the cursor |
| Back | Previous page. On the first page: home screen. |
| **Red** | Menu: home, TV view, links on this page, find videos, full screen, save bookmark, back, reload, cursor on/off |
| **☰ Menu** (on screen) | The same menu as Red, for remotes where the color keys are hard to reach. On a page: move the cursor to the button at the bottom right and press OK. In the TV view: it is the first item of the menu bar (Up). |
| **Green** | Video finder |
| **Yellow** | Home screen |
| **Blue** | Main video full screen |
| Play/Pause, Rewind, Fast forward | Control the main video |

When you click a text field, the TV keyboard opens. Left and Right move in the text. Up or Down closes the field and moves the cursor again.

Some sites have their own remote-control navigation (for example YouTube TV). On these sites, set the cursor to off (Red > "Cursor"). Then the arrows and OK go to the site. The color keys stay active. The setting is kept for each site.

### In full screen

| Key | Result |
|---|---|
| OK, Play/Pause | Play or pause |
| Left / Right, Rewind / Fast forward | 10 seconds back or forward |
| Up / Down | 1 minute forward or back |
| Back, Blue, Stop | Close full screen |

### On the home screen

| Key | Result |
|---|---|
| Arrows | Move the focus |
| OK | Open the site, or edit the address field |
| **Red** | Delete the selected recent site or bookmark |
| **Green** | Save the selected recent site as a bookmark |

## File structure

```
package.json            TizenBrew module data (type "mods", portal URL, script, keys)
dist/userScript.js      Script that TizenBrew adds to each page and frame
docs/                   Home screen (portal), published with GitHub Pages
  index.html
  portal.css
  portal.js
scripts/configure.sh    Writes your GitHub Pages address into the module
tools/tv-runner.mjs     Runs the module on a computer, as TizenBrew does on the TV
test/                   Local test sites (cross-origin frame, catalog, media site)
app/                    Version 1: standalone Tizen app with frames (see below)
```

## Installation

### 1. Publish the module on GitHub

The repository must be **public**. TizenBrew loads the module through jsDelivr, and jsDelivr reads only public repositories.

1. Make a new public repository on GitHub, for example `tv-app`.
2. Write your GitHub user name and the repository name into the module:

```bash
scripts/configure.sh YOUR-GITHUB-USER tv-app
```

3. Push the project to the repository:

```bash
git init && git add . && git commit -m "TV Browser module"
```

```bash
git remote add origin https://github.com/YOUR-GITHUB-USER/tv-app.git && git branch -M main && git push -u origin main
```

4. On GitHub, open **Settings > Pages**. Set **Source** to "Deploy from a branch", branch `main`, folder `/docs`. Click **Save**.
5. After approximately 1 minute, open `https://YOUR-GITHUB-USER.github.io/tv-app/` in a browser. Make sure that the home screen shows.

### 2. Install TizenBrew on the TV

Follow the TizenBrew guide: <https://github.com/reisxd/TizenBrew>. In short:

1. On the TV, open **Apps**. On the remote, press `1`, `2`, `3`, `4`, `5`.
2. Set **Developer mode** to **On**. Type the IP address of your computer. Restart the TV.
3. On your computer, start the **TizenBrew Installer** and select **Install TizenBrew**.
4. TVs with Tizen 7 or newer: log in with a Samsung account when the installer asks for it.

**Note:** TizenBrew needs Tizen 3.0 or newer (TVs from 2017). The TizenBrew guide tells you that the installation can fail on TVs with Tizen 8 or newer (2024 and newer).

### 3. Add the module in TizenBrew

1. Start TizenBrew on the TV.
2. Select **Add module**.
3. Select **GitHub module** and type `YOUR-GITHUB-USER/tv-app@main`. Do not type `gh/`: TizenBrew adds it. Use `@main`: without it, jsDelivr can send an old script for hours, and a purge does not help.
4. Select **TV Browser** in the module list. The home screen opens.

## Change the module

1. Change the files and push them to GitHub.
2. jsDelivr keeps old files for up to 12 hours. To load the new script at once, open these addresses in a browser:

```
https://purge.jsdelivr.net/gh/YOUR-GITHUB-USER/tv-app@main/dist/userScript.js
https://purge.jsdelivr.net/gh/YOUR-GITHUB-USER/tv-app@main/package.json
```

3. Close TizenBrew fully and start it again (it keeps the script in memory). Red → the menu shows the script version.

Changes to the home screen (`docs/`) are live after GitHub Pages has published them (approximately 1 minute).

## Test on a computer

### TV runner (any site, like TizenBrew)

The runner starts Chrome and adds `dist/userScript.js` to each page and frame, in the same way as TizenBrew on the TV (Chrome DevTools Protocol, `Runtime.executionContextCreated`). It uses the script from this folder, not from jsDelivr. You do not have to publish a change before you test it.

```bash
npm run tv
```

To start on a site directly:

```bash
npm run tv -- https://archive.org
```

- The home screen comes from `docs/` in this folder. Yellow and "Home" open it. Use `--remote-portal` for the published home screen.
- The page sees a 1920 × 1080 TV screen. The window is 1280 × 720 (`--size WxH` changes it).
- Like the TV, the page sees no mouse: `(hover: none)` and `(pointer: none)`. Use `--mouse` to turn this off.
- `--tv-ua` sends a Samsung Tizen TV user agent.
- Keys: arrows, Enter = OK, Esc = Back, Option+1 to Option+4 (or fn+F1 to fn+F4) = Red, Green, Yellow, Blue.
- When you save `dist/userScript.js`, the page loads again with the new script.
- Script errors show in the terminal.
- Needs Node 22 or newer and Google Chrome. The browser profile is in `.tv-runner-profile/` (Git ignores it), so sign-ins stay between runs.

Limits: Chrome on the computer is much newer than the TV browser, and video formats, DRM and full screen are different. Always do the last test on the TV. `--chrome PATH` can start an older Chromium.

### Test site

The test site has a video, links, a text field and a cross-origin frame (other port) with a second video and an HLS request.

```bash
python3 -m http.server 8080
```

```bash
python3 -m http.server 8081
```

Run each command in its own terminal, in the project folder. Then open <http://localhost:8080/test/index.html>.

<http://localhost:8080/test/csp.html> is the same test with a strict Content Security Policy (`style-src 'self'`) and hostile site CSS. The script sets all its styles through JavaScript (CSSOM), so the CSP does not block them, and the site CSS does not change them.

<http://localhost:8080/test/catalog.html> tests the TV view: an invented catalog with a slider, poster lists, cards with the title next to the link, CSS background pictures, lazy pictures and a search form.

`test/media_site.py` is an invented media site with the site layout of the TV view (menu with submenus, media lists, page numbers, `/search/<term>`, series pages with seasons and episodes, media pages with a video). It needs its own server for these addresses:

```bash
python3 test/media_site.py 8083
```

```bash
npm run tv -- http://localhost:8083/
```

<http://localhost:8080/test/links.html> tests the link list (closed menu, image-only card, duplicates, 150 more links).

<http://localhost:8080/test/flip.html> tests flip cards that turn only on devices with a mouse (CSS, CORS CSS and JavaScript). To test it like a TV, use a touch-device emulation in the browser (it reports "no mouse").

<http://localhost:8080/test/hover.html> tests the hover emulation: a CSS menu, a JavaScript menu, a button with `:hover` and `:active`, and a CSS file from another server with CORS. For this page, also start the CORS server:

```bash
python3 test/cors_server.py 8082
```

Keys on a PC: arrows, Enter, Escape (= Back), F1 (= Red), F2 (= Green), F3 (= Yellow), F4 (= Blue).

Before you run `scripts/configure.sh`, the Yellow key opens the local home screen (`/docs/index.html`).

## Limits

- **Clicks are simulated.** Some sites accept only "real" clicks, for example to start a video with sound or to open a new window. If a click has no effect, use the video finder (Green) or full screen (Blue).
- **Hover is emulated.** A script cannot turn on the CSS state `:hover`. For each site rule with `:hover` or `:active`, the script adds a copy that uses the attribute `data-tvb-hover` or `data-tvb-active`, and sets this attribute on the element below the cursor and its ancestors. CSS files from other servers can be read only when the server allows CORS. Hover rules in CSS files without CORS do not work.
- **Recent sites** come only from the home screen: the sites that you open there, and the pages where you push Yellow. Pages that you leave in another way are not in the list.
- **Links to new windows** open in the same window.
- **DRM.** Streams with DRM (Widevine, PlayReady) do not play in the own player. Use the site player with Blue.
- **HLS and DASH in the own player.** Samsung TVs play HLS (`.m3u8`) and MP4 natively. DASH (`.mpd`) support depends on the TV model.
- **Headers and cookies.** Some streams need a login cookie or a `Referer` header. They can fail in the own player. Use the site player with Blue.
- **Not tested on a TV.** All functions were tested in a desktop browser (Chrome) with a cross-origin frame. Do the first test on the TV with a site that you know.

## Version 1 (standalone app)

The folder `app/` contains the first version: a normal Tizen app without TizenBrew. It shows sites in a frame, so sites that block frames do not open. To install it, use Tizen Studio with a Samsung certificate (`tizen package -t wgt -s PROFILE -- app`, then `tizen install`).

## Legal note

Use TV Browser only with sites and streams that have the right to show the content.
