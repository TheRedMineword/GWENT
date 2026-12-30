"use strict";
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { promisify } = require("util");
const BRCodec = require("./bugreport_codec");
const pbkdf2 = promisify(crypto.pbkdf2);

const ID_RE = /^[0-9A-F]{12}$/;
const TAGS = ["cant_reproduce", "fixed", "duplicate", "wontfix", "need_info", "not_a_bug", "known_issue", "on_hold"];
const STATES = ["open", "done"];
const CONTACT_ITER = 600000;
const MESSAGE_ITER = 200000;

const clip = (v, n) => { const s = String(v ?? ""); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const b64 = (buf) => Buffer.from(buf).toString("base64");

const META_MAGIC = Buffer.from("GBR1");
const META_SLOTS = 24;
const META_SLOT_LEN = 320;
const META_BODY = META_SLOT_LEN - 4 - 12 - 16; // padded plaintext size

const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();
const keysFrom = (master) => ({
  wrap: hmac(master, "gwent-br wrap v1"),
  idx: hmac(master, "gwent-br idx v1"),
  admin: crypto.createHmac("sha256", master).update("br-admin").digest("hex"), // same value the html computes
});
const slotIndex = (keys, id, pattern) => hmac(keys.idx, id + "|" + pattern.toString("hex")).readUInt32BE(0) % META_SLOTS;

function packMeta(master, id, payload) {
  const keys = keysFrom(master);
  const json = Buffer.from(JSON.stringify(payload));
  if (json.length > META_BODY - 2) throw new Error("meta payload too large");
  const pt = crypto.randomBytes(META_BODY);
  pt.writeUInt16BE(json.length, 0);
  json.copy(pt, 2);

  const pattern = crypto.randomBytes(4);
  const real = slotIndex(keys, id, pattern);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", keys.wrap, iv);
  c.setAAD(Buffer.from(id));
  const box = Buffer.concat([iv, c.update(pt), c.final(), c.getAuthTag()]);

  const head = Buffer.alloc(11);
  META_MAGIC.copy(head, 0);
  head.writeUInt8(META_SLOTS, 4);
  head.writeUInt16BE(META_SLOT_LEN, 5);
  pattern.copy(head, 7);
  const slots = [];
  for (let i = 0; i < META_SLOTS; i++)
    slots.push(Buffer.concat([pattern, i === real ? box : crypto.randomBytes(META_SLOT_LEN - 4)]));
  return Buffer.concat([head, ...slots]);
}

function unpackMeta(master, id, buf) {
  buf = Buffer.from(buf);
  if (buf.length < 11 || !buf.subarray(0, 4).equals(META_MAGIC)) throw new Error("meta: bad magic");
  const n = buf.readUInt8(4), len = buf.readUInt16BE(5), pattern = buf.subarray(7, 11);
  if (buf.length !== 11 + n * len) throw new Error("meta: bad size");
  const keys = keysFrom(master);
  const at = 11 + slotIndex(keys, id, pattern) % n * len;
  const box = buf.subarray(at + 4, at + len);
  const d = crypto.createDecipheriv("aes-256-gcm", keys.wrap, box.subarray(0, 12));
  d.setAAD(Buffer.from(id));
  d.setAuthTag(box.subarray(box.length - 16));
  const pt = Buffer.concat([d.update(box.subarray(12, box.length - 16)), d.final()]);
  const obj = JSON.parse(pt.subarray(2, 2 + pt.readUInt16BE(0)).toString());
  if (obj.id !== id) throw new Error("meta: id mismatch");
  return obj;
}

async function encryptContact(master, id, contact) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = await pbkdf2(master, salt, CONTACT_ITER, 32, "sha256");
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(id));
  const ct = Buffer.concat([c.update(JSON.stringify(contact)), c.final(), c.getAuthTag()]);
  return { id, iter: CONTACT_ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

function _contactPage(D) {
  const $ = (i) => document.getElementById(i);
  const enc = new TextEncoder(), dec = new TextDecoder();
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
  let master = null;

  async function adminToken(pw) {
    const k = await crypto.subtle.importKey("raw", enc.encode(pw), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return hex(new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode("br-admin"))));
  }
  $("unlock").onclick = async () => {
    $("err").textContent = "";
    try {
      const pw = $("pw").value;
      const base = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveKey"]);
      const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: unb64(D.salt), iterations: D.iter, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
      const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(D.iv), additionalData: enc.encode(D.id) }, key, unb64(D.ct));
      const c = JSON.parse(dec.decode(pt));
      master = pw;
      $("contact").textContent = Object.keys(c).length ? Object.entries(c).map(([k, v]) => k + ": " + v).join("\n") : "(no contact details)";
      $("lock").hidden = true;
      $("panel").hidden = false;
    } catch (e) {
      $("err").textContent = "Wrong key or damaged file.";
    }
  };
  $("meta").onchange = (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => { $("meta").dataset.b64 = String(r.result).split(",")[1] || ""; };
    r.readAsDataURL(f);
  };
  const download = (name, text) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    a.download = name;
    a.click();
  };
  $("metadl").onclick = () => download(D.id + ".meta.dat", unb64(D.meta));
  $("metagh").href = "https://github.com/" + D.repo + "/upload/" + D.branch;
  $("submit").onclick = async () => {
    $("out").textContent = "";
    $("files").innerHTML = "";
    try {
      const body = {
        state: $("state").value,
        accepted: $("accepted").value === "" ? null : $("accepted").value === "yes",
        tags: Array.from(document.querySelectorAll(".tag:checked"), (x) => x.value),
        message: $("msg").value.trim() || null,
        meta: $("meta").dataset.b64 || D.meta,
      };
      const r = await fetch(D.api + "/api/bug-report-admin/" + D.id, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await adminToken(master)) },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j.error || "HTTP " + r.status);
      $("out").textContent = JSON.stringify(j.status, null, 2);
      for (const [name, content] of Object.entries(j.files)) {
        const row = document.createElement("div");
        const gh = document.createElement("a");
        gh.textContent = "Add " + name + " on GitHub";
        gh.target = "_blank";
        gh.rel = "noopener";
        gh.href = "https://github.com/" + D.repo + "/new/" + D.branch + "?filename=" + encodeURIComponent(name) + "&value=" + encodeURIComponent(content);
        const dl = document.createElement("button");
        dl.textContent = "Download";
        dl.onclick = () => download(name.split("/").pop(), content);
        row.append(gh, " ", dl);
        $("files").append(row);
      }
    } catch (e) {
      $("out").textContent = "Failed: " + e.message;
    }
  };
}

