const path = require('path');
const fs = require('fs');
const { app } = require('electron');
const { spawn } = require("child_process");

console.log(
    "LOCALHOST SERVER ENV",
    process.env.GWENT_EXPRESS
);

const express = require(
    process.env.GWENT_EXPRESS
);

console.log(
    "Express loaded"
);
function getVersion(){
    try {
        const versionFile =
                path.join(
                    path.dirname(process.execPath),
                    'version.txt'
                );

            if (!fs.existsSync(versionFile)) {

                return {
                    code: 2,
                    "info": `${versionFile} - not found`
                };
            }

            const version =
                fs.readFileSync(
                    versionFile,
                    'utf8'
                ).trim();

            return {
                code: 1,
                version
            };
    } catch (err) {
        return {
                code: -1,
                error: err.message
            }
    }
}
console.log("///////////////////////////");
console.log("EXE CLIENT VERSION");
console.log(getVersion());
console.log("///////////////////////////");

const FLAGS_FILE = 'lunchflags.txt';
const DEFAULT_FLAGS = {
    '--lunchmobile': 'false',
    '--lunchlang': 'false',
    '--lunchexportjson': 'false',
    '--lunchautoexport': 'false'
};

function getFlagsPath() {
    return path.join(path.dirname(process.execPath), FLAGS_FILE);
}

function parseFlags(text) {
    const flags = {};
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const i = line.indexOf('=');
        if (i < 0) {
            flags[line] = '';
        } else {
            flags[line.slice(0, i).trim()] = line.slice(i + 1).trim();
        }
    }
    return flags;
}

function loadFlags() {
    const file = getFlagsPath();
    try {
        let text;
        if (!fs.existsSync(file)) {
            text = Object.entries(DEFAULT_FLAGS)
                .map(([k, v]) => `${k}=${v}`)
                .join('\r\n') + '\r\n';
            fs.writeFileSync(file, text, 'utf8');
            console.log('Created', file);
        } else {
            text = fs.readFileSync(file, 'utf8');
            const existing = parseFlags(text);
            const missing = Object.keys(DEFAULT_FLAGS)
                .filter(k => !(k in existing));

            if (missing.length) {
                const prefix = text.length && !text.endsWith('\n') ? '\r\n' : '';
                const add = missing
                    .map(k => `${k}=${DEFAULT_FLAGS[k]}`)
                    .join('\r\n') + '\r\n';
                fs.appendFileSync(file, prefix + add, 'utf8');
                text += prefix + add;
                console.log('Added missing flags:', missing.join(', '));
            }
        }
        return { ...DEFAULT_FLAGS, ...parseFlags(text) };
    } catch (err) {
        console.error('lunchflags error:', err);
        return { ...DEFAULT_FLAGS };
    }
}

const BROWSER_TEMPLATE = [
    "<!doctype html>",
    "<html lang=\"en\">",
    "<head>",
    "<meta charset=\"utf-8\">",
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">",
    "<title>Gwent replay browser</title>",
    "<style>",
    ":root{color-scheme:dark;--bg:#17130e;--card:#241d13;--line:#4a3a1c;--gold:#e9b949;--txt:#f4e7c3;--mut:#a89a78;--win:#6fdc6f;--loss:#ff5a4d}",
    "*{box-sizing:border-box}",
    "body{margin:0;background:var(--bg);color:var(--txt);font:15px/1.4 Georgia,serif;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}",
    "header{position:sticky;top:0;z-index:5;background:#17130eee;border-bottom:2px solid var(--line);padding:10px 12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}",
    "h1{font-size:18px;margin:0 8px 0 0;color:var(--gold)}",
    "button,select,input[type=search]{font:inherit;color:var(--txt);background:#2d2418;border:2px solid #6f5830;border-radius:6px;padding:6px 10px;min-height:36px}",
    "button{cursor:pointer;touch-action:manipulation}button:hover{border-color:var(--gold)}",
    "input[type=search]{flex:1 1 160px;min-width:120px}",
    "input[type=file]{display:none}",
    "main{padding:12px;max-width:1100px;margin:auto}",
    "#sum{color:var(--mut);margin:4px 0 12px}",
    "#drop{border:2px dashed var(--line);border-radius:8px;padding:22px;text-align:center;color:var(--mut)}",
    "#drop.on{border-color:var(--gold);color:var(--txt)}",
    ".grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px}",
    ".r{background:var(--card);border:2px solid var(--line);border-left-width:6px;border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:4px}",
    ".r.win{border-left-color:var(--win)}.r.loss{border-left-color:var(--loss)}.r.draw,.r.unf{border-left-color:var(--mut)}",
    ".pl{font-weight:700;font-size:16px;overflow-wrap:anywhere}",
    ".sc{font-size:22px;color:var(--gold);font-weight:700}",
    ".m{color:var(--mut);font-size:13px;display:flex;flex-wrap:wrap;gap:4px 12px}",
    ".row{display:flex;justify-content:space-between;align-items:center;gap:8px}",
    ".tag{border:1px solid var(--line);border-radius:4px;padding:0 6px;font-size:12px;color:var(--mut)}",
    ".tag.h{color:var(--gold);border-color:var(--gold)}",
    ".bad{color:var(--loss);font-size:13px}",
    "a{color:var(--gold)}",
    "a.open{border:2px solid #6f5830;border-radius:6px;padding:6px 12px;background:#2d2418;color:var(--txt);text-decoration:none}a.open:hover{border-color:var(--gold)}</style>",
    "</head>",
    "<body>",
    "<header>",
    "  <h1>&#9876; <span data-t=\"title\"></span></h1>",
    "  <input id=\"q\" type=\"search\" data-p=\"search\">",
    "  <select id=\"fRes\"></select>",
    "  <select id=\"fType\"></select>",
    "  <select id=\"sort\"></select>",
    "</header>",
    "<main>",
    "  <div id=\"sum\"></div>",
    "  <div class=\"grid\" id=\"list\"></div>",
    "</main>",
    "<script>window.GENERATED=/*GENERATED*/0;window.REPLAYS=/*REPLAYS*/[];</script>",
    "<script>",
    "// Replay files (.gwedr.html) carry their meta header as plain JSON near the top.",
    "const NN = { me: \"NotNamedPlayer-Me\", op: \"NotNamedPlayer-Opponent\" };",
    "const I18N = {",
    "  en: { title:\"Replay browser\", ",
    "    search:\"Search players\u2026\", all:\"All results\", allT:\"Heavy + light\", heavy:\"Heavy\", light:\"Light\",",
    "    s_new:\"Newest first\", s_old:\"Oldest first\", s_long:\"Longest first\", s_big:\"Largest first\",",
    "    me:\"You\", op:\"Opponent\", open:\"Open\", victory:\"Victory\", defeat:\"Defeat\", draw:\"Draw\", unfinished:\"Unfinished\",",
    "    \"won by surrender\":\"Won by surrender\", \"lost by surrender\":\"Lost by surrender\",",
    "    sum:\"{n} replays \u00b7 {w} wins \u00b7 {l} losses \u00b7 {o} other\", none:\"No replays match.\", empty:\"No replays yet.\", updated:\"Updated\" },",
    "};",
    "const $ = (id) => document.getElementById(id);",
    "const lang = \"en\";",
    "const T = (k, v = {}) => String(I18N[lang][k] ?? I18N.en[k] ?? k).replace(/\\{(\\w+)\\}/g, (m, n) => v[n] ?? m);",
    "const pn = (n) => n === NN.me ? T(\"me\") : n === NN.op ? T(\"op\") : n;",
    "",
    "function parseMeta(head) {",
    "  const m = /<meta-gwenting>([\\s\\S]*?)<\\/meta-gwenting>/.exec(head);",
    "  if (!m) return null;",
    "  try { return JSON.parse(m[1]); } catch (e) { return null; }",
    "}",
    "const kind = (r) => r === \"victory\" || r === \"won by surrender\" ? \"win\" : r === \"defeat\" || r === \"lost by surrender\" ? \"loss\" : r === \"draw\" ? \"draw\" : \"unf\";",
    "const dur = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, \"0\")}`;",
    "const size = (b) => b > 1048576 ? (b / 1048576).toFixed(1) + \" MB\" : Math.max(1, Math.round(b / 1024)) + \" KB\";",
    "",
    "",
    "const items = (window.REPLAYS || []).filter((x) => x.meta);",
    "function render() {",
    "  const q = $(\"q\").value.trim().toLowerCase(), res = $(\"fRes\").value, ty = $(\"fType\").value, so = $(\"sort\").value;",
    "  const v = items.filter((x) => {",
    "    const m = x.meta;",
    "    if (res && kind(m.reason) !== res) return false;",
    "    if (ty && m.type !== ty) return false;",
    "    if (q && !((m.players || []).map(pn).join(\" \") + \" \" + x.name).toLowerCase().includes(q)) return false;",
    "    return true;",
    "  });",
    "  v.sort((a, b) => so === \"old\" ? a.meta.end - b.meta.end : so === \"long\" ? b.meta.ms - a.meta.ms : so === \"big\" ? b.size - a.size : b.meta.end - a.meta.end);",
    "  const w = items.filter((x) => kind(x.meta.reason) === \"win\").length, l = items.filter((x) => kind(x.meta.reason) === \"loss\").length;",
    "  $(\"sum\").textContent = (items.length ? T(\"sum\", { n: items.length, w: w, l: l, o: items.length - w - l }) : T(\"empty\")) + \"  \\u00b7  \" + T(\"updated\") + \" \" + new Date(window.GENERATED).toLocaleString();",
    "  const list = $(\"list\");",
    "  if (!v.length) { list.replaceChildren(Object.assign(document.createElement(\"div\"), { className: \"m\", textContent: T(\"none\") })); return; }",
    "  list.replaceChildren(...v.map((x) => {",
    "    const m = x.meta, d = document.createElement(\"div\");",
    "    d.className = \"r \" + kind(m.reason);",
    "    d.innerHTML = '<div class=\"row\"><span class=\"pl\"></span><span class=\"sc\"></span></div>' +",
    "      '<div class=\"m\"><span class=\"rs\"></span><span class=\"dt\"></span><span>' + dur(m.ms || 0) + '</span><span class=\"sv\"></span></div>' +",
    "      '<div class=\"row\"><span class=\"m\"><span class=\"tag' + (m.type === \"heavy\" ? \" h\" : \"\") + '\">' + (m.type === \"heavy\" ? T(\"heavy\") : T(\"light\")) + '</span><span>' + size(x.size) + '</span></span><a class=\"open\" target=\"_blank\" rel=\"noopener\"></a></div>';",
    "    d.querySelector(\".pl\").textContent = (m.players || []).map(pn).join(\" vs \");",
    "    d.querySelector(\".sc\").textContent = m.score || \"\";",
    "    d.querySelector(\".rs\").textContent = T(m.reason);",
    "    d.querySelector(\".dt\").textContent = new Date(m.end).toLocaleString();",
    "    d.querySelector(\".sv\").textContent = m.server ? [m.server.type, m.server.host].filter(Boolean).join(\" \\u00b7 \") : \"\";",
    "    const a = d.querySelector(\".open\");",
    "    a.textContent = T(\"open\");",
    "    a.href = encodeURIComponent(x.name); // local link: same folder, works offline",
    "    a.title = x.name;",
    "    return d;",
    "  }));",
    "}",
    "function labels() {",
    "  document.documentElement.lang = lang;",
    "  document.querySelectorAll(\"[data-t]\").forEach((e) => (e.textContent = T(e.dataset.t)));",
    "  document.querySelectorAll(\"[data-p]\").forEach((e) => (e.placeholder = T(e.dataset.p)));",
    "  const fill = (sel, opts) => { const c = sel.value; sel.replaceChildren(...opts.map(([v, t]) => Object.assign(document.createElement(\"option\"), { value: v, textContent: t }))); sel.value = c; };",
    "  fill($(\"fRes\"), [[\"\", T(\"all\")], [\"win\", T(\"victory\")], [\"loss\", T(\"defeat\")], [\"draw\", T(\"draw\")], [\"unf\", T(\"unfinished\")]]);",
    "  fill($(\"fType\"), [[\"\", T(\"allT\")], [\"heavy\", T(\"heavy\")], [\"light\", T(\"light\")]]);",
    "  fill($(\"sort\"), [[\"new\", T(\"s_new\")], [\"old\", T(\"s_old\")], [\"long\", T(\"s_long\")], [\"big\", T(\"s_big\")]]);",
    "  render();",
    "}",
    "[\"q\", \"fRes\", \"fType\", \"sort\"].forEach((id) => ($(id).oninput = render));",
    "labels();",
    "</script>",
    "</body>",
    "</html>",
    ""
].join("\n");