function buildContactHtml(blob, opts) {
  const D = { ...blob, api: opts.api, repo: opts.repo, branch: opts.branch, meta: opts.meta };
  const data = JSON.stringify(D).replace(/</g, "\\u003c");
  const tags = TAGS.map((t) => `<label><input type="checkbox" class="tag" value="${t}"> ${t}</label>`).join(" ");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bug report ${blob.id}</title>
<style>body{font:15px system-ui,sans-serif;max-width:680px;margin:2em auto;padding:0 1em;background:#1b1b1f;color:#e8e6df}
input,select,textarea,button{font:inherit;padding:.4em;margin:.2em 0;background:#2a2a30;color:inherit;border:1px solid #555;border-radius:4px}
textarea,input[type=password]{width:100%;box-sizing:border-box}pre{background:#111;padding:.6em;overflow:auto;white-space:pre-wrap}
label{margin-right:.8em;white-space:nowrap}#err{color:#f66}a{color:#8cf}</style></head><body>
<h2>Bug report ${blob.id}</h2>
<div id="lock"><p>Enter the master key to decrypt the contact details.</p>
<input id="pw" type="password" autocomplete="off"> <button id="unlock">Unlock</button><div id="err"></div></div>
<div id="panel" hidden>
<h3>Contact (private)</h3><pre id="contact"></pre>
<p><small>Never ask the player for passwords or private data. Always quote the report ID ${blob.id}.</small></p>
<h3>Resolve</h3>
<label>State <select id="state"><option>open</option><option>done</option></select></label>
<label>Accepted <select id="accepted"><option value="">unknown</option><option value="yes">yes</option><option value="no">no</option></select></label>
<div>${tags}</div>
<textarea id="msg" rows="4" placeholder="Public message for the player (stored encrypted with their report password)"></textarea>
<div><button id="metadl">Download meta.dat</button> <a id="metagh" target="_blank" rel="noopener">Upload it on GitHub</a></div>
<div><label>Use a different meta.dat (optional) <input id="meta" type="file"></label></div>
<button id="submit">Save status</button>
<pre id="out"></pre><div id="files"></div></div>
<script>(${_contactPage.toString()})(${data});</script></body></html>`;
}

async function buildMessageFile(password, id, text) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = await pbkdf2(password, salt, MESSAGE_ITER, 32, "sha256");
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(id));
  const ct = Buffer.concat([c.update(text, "utf8"), c.final(), c.getAuthTag()]);
  const cjk = BRCodec.encodeBytes(Buffer.concat([Buffer.from([1]), salt, iv, ct]));
  return cjk.replace(/(.{64})/g, "$1\n");
}

function mount({ router, express, getClientIp, originMatches, intervals, env = process.env }) {
  const TOKEN_TTL = 2 * 60 * 1000;
  const IP_LIMIT = 4, IP_WINDOW = 10 * 60 * 1000;
  const GLOBAL_LIMIT = 20, GLOBAL_WINDOW = 10 * 60 * 1000;
  const MAX_BODY = env.BR_MAX_BODY || "40mb";
  const MAX_IMAGE = env.BR_MAX_IMAGE_MB ? Number(env.BR_MAX_IMAGE_MB) * 1048576 : 20 * 1048576;
  const MAX_LOG_CHARS = 400 * 1024, MAX_JSON_CHARS = 200 * 1024;
  const DIR = env.BUG_REPORT_DIR || path.join(process.cwd(), "data", "bug-reports");
  const PUBLIC_DIR = env.BUG_REPORT_PUBLIC_DIR || "";
  const GH_RE = /^[\w.-]+\/[\w.-]+$/;
  const GH_REPO = GH_RE.test(env.BUG_REPORT_GH_REPO || "") ? env.BUG_REPORT_GH_REPO : "OWNER/gwent-bugreport-responses";
  const GH_BRANCH = /^[\w.\/-]+$/.test(env.BUG_REPORT_GH_BRANCH || "") ? env.BUG_REPORT_GH_BRANCH : "main";
  const ghReal = GH_RE.test(env.BUG_REPORT_GH_REPO || "");
  const MIRRORS = [
    env.BUG_REPORT_MIRROR_1 || (ghReal ? `https://raw.githubusercontent.com/${GH_REPO}/${GH_BRANCH}` : "https://mirror-1.example.invalid/gwent-bugreports"),
    env.BUG_REPORT_MIRROR_2 || (ghReal ? `https://cdn.jsdelivr.net/gh/${GH_REPO}@${GH_BRANCH}` : "https://mirror-2.example.invalid/gwent-bugreports"),
  ];

  const tokens = new Map(), hits = new Map();
  let globalHits = [];
  const allow = (key, limit) => {
    const now = Date.now();
    const h = (hits.get(key) || []).filter((t) => now - t < IP_WINDOW);
    const ok = h.length < limit;
    if (ok) h.push(now);
    hits.set(key, h);
    return ok;
  };
  const allowGlobal = () => {
    const now = Date.now();
    globalHits = globalHits.filter((t) => now - t < GLOBAL_WINDOW);
    if (globalHits.length >= GLOBAL_LIMIT) return false;
    globalHits.push(now);
    return true;
  };
  intervals.push(setInterval(() => {
    const now = Date.now();
    for (const [t, v] of tokens) if (v.expires < now) tokens.delete(t);
    for (const [k, h] of hits) { const f = h.filter((x) => now - x < IP_WINDOW); f.length ? hits.set(k, f) : hits.delete(k); }
  }, 60 * 1000));

  const masterKey = () => {
    const m = env.BUG_REPORT_MASTER_KEY || "";
    return m.length >= 32 ? m : null;
  };

  console.log(
    `[bug-report] v2 mounted | master key: ${masterKey() ? "set" : "MISSING (full reports will be refused)"} | queue: ${env.BUG_REPORT_QUEUE_API ? "set" : "MISSING"} | mirrors: ${MIRRORS.join(" , ")}`,
  );
  router.get("/api/bug-report/version", (req, res) =>
    res.json({ ok: true, v: 2, masterKey: !!masterKey(), queue: !!env.BUG_REPORT_QUEUE_API, githubRepo: ghReal, mirrors: MIRRORS }),
  );

  function originGuard(req, res, next) {
    const origin = req.headers.origin;
    if (!origin || !originMatches(origin)) return res.sendStatus(403);
    next();
  }
  function tokenGuard(req, res, next) {
    const t = tokens.get(req.params.token);
    tokens.delete(req.params.token);
    if (!t || t.expires < Date.now() || t.ip !== getClientIp(req)) return res.sendStatus(403);
    next();
  }

  function imageFromBase64(s) {
    if (typeof s !== "string" || s.length > MAX_IMAGE * 1.4 || !/^[A-Za-z0-9+/=\s]+$/.test(s)) return null;
    const buf = Buffer.from(s, "base64");
    if (!buf.length || buf.length > MAX_IMAGE) return null;
    if (buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return { buf, ext: "png", type: "image/png" };
    if (buf.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { buf, ext: "jpg", type: "image/jpeg" };
    if (buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return { buf, ext: "webp", type: "image/webp" };
    return null;
  }
  function logsFromBase64(s) {
    if (typeof s !== "string" || !/^[A-Za-z0-9+/=\s]+$/.test(s)) return null;
    let text = Buffer.from(s, "base64").toString("utf8"), count = null, after = 0, seenMarker = false;
    try {
      const arr = JSON.parse(text);
      if (Array.isArray(arr)) {
        count = arr.length;
        for (const l of arr) { if (l && l.level === "marker") seenMarker = true; else if (seenMarker) after++; }
        text = arr.map((l) => `[${l?.time ?? ""}] [${l?.level ?? "log"}] ${l?.text ?? ""}`).join("\n");
      }
    } catch (_) {}
    if (text.length > MAX_LOG_CHARS) text = text.slice(-MAX_LOG_CHARS);
    return { text, count, after };
  }
  const jsonFile = (v) => { let s; try { s = JSON.stringify(v, null, 2); } catch (_) { s = String(v); } return clip(s ?? "null", MAX_JSON_CHARS); };
  const cleanError = (e) => {
    e = e && typeof e === "object" ? e : {};
    return { type: clip(e.type, 40), message: clip(e.message, 4000), source: clip(e.source, 300), line: Number(e.line) || 0, column: Number(e.column) || 0, time: clip(e.time, 40) };
  };
  function cleanContact(raw) {
    const v = clip(typeof raw === "string" ? raw : "", 150).trim();
    if (!v) return {};
    if (/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(v)) return { email: v };
    const gh = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})(?:\/[\w.\-\/#?=&]{0,100})?$/.exec(v);
    if (gh) return { github: "https://github.com/" + v.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//, "") };
    const dc = /^discord:@?([A-Za-z0-9_.]{2,32})$/i.exec(v);
    if (dc) return { discord: dc[1] };
    return { other: v };
  }
  function cleanBrowser(b, max = 60000) {
    if (!b || typeof b !== "object") return null;
    try { const s = JSON.stringify(b); return s.length > max ? null : JSON.parse(s); } catch (_) { return null; }
  }
  const summarizeBrowser = (b) => {
    if (!b) return "not provided";
    const failed = Object.entries(b.features || {}).filter(([, v]) => v === false).map(([k]) => k);
    const br = b.browser || {};
    const ua = (br.uaBrands && br.uaBrands.filter((x) => !/Not.?A.?Brand/i.test(x)).join(", ")) || clip(br.ua, 120);
    return clip(`${ua}\n${br.platform || "?"} · ${br.screen ? br.screen.w + "x" + br.screen.h : "?"} @${br.dpr || "?"}x · ${br.cores || "?"} cores\nMissing: ${failed.length ? failed.join(", ") : "nothing"}`, 1000);
  };

  async function sendToQueue({ payload, files, reportId, say }) {
    const apiUrl = env.BUG_REPORT_QUEUE_API, apiKey = env.BUG_REPORT_QUEUE_KEY;
    if (!apiUrl || !apiKey) { console.error("[bug-report] BUG_REPORT_QUEUE_API / _KEY not configured"); return "The server is not configured to receive reports"; }
    if (!allowGlobal()) return "Too many reports in a short time. Please try again later.";
    const form = new FormData();
    form.append("payload_json", JSON.stringify(payload));
    files.forEach((f, i) => form.append(`files[${i}]`, new Blob([f.data], { type: f.type }), f.name));
    const encoded = new Response(form);
    const header = encoded.headers.get("content-type");
    const content = Buffer.from(await encoded.arrayBuffer()).toString("base64");
    say("Sending to the queue…");
    const up = await fetch(apiUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "X-Report-Id": reportId },
      body: JSON.stringify({ content, header, _d: payload }),
      signal: AbortSignal.timeout(30000),
    });
    let last = "", sawDone = false, sawError = false;
    const raw = [];
    const onLine = (r) => {
      raw.push(r);
      let l = r.trim();
      if (/^id:\s*\S*$/i.test(l)) return;
      l = l.replace(/^(data|event):\s*/i, "").trim();
      if (!l) return;
      last = l;
      if (/^(done|stop)$/i.test(l)) { sawDone = true; return; }
      if (/error|fail|invalid|denied|reject|exceed|too large|rate.?limit|cannot|can't|unable|"code"\s*:\s*\d+/i.test(l)) sawError = true;
      say("Queue: " + clip(l, 200));
    };
    if (up.body) {
      const rd = up.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await rd.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n");
        buf = parts.pop();
        parts.forEach(onLine);
      }
      onLine(buf);
    }
    if (!(up.ok && !sawError && (sawDone || raw.length > 0))) {
      console.error(`[bug-report] ${reportId} queue failed: HTTP ${up.status}, sawDone=${sawDone}, last="${last}", raw=${JSON.stringify(raw).slice(0, 1000)}`);
      return "Failed to add the report to the queue";
    }
    return null; // ok
  }

  router.post("/api/bug-report/init", originGuard, (req, res) => {
    const ip = getClientIp(req);
    if (!allow(ip, IP_LIMIT)) return res.status(429).json({ ok: false, error: "rateLimited" });
    const token = crypto.randomBytes(24).toString("base64url");
    tokens.set(token, { ip, expires: Date.now() + TOKEN_TTL });
    const proto = String(req.headers["x-forwarded-proto"] || req.protocol).split(",")[0].trim();
    res.json({ ok: true, url: `${proto}://${req.get("host")}/api/bug-report/${token}` });
  });

  router.post("/api/bug-report/:token", originGuard, tokenGuard, express.json({ limit: MAX_BODY }), async (req, res) => {
    res.status(200).set({ "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    const say = (l) => { try { res.write(l + "\n"); } catch (_) {} };
    const finish = (l) => { if (l) say(l); say("STOP"); try { res.end(); } catch (_) {} };

    const b = req.body && typeof req.body === "object" ? req.body : {};
    const minimal = b.mode === "minimal";
    const reportId = BRCodec.newReportId();
    try {
      say(`Report ${BRCodec.prettyId(reportId)} received`);
      const master = masterKey();
      if (!minimal && !master) { console.error("[bug-report] BUG_REPORT_MASTER_KEY missing or shorter than 32 chars"); return finish("The server is not configured to receive reports"); }

      const error = cleanError(b.error);
      const browser = cleanBrowser(b.browser);
      const gameVars = cleanBrowser(b.game_vars, 180000);
      const files = [];
      let img = null, logs = null, contact = {}, password = null, metaBuf = null, contactHtml = null, playerSays = "";
      const created = new Date().toISOString();

      if (!minimal) {
        say("Processing screenshot…");
        img = b.screenshot?.attached ? imageFromBase64(b.screenshot.content) : null;
        if (img) files.push({ name: `screenshot.${img.ext}`, type: img.type, data: img.buf });
        say("Processing logs…");
        logs = b.logs?.attached ? logsFromBase64(b.logs.content) : null;
        if (logs) files.push({ name: "logs.txt", type: "text/plain", data: Buffer.from(logs.text) });
      }
      if (!minimal) {
        const html = b.replay?.content;
        // ascii-only wrapper written by the game; Discord caps the total upload size
        if (typeof html === "string" && html.startsWith('{"boot":"<scr') && html.length <= 6 * 1048576 && html.length + (img?.buf.length || 0) <= 9 * 1048576)
          files.push({ name: "replay.gwedr.html", type: "text/html", data: Buffer.from(html) });
      }
      if (!minimal && typeof b.player_message === "string") {
        playerSays = b.player_message.replace(/\r\n?/g, "\n").replace(/\u0000/g, "").trim().slice(0, 4000);
        if (playerSays) files.push({ name: "playersays.txt", type: "text/plain", data: Buffer.from(playerSays, "utf8") });
      }
      files.push({ name: "error.json", type: "application/json", data: Buffer.from(jsonFile(error)) });
      if (browser) files.push({ name: "browser.json", type: "application/json", data: Buffer.from(jsonFile(browser)) });
      if (gameVars) files.push({ name: "game_vars.json", type: "application/json", data: Buffer.from(JSON.stringify(gameVars)) });
      const pd = b.player_data ?? null;
      if (!minimal && pd !== null) files.push({ name: "player_data.json", type: "application/json", data: Buffer.from(jsonFile(pd)) });

      if (!minimal) {
        say("Securing report…");
        password = BRCodec.newPassword();
        metaBuf = packMeta(master, reportId, { id: reportId, c: created, p: password });
        contact = cleanContact(b.contact);
        {
          const blob = await encryptContact(master, reportId, contact);
          contactHtml = buildContactHtml(blob, { api: `${String(req.headers["x-forwarded-proto"] || req.protocol).split(",")[0].trim()}://${req.get("host")}`, repo: GH_REPO, branch: GH_BRANCH, meta: metaBuf.toString("base64") });
          files.push({ name: `contact_${reportId}.html`, type: "text/html", data: Buffer.from(contactHtml) });
        }
      }

      say("Building message…");
      const ip = getClientIp(req);
      const ipCensor = ip.replace(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a) => `${a}.###.###.###`);
      const ipHash = crypto.createHash("sha256").update(ip).digest("hex").slice(0, 8);
      const playerId = (pd && typeof pd === "object" && (pd.playerId || pd.player_id || pd.op_player?.me_id)) || gameVars?.playerId || null;
      const fileList = files.map((f) => f.name).join(", ");

      const embed = {
        title: clip(`🐞 Bug report ${BRCodec.prettyId(reportId)} (${error.type || "?"})${minimal ? " · auto/minimal" : ""}${b.custom === true && !minimal ? " · player report" : ""}`, 256),
        description: "```\n" + clip(error.message.replace(/```/g, "'''"), 1800) + "\n```",
        color: minimal ? 0xe67e22 : 0xc0392b,
        timestamp: created,
        footer: { text: "bugreport v2" },
        fields: [
          ...(playerSays ? [{ name: "Player says", value: clip(playerSays, 1000) }] : []),
          { name: "Source", value: clip(`${error.source || "-"}:${error.line}:${error.column}`, 1000) },
          { name: "Error time", value: clip(error.time || "-", 100), inline: true },
          { name: "Player", value: clip(playerId || "-", 100), inline: true },
          { name: "IP", value: `${ipCensor} (${ipHash})`, inline: true },
          { name: "Browser", value: summarizeBrowser(browser) },
          { name: "Game state", value: clip(gameVars ? `in game: ${gameVars.gameInProgress} · socket: ${gameVars.socketState} · my turn: ${gameVars.myTurn} · locked: ${gameVars.boardLocked} · lang: ${gameVars.lang}${gameVars.softLock?.fired ? " · SOFTLOCK" : ""}` : "not provided", 1000) },
          { name: "Attachments", value: clip(minimal ? "Minimal report (error + source only)" : `Screenshot: ${img ? "✅" : "❌ " + clip(b.screenshot?.error || "none", 100)}\nLogs: ${logs ? "✅ " + (logs.count ?? "?") + " lines (" + logs.after + " after the error)" : "❌"}\nContact: ${Object.keys(contact).length ? "🔒 encrypted html" : "none"}\nFiles: ${fileList}`, 1000) },
        ],
      };
      if (!minimal) embed.fields.push({ name: "Mirrors", value: clip(MIRRORS.map((m, i) => `${i + 1}. ${m}/responses/${reportId}.json`).join("\n"), 1000) });
      if (img) embed.image = { url: `attachment://screenshot.${img.ext}` };
      const payload = { username: "GWENT Bug Reports", allowed_mentions: { parse: [] }, embeds: [embed] };

      const err = await sendToQueue({ payload, files, reportId, say });
      if (err) return finish(err);

      if (!minimal) {
        say(`@@id=${reportId}`);
        say(`@@pw=${password}`);
        say(`@@created=${created}`);
        MIRRORS.forEach((m, i) => say(`@@mirror${i + 1}=${m}`));
        say(`@@contact=${Object.keys(contact).length ? 1 : 0}`);
      }
      console.log(`[bug-report] ${reportId} queued (${files.length} files${minimal ? ", minimal" : ""})`);
      finish(`Report ${BRCodec.prettyId(reportId)} added to the queue. Thank you!`);
    } catch (e) {
      console.error("[bug-report] failed:", e && e.stack ? e.stack : e);
      finish("Internal server error while sending the report");
    }
  });
  const cors = (req, res, next) => {
    res.set({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS" });
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  };
  const adminFail = new Map();
  function adminAuth(req, res, next) {
    const ip = getClientIp(req), now = Date.now();
    const f = adminFail.get(ip) || { n: 0, t: now };
    if (now - f.t > 15 * 60 * 1000) { f.n = 0; f.t = now; }
    if (f.n >= 10) return res.status(429).json({ ok: false, error: "rateLimited" });
    const master = masterKey();
    const given = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    let ok = false;
    if (master) { const want = keysFrom(master).admin; ok = given.length === want.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want)); }
    if (!ok) { f.n++; adminFail.set(ip, f); return res.status(401).json({ ok: false, error: "unauthorized" }); }
    next();
  }
  router.options("/api/bug-report-admin/:id", cors);
  router.post("/api/bug-report-admin/:id", cors, adminAuth, express.json({ limit: "512kb" }), async (req, res) => {
    try {
      const id = String(req.params.id || "").replace(/-/g, "").toUpperCase();
      if (!ID_RE.test(id)) return res.status(400).json({ ok: false, error: "bad id" });
      const b = req.body || {};
      const master = masterKey();

      let metaBuf = null;
      if (typeof b.meta === "string") metaBuf = Buffer.from(b.meta, "base64");
      else { try { metaBuf = fs.readFileSync(path.join(DIR, id, "meta.dat")); } catch (_) {} }
      if (!metaBuf) return res.status(404).json({ ok: false, error: "meta.dat not found, attach it" });
      const meta = unpackMeta(master, id, metaBuf);

      let prev = null;
      try { prev = JSON.parse(fs.readFileSync(path.join(DIR, id, "status.json"), "utf8")); } catch (_) {}
      const now = new Date().toISOString();
      const state = STATES.includes(b.state) ? b.state : "open";
      const message = typeof b.message === "string" && b.message.trim() ? b.message.trim().slice(0, 4000) : null;
      const status = {
        v: 1,
        id,
        created: meta.c,
        reviewed: prev?.reviewed || now,
        done: state === "done" ? prev?.done || now : null,
        updated: now,
        state,
        accepted: b.accepted === true ? true : b.accepted === false ? false : null,
        tags: (Array.isArray(b.tags) ? b.tags : []).filter((t) => TAGS.includes(t)),
        message: message ? `messages/${id}.txt` : prev?.message || null,
      };
      const files = { [`responses/${id}.json`]: JSON.stringify(status, null, 2) };
      if (message) files[`messages/${id}.txt`] = await buildMessageFile(meta.p, id, message);

      try {
        fs.mkdirSync(path.join(DIR, id), { recursive: true });
        fs.writeFileSync(path.join(DIR, id, "status.json"), JSON.stringify(status));
        if (PUBLIC_DIR) for (const [rel, content] of Object.entries(files)) {
          const out = path.join(PUBLIC_DIR, rel);
          if (!out.startsWith(path.resolve(PUBLIC_DIR) + path.sep)) continue;
          fs.mkdirSync(path.dirname(out), { recursive: true });
          fs.writeFileSync(out, content);
        }
      } catch (e) { console.warn("[bug-report] could not write status files:", e.message); }
      console.log(`[bug-report] ${id} status -> ${state}${message ? " (+message)" : ""}`);
      res.json({ ok: true, status, files });
    } catch (e) {
      console.error("[bug-report] admin failed:", e && e.stack ? e.stack : e);
      res.status(500).json({ ok: false, error: "internal error" });
    }
  });
}

module.exports = { mount, _internals: { packMeta, unpackMeta, encryptContact, buildContactHtml, buildMessageFile, keysFrom, TAGS, _contactPage } };