// ---- replays/browser.html: an offline index of every replay in the folder,
// rebuilt by this script (startup + after every auto export). Links are
// relative, so it keeps working when the folder is moved or opened offline.
function scanJsonObject(text, from) {
    let depth = 0, inStr = false, esc = false;
    for (let i = from; i < text.length; i++) {
        const c = text[i];
        if (inStr) {
            if (esc) esc = false;
            else if (c === '\\') esc = true;
            else if (c === '"') inStr = false;
        } else if (c === '"') inStr = true;
        else if (c === '{') depth++;
        else if (c === '}' && --depth === 0) return text.slice(from, i + 1);
    }
    return null;
}

// .gwedr.html files are one JSON document: {"boot":...,"format":"gwedr",
// "schema":2,"meta":{...},"shell":"<gzip>","data":"<gzip>"}. The meta header
// is plain JSON near the start, so only the first bytes are read (the big
// compressed parts are never parsed). Older files carried a
// <meta-gwenting>{json}</meta-gwenting> tag instead; both are understood.
function readReplayMeta(file) {
    let fd;
    try {
        fd = fs.openSync(file, 'r');
        const buf = Buffer.alloc(262144);
        const n = fs.readSync(fd, buf, 0, buf.length, 0);
        const text = buf.toString('utf8', 0, n);

        const head = text.indexOf('"format":"gwedr"');
        if (head >= 0) {
            const key = text.indexOf('"meta":', head);
            const start = key >= 0 ? text.indexOf('{', key) : -1;
            const json = start >= 0 ? scanJsonObject(text, start) : null;
            if (json) return JSON.parse(json);
        }

        const m = /<meta-gwenting>([\s\S]*?)<\/meta-gwenting>/.exec(text);
        return m ? JSON.parse(m[1]) : null;
    } catch (e) {
        return null;
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
    }
}

function writeReplayBrowser() {
    const dir = path.join(path.dirname(getFlagsPath()), 'replays');
    if (!fs.existsSync(dir)) return null;

    const items = [];
    for (const name of fs.readdirSync(dir)) {
        if (!/\.html$/i.test(name) || name.toLowerCase() === 'browser.html') continue;
        const full = path.join(dir, name);
        const meta = readReplayMeta(full);
        if (!meta) continue;
        const st = fs.statSync(full);
        items.push({ name, size: st.size, mtime: st.mtimeMs, meta });
    }
    items.sort((a, b) => (b.meta.end || b.mtime) - (a.meta.end || a.mtime));

    // "<" escaped so replay data can never close the <script> tag
    const json = JSON.stringify(items).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '');
    const html = BROWSER_TEMPLATE
        .replace('/*GENERATED*/0', () => String(Date.now()))
        .replace('/*REPLAYS*/[]', () => json);

    const out = path.join(dir, 'browser.html');
    fs.writeFileSync(out + '.tmp', html, 'utf8');
    fs.renameSync(out + '.tmp', out);
    return out;
}

function getStartUrl() {
    const flags = loadFlags();
    const isTrue = v => ['true', '1'].includes(String(v).toLowerCase());

    let url = 'http://localhost:1111/';

    const query = [];
    if (isTrue(flags['--lunchmobile'])) {
        query.push('mobile=1');
    }
    // Shows the "Export JSON" replay option (read by javascript/gwentreplay.js)
    if (isTrue(flags['--lunchexportjson'])) {
        query.push('exportjsonreplayshow=1');
    }
    // Tells the page to send finished replays to /local-api/save_replay
    if (isTrue(flags['--lunchautoexport'])) {
        query.push('autoexportreplay=1');
    }
    if (query.length) {
        url += '?' + query.join('&');
    }

    const lang = flags['--lunchlang'];
    if (lang && lang.toLowerCase() !== 'false') {
        url += '#lang=' + encodeURIComponent(lang);
    }

    return url;
}

const UNINSTALL_FILE = 'uninstall.bat';
const UNINSTALL_DIRS = ['gwent-launcher', 'gwent-audio', 'GWENT'];

function createUninstallBat() {
    const file = path.join(path.dirname(process.execPath), UNINSTALL_FILE);

    const color = (code, text) => `echo \x1b[${code}m${text}\x1b[0m`;

    const lines = [
        '@echo off',
        'title GWENT uninstall',
        color(93, 'This removes GWENT data from AppData. Close GWENT first.'),
        'choice /c YN /m "Continue"',
        'if errorlevel 2 goto end',
        ...UNINSTALL_DIRS.map(name => `call :remove "%APPDATA%\\${name}"`),
        ':end',
        'echo.',
        'pause',
        'exit /b',
        '',
        ':remove',
        'if not exist "%~1" (',
        '    ' + color(90, '[SKIP] not found: "%~1"'),
        '    exit /b',
        ')',
        'rmdir /s /q "%~1"',
        'if exist "%~1" (',
        '    ' + color(91, '[FAIL] could not remove: "%~1"'),
        ') else (',
        '    ' + color(92, '[ OK ] removed: "%~1"'),
        ')',
        'exit /b'
    ];

    try {
        fs.writeFileSync(file, lines.join('\r\n') + '\r\n', 'utf8');
    } catch (err) {
        console.error('uninstall.bat error:', err);
    }
}

function startServer() {

    loadFlags();
    createUninstallBat();

    const serverApp = express();
    const serverApp2 = express();

    const APP_DIR =
        path.join(
            app.getPath('appData'),
            'GWENT'
        );
    const APP_DIR2 = path.join(
    app.getPath('appData'),
    'gwent-audio',
    'TheRedMineword-3b88b341d8d88a53d597fadefa5d79da4f8e9e7fa770a83375e3ba8bf2e8dc72-0e75b2c62ad3a2968d04487c4826c228f4fab92d'
);

    serverApp.get('/', (req, res, next) => {
        if (req.query.lunch) return next();

        const target = new URL(getStartUrl());
        if (!target.search && !target.hash) return next();

        const current = new URL(req.originalUrl, target.origin);
        for (const [key, value] of target.searchParams) {
            current.searchParams.set(key, value);
        }
        current.searchParams.set('lunch', '1');

        res.set('Cache-Control', 'no-store');
        res.redirect(current.pathname + current.search + target.hash);
    });

    serverApp.use((req, res, next) => {
    // Ignore API routes
    if (
        req.path.startsWith('/local-api') ||
        req.path.startsWith('/get-audio')
    ) {
        return next();
    }

    let filePath = path.join(APP_DIR, req.path);

    // /
    if (req.path === "/") {
        filePath = path.join(APP_DIR, "index.html");
    } else {
        filePath += ".html";
    }

    if (fs.existsSync(filePath)) {
        return res.sendFile(filePath);
    }

    next();
});

serverApp.use(express.static(APP_DIR));
    console.log("DATA DIR:", APP_DIR, APP_DIR2);

    
    serverApp.use('/get-audio', express.static(APP_DIR2));

    serverApp.post('/local-api/get_version', async (req, res) => {

        try {
        return res.json(getVersion());

        } catch (err) {

            console.error(err);

            return res.json({
                code: -1,
                error: err.message,
                "Inside": "server_post"
            });
        }
    });
    serverApp.post("/local-api/restart", async (req, res) => {
    try {
        const exePath = path.join(
            path.dirname(process.execPath),
            "GWENT.exe"
        );

        if (fs.existsSync(exePath)) {
            try {
                spawn(exePath, [], {
                    detached: true,
                    stdio: "ignore"
                }).unref();

                console.log("Started:", exePath);
            } catch (e) {
                console.error("Failed to start GWENT.exe:", e);
            }
        } else {
            console.warn("GWENT.exe not found:", exePath);
        }

        res.json({
            code: 1,
            info: "Restart requested."
        });

        // Give the response a moment to be sent.
        setTimeout(() => {
            app.quit();
        }, 100);

    } catch (err) {
        console.error(err);

        res.json({
            code: -1,
            error: err.message
        });

        // Even on failure, close the current app.
        setTimeout(() => {
            app.quit();
        }, 100);
    }
});

    // Auto export: the page POSTs a finished "heavy" replay (HTML) here and it
    // is written to a "replays" folder next to lunchflags.txt.
    serverApp.post(
        '/local-api/save_replay',
        express.text({ type: '*/*', limit: '500mb' }),
        async (req, res) => {
            try {
                const isTrue = v => ['true', '1'].includes(String(v).toLowerCase());

                // Only the local game page may write files.
                const ip = req.socket.remoteAddress;
                const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);
                const origin = req.get('origin');
                if (!loopback || (origin && origin !== 'http://localhost:1111')) {
                    return res.status(403).json({ code: -1, error: 'Forbidden' });
                }

                if (!isTrue(loadFlags()['--lunchautoexport'])) {
                    return res.status(403).json({ code: -1, error: 'Auto export is disabled' });
                }

                const body = typeof req.body === 'string' ? req.body : '';
                if (!body) {
                    return res.status(400).json({ code: -1, error: 'Empty replay' });
                }

                const dir = path.join(path.dirname(getFlagsPath()), 'replays');
                await fs.promises.mkdir(dir, { recursive: true });

                let name = path.basename(String(req.query.name || ''));
                if (!/^[A-Za-z0-9._-]{1,120}\.html$/.test(name)) {
                    name = `gwent-replay-${Date.now()}-full.gwedr.html`;
                }

                // never overwrite an existing replay (keep the .gwedr.html ending)
                const ext = /\.gwedr\.html$/i.test(name) ? '.gwedr.html' : '.html';
                let file = path.join(dir, name);
                const base = name.slice(0, -ext.length);
                for (let n = 1; fs.existsSync(file); n++) {
                    file = path.join(dir, `${base}-${n}${ext}`);
                }

                await fs.promises.writeFile(file, body, 'utf8');
                console.log('Replay exported:', file);
                try { writeReplayBrowser(); } catch (e) { console.error('browser.html error:', e); }
                return res.json({ code: 1, path: file });
            } catch (err) {
                console.error('save_replay error:', err);
                return res.status(500).json({ code: -1, error: err.message });
            }
        }
    );

    return new Promise(resolve => {

        const server =
            serverApp.listen(1111, () => {
                try { writeReplayBrowser(); } catch (e) { console.error('browser.html error:', e); }

                console.log(
                    'LOCAL SERVER http://localhost:1111'
                );

                resolve(server);
            });
    });
}

module.exports = { startServer, getStartUrl };