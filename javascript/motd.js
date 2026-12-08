"use strict";

(function () {
  const MOTD = {
    ENABLED: true,

    URLS_REMOTE: [GWENTURlMOTD],
    URLS_LOCAL: ["motd-raw.json", "motd.json"],
    LOCAL_PORTS: ["8080", "8081"],
    USE_LOCAL_ON_DEV: true,
    RANDOM_PER_DAY: true,
    SHOW_ICON: true,
    SHOW_TITLE: true,
    SHOW_DATE: true,
    SHOW_COUNTDOWN: true,
    SHOW_THEMES: true,
    SHOW_ACTIVE_THEME: true,
    SHOW_UPCOMING_THEME: true,
    SHOW_EVENTS: true,
    SHOW_COUNTDOWNS: true,
    SHOW_MOON: true,
    DEFAULT_EVENT_DAYS: 7,
    PHONE_COLLAPSIBLE: true,
    HIDE_ON_FAIL: false,
    CACHE_BUST: false,
    RESET_HOUR: 0,
    RESET_MINUTE: 0,
    RESET_UTC: false,
    REFRESH_ON_RESET: true,
    FALLBACK: {
      icon: "🃏",
      title: "Daily message",
      message: "Good luck, have fun!",
    },
    LOADING_TEXT: "Loading daily message...",
    DEFAULT_UPCOMING_DAYS: 14,
    MAX_LINES: 6, // how many countdown lines to show at once (0 = unlimited)
  };
  if (!MOTD.ENABLED) return;

  const css = `
  #motd{position:absolute;z-index:100;left:50%;top:2.5%;transform:translateX(-50%);
    width:min(30em,82%);box-sizing:border-box;padding:.75em 1.1em;
    display:none;gap:.9em;align-items:center;
    background:rgba(30,30,30,.72);border:1px solid rgba(255,255,255,.05);
    border-radius:1.1em;color:#fff;font:bold 14px/1.25 Arial,sans-serif;
    text-transform:none;letter-spacing:normal;text-shadow:none;
    pointer-events:auto;text-align:center}
  #motd.on{display:flex}
  #motd .m-ico{flex:none;width:3em;height:3em;border-radius:50%;overflow:hidden;
    background:rgba(255,255,255,.09);display:flex;align-items:center;justify-content:center;
    font-size:1.5em;line-height:1}
  #motd .m-ico.img{background:none}
  #motd .m-ico img{width:100%;height:100%;object-fit:contain;display:block}
  #motd .m-cd img{height:1.2em;width:auto;vertical-align:-.25em;margin-right:.3em}
  #motd .m-body{min-width:0;flex:1}
  #motd .m-head{display:flex;justify-content:center;align-items:baseline;gap:.6em;
    color:#fff;font-size:1em}
  #motd .m-date{color:#a9a9a9;font-size:.75em;font-weight:bold;white-space:nowrap}
  #motd .m-msg{margin-top:.2em;color:#bdbdbd;font-size:.85em;overflow-wrap:anywhere}
  #motd .m-cd{margin-top:.3em;color:#a9a9a9;font-size:.8em}
  #motd .m-cd b{color:#fff;font-variant-numeric:tabular-nums}
  #motd .m-cd .m-line + .m-line{margin-top:.2em}
  #motd.loading .m-msg{color:#a9a9a9}
  html.is-phone #motd .m-ico{font-size:1em;width:2.2em;height:2.2em}
  html.is-phone #motd .m-date{display:none}
  html.is-phone #motd .m-msg{font-size:.9em}
  html.is-phone #motd .m-cd{font-size:.85em}
  html.is-phone #motd{left:auto;transform:none;top:.4em;right:.4em;width:min(17em,56%);
    padding:.4em .6em;gap:.55em;border-radius:.8em}
  html.is-phone #motd.min{width:auto;padding:.4em}
  html.is-phone #motd.min .m-body{display:none}
  @media (prefers-reduced-motion:no-preference){#motd.on{animation:motdIn .5s ease-out}}
  @keyframes motdIn{from{opacity:0}to{opacity:1}}`;
  const st = document.createElement("style");
  st.textContent = css;
  document.head.appendChild(st);

  const el = document.createElement("div");
  el.id = "motd";
  el.className = "loading";
  el.innerHTML =
    '<div class="m-ico"></div><div class="m-body">' +
    '<div class="m-head"><span class="m-title"></span><span class="m-date"></span></div>' +
    '<div class="m-msg"></div><div class="m-cd" hidden></div></div>';
  const q = (s) => el.querySelector(s);
  const eIco = q(".m-ico"),
    eTitle = q(".m-title"),
    eDate = q(".m-date"),
    eMsg = q(".m-msg"),
    eCd = q(".m-cd");
  eMsg.textContent = MOTD.LOADING_TEXT;
  eIco.textContent = "⏳";
  (document.getElementById("very_start_bg2") || document.body).appendChild(el);

  function fit() {
    const host = el.parentElement;
    const w =
      host && host !== document.body ? host.clientWidth : window.innerWidth;
    const phone = document.documentElement.classList.contains("is-phone");
    const fs = Math.max(
      phone ? 6.5 : 8,
      Math.min(phone ? 13 : 22, w * (phone ? 0.017 : 0.031)),
    );
    el.style.fontSize = fs.toFixed(2) + "px";
  }
  fit();
  if (window.ResizeObserver && el.parentElement)
    new ResizeObserver(fit).observe(el.parentElement);
  window.addEventListener("resize", fit, { passive: true });
  setInterval(fit, 1500);

  if (MOTD.PHONE_COLLAPSIBLE) {
    el.addEventListener("click", () => {
      if (document.documentElement.classList.contains("is-phone"))
        el.classList.toggle("min");
    });
  }

  let ready = true;
  function sync() {
    el.classList.toggle("on", ready);
  }
  sync();

  const IMG_RE =
    /^(https?:\/\/|data:image\/|\/|\.{1,2}\/)|\.(png|jpe?g|gif|webp|svg|ico|avif)(\?|#|$)/i;
  function isImg(v) {
    return typeof v === "string" && IMG_RE.test(v.trim());
  }
  function iconNode(v) {
    if (isImg(v)) {
      const im = document.createElement("img");
      im.src = v.trim();
      im.alt = "";
      im.draggable = false;
      return im;
    }
    return document.createTextNode(v || "");
  }
  const p2 = (n) => String(n).padStart(2, "0");
  function keys(d) {
    return {
      md: p2(d.getMonth() + 1) + "-" + p2(d.getDate()),
      dmy: p2(d.getDate()) + "-" + p2(d.getMonth() + 1) + "-" + d.getFullYear(),
    };
  }

  function dayPick(arr, now, salt) {
    if (!Array.isArray(arr)) return arr;
    if (!arr.length) return undefined;
    if (!MOTD.RANDOM_PER_DAY) return arr[0];
    let h =
      (now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate()) ^
      (salt || 0);
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return arr[(h >>> 0) % arr.length];
  }

  function resolve(entry, now, salt) {
    if (!entry) return {};
    const out = Object.assign({}, entry);
    const src = entry.messages !== undefined ? entry.messages : entry.message;
    delete out.messages;
    let pick = dayPick(src, now, salt);
    if (pick && typeof pick === "object") Object.assign(out, pick);
    else if (pick !== undefined) out.message = pick;
    return out;
  }
  function pickMessage(data, now) {
    const k = keys(now);
    const base = Object.assign(
      {},
      MOTD.FALLBACK,
      resolve(data.default, now, 1),
    );
    const md = data.month_day && data.month_day[k.md];
    const dmy = data.day_month_year && data.day_month_year[k.dmy];
    return Object.assign(base, resolve(md, now, 2), resolve(dmy, now, 3));
  }
  function fmtLeft(ms) {
    let s = Math.max(0, Math.floor(ms / 1000));
    const d = Math.floor(s / 86400);
    s -= d * 86400;
    const h = Math.floor(s / 3600);
    s -= h * 3600;
    const m = Math.floor(s / 60);
    s -= m * 60;
    return (d ? d + "d " : "") + p2(h) + ":" + p2(m) + ":" + p2(s);
  }

  const MOON = (function () {
    const DEG = Math.PI / 180,
      DAY_MS = 86400000,
      SYNODIC = 29.530588853;
    const EPOCH_JDE = 2451550.09765,
      DELTA_T_S = 69.2;
    const sinD = (x) => Math.sin(x * DEG);
    const norm = (x) => {
      x %= 360;
      return x < 0 ? x + 360 : x;
    };
    const COMMON = [
      [-0.00111, 0, 1, 0, -2],
      [-0.00057, 0, 1, 0, 2],
      [0.00056, 1, 2, 1, 0],
      [-0.00042, 0, 3, 0, 0],
      [0.00042, 1, 0, 1, 2],
      [0.00038, 1, 0, 1, -2],
      [-0.00024, 1, 2, -1, 0],
      [-0.00007, 0, 1, 2, 0],
      [0.00004, 0, 2, 0, -2],
      [0.00004, 0, 0, 3, 0],
      [0.00003, 0, 1, 1, -2],
      [0.00003, 0, 2, 0, 2],
      [-0.00003, 0, 1, 1, 2],
      [0.00003, 0, 1, -1, 2],
      [-0.00002, 0, 1, -1, -2],
      [-0.00002, 0, 3, 1, 0],
      [0.00002, 0, 4, 0, 0],
    ];
    const NEW = [
      [-0.4072, 0, 1, 0, 0],
      [0.17241, 1, 0, 1, 0],
      [0.01608, 0, 2, 0, 0],
      [0.01039, 0, 0, 0, 2],
      [0.00739, 1, 1, -1, 0],
      [-0.00514, 1, 1, 1, 0],
      [0.00208, 2, 0, 2, 0],
    ].concat(COMMON);
    const FULL = [
      [-0.40614, 0, 1, 0, 0],
      [0.17302, 1, 0, 1, 0],
      [0.01614, 0, 2, 0, 0],
      [0.01043, 0, 0, 0, 2],
      [0.00734, 1, 1, -1, 0],
      [-0.00515, 1, 1, 1, 0],
      [0.00209, 2, 0, 2, 0],
    ].concat(COMMON);
    function phaseTime(k, phase) {
      const K = k + phase,
        T = K / 1236.85,
        T2 = T * T,
        T3 = T2 * T,
        T4 = T3 * T;
      let jde =
        EPOCH_JDE +
        SYNODIC * K +
        0.0001337 * T2 -
        0.00000015 * T3 +
        0.00000000073 * T4;
      const M = norm(
        2.5534 + 29.1053567 * K - 0.0000014 * T2 - 0.00000011 * T3,
      );
      const Mp = norm(
        201.5643 +
          385.81693528 * K +
          0.0107582 * T2 +
          0.00001238 * T3 -
          0.000000058 * T4,
      );
      const F = norm(
        160.7108 +
          390.67050284 * K -
          0.0016118 * T2 -
          0.00000227 * T3 +
          0.000000011 * T4,
      );
      const Om = norm(
        124.7746 - 1.5637558 * K + 0.0020672 * T2 + 0.00000215 * T3,
      );
      const E = 1 - 0.002516 * T - 0.0000074 * T2;
      let corr = -0.00017 * sinD(Om);
      for (const [c, ep, a, b, f] of phase === 0 ? NEW : FULL)
        corr += c * Math.pow(E, ep) * sinD(a * Mp + b * M + f * F);
      jde += corr;
      const A = [
        [299.77 + 0.107408 * K - 0.000325 * T2, 0.000325],
        [251.88 + 0.016321 * K, 0.000165],
        [251.83 + 26.651886 * K, 0.000164],
        [349.42 + 36.412478 * K, 0.000126],
        [84.66 + 18.206239 * K, 0.00011],
        [141.74 + 53.303771 * K, 0.000062],
        [207.14 + 2.453732 * K, 0.00006],
        [154.84 + 7.30686 * K, 0.000056],
        [34.52 + 27.261239 * K, 0.000047],
        [207.19 + 0.121824 * K, 0.000042],
        [291.34 + 1.844379 * K, 0.00004],
        [161.72 + 24.198154 * K, 0.000037],
        [239.56 + 25.513099 * K, 0.000035],
        [331.55 + 3.592518 * K, 0.000023],
      ];
      for (const [arg, c] of A) jde += c * sinD(arg);
      return (jde - 2440587.5) * DAY_MS - DELTA_T_S * 1000;
    }
    const lunation = (ts) =>
      Math.floor((ts / DAY_MS + 2440587.5 - EPOCH_JDE) / SYNODIC);
    return { phaseTime, lunation };
  })();

  const HOUR = 3600000,
    DAY = 86400000;
  const num = (v, d) => (typeof v === "number" && isFinite(v) ? v : d);

  function collectCandidates(d, now) {
    const t = now.getTime(),
      out = [];

    const L = (x, def) => {
      const o = Object.assign({}, def);
      for (const k in x) if (typeof x[k] === "string") o[k] = x[k];
      return o;
    };

    if (MOTD.SHOW_THEMES && d.show_board_theme !== false)
      for (const x of Array.isArray(d.themes) ? d.themes : []) {
        const from = Date.parse(x.from),
          to = Date.parse(x.to);
        if (isNaN(from) || isNaN(to)) continue;
        out.push({
          from,
          to,
          name: x.name || "Board theme",
          icon: x.icon,
          before: num(x.show_before_days, MOTD.DEFAULT_UPCOMING_DAYS) * DAY,
          after: num(x.visible_hours_after, 0) * HOUR,
          lines: L(
            {
              before: x.line_before,
              active: x.line_active,
              after: x.line_after,
            },
            {
              before: "{icon} {name} starts in {left}",
              active: "{icon} {name} ends in {left}",
            },
          ),
          off: {
            before: !MOTD.SHOW_UPCOMING_THEME,
            active: !MOTD.SHOW_ACTIVE_THEME,
          },
        });
      }

    if (MOTD.SHOW_EVENTS)
      for (const x of Array.isArray(d.events) ? d.events : []) {
        const days = num(x.duration_days, 1),
          before = num(x.appear_days_before, MOTD.DEFAULT_EVENT_DAYS) * DAY;
        const lines = L(
          { before: x.line_before, active: x.line_active, after: x.line_after },
          {
            before: "{icon} {name} in {left}",
            active: "{icon} Happy {name}! {left} left",
          },
        );
        const push = (from, to) =>
          out.push({
            from,
            to,
            name: x.name,
            icon: x.icon,
            before,
            after: num(x.visible_hours_after, 0) * HOUR,
            lines,
          });
        if (x.from && x.to) {
          const f = Date.parse(x.from),
            e = Date.parse(x.to);
          if (!isNaN(f) && !isNaN(e)) push(f, e);
        } else if (/^\d{2}-\d{2}$/.test(x.date || "")) {
          const [mm, dd] = x.date.split("-").map(Number);
          for (const y of [
            now.getFullYear() - 1,
            now.getFullYear(),
            now.getFullYear() + 1,
          ]) {
            const f = new Date(y, mm - 1, dd).getTime();
            push(f, new Date(y, mm - 1, dd + days).getTime());
          }
        } else if (/^\d{4}-\d{2}-\d{2}$/.test(x.date || "")) {
          const [y, mm, dd] = x.date.split("-").map(Number);
          push(
            new Date(y, mm - 1, dd).getTime(),
            new Date(y, mm - 1, dd + days).getTime(),
          );
        }
      }

    if (MOTD.SHOW_COUNTDOWNS)
      for (const x of Array.isArray(d.countdowns) ? d.countdowns : []) {
        if (!x || x.enabled === false) continue;
        const at = Date.parse(x.to);
        if (isNaN(at) || typeof x.text !== "string") continue;
        const tpl = (str) =>
          String(str)
            .replace(/%%/g, "\u0000")
            .replace(/%s/g, "{left}")
            .replace(/\u0000/g, "%");
        const pre = x.icon ? "{icon} " : "";
        let before = Infinity;
        if (x.from && !isNaN(Date.parse(x.from)))
          before = at - Date.parse(x.from);
        else if (typeof x.appear_days_before === "number")
          before = x.appear_days_before * DAY;
        out.push({
          from: at,
          to: at,
          name: x.name || "",
          icon: x.icon,
          before,
          after: x.text_after ? num(x.visible_hours_after, 24) * HOUR : 0,
          lines: {
            before: pre + tpl(x.text),
            after: x.text_after ? pre + tpl(x.text_after) : null,
          },
        });
      }

    const mc = d.moonlight;
    if (MOTD.SHOW_MOON && mc && mc.enabled !== false) {
      const presets = mc.presets || {};
      const PH = { newmoon: 0, fullmoon: 0.5 };
      const k0 = MOON.lunation(t);
      for (const key of Object.keys(PH)) {
        const pr = presets[key] || {};
        if (pr.enabled === false) continue;
        const before =
          num(pr.appear_hours_before, num(mc.appear_hours_before, 48)) * HOUR;
        const after =
          num(pr.visible_hours_after, num(mc.visible_hours_after, 30)) * HOUR;
        const flag = (name) => mc[name] !== false && pr[name] !== false;
        const astroOn = flag("show_astral_event");
        const cardOn = flag("show_card_duration");
        const cardBefore =
          num(pr.card_hours_before, num(mc.card_hours_before, 30)) * HOUR;
        const cardAfter =
          num(pr.card_hours_after, num(mc.card_hours_after, 30)) * HOUR;
        const nm = pr.name || (key === "newmoon" ? "New Moon" : "Full Moon");
        const ic = pr.icon || (key === "newmoon" ? "🌑" : "🌕");
        for (let k = k0 - 1; k <= k0 + 2; k++) {
          const at = MOON.phaseTime(k, PH[key]);
          // astral event: counts down to the real moon phase
          if (astroOn)
            out.push({
              from: at,
              to: at,
              name: nm,
              icon: ic,
              before,
              after,
              lines: L(
                { before: pr.line_before, after: pr.line_after },
                {
                  before: "{icon} {name} rises in {left}",
                  after:
                    "{icon} " + (mc.expired || "Astral event has occurred"),
                },
              ),
            });
          // card duration: card window = phase - card_hours_before .. phase + card_hours_after
          if (cardOn)
            out.push({
              from: at - cardBefore,
              to: at + cardAfter,
              name: nm,
              icon: ic,
              before: Math.max(0, before - cardBefore),
              after: 0,
              lines: L(
                {
                  before: pr.card_line_before ?? mc.card_line_before,
                  active: pr.card_line_active ?? mc.card_line_active,
                },
                {
                  before: "{icon} {name} card available in {left}",
                  active: "{icon} {name} card leaves in {left}",
                },
              ),
            });
        }
      }
    }
    return out;
  }

  function pickLines(d, now) {
    const t = now.getTime(),
      found = [];
    for (const c of collectCandidates(d, now)) {
      let state = null,
        at = 0,
        key = 0;
      if (c.to > c.from && t >= c.from && t < c.to) {
        state = "active";
        at = c.to;
        key = c.to - t - 1;
      } else if (t < c.from && c.from - t <= c.before) {
        state = "before";
        at = c.from;
        key = c.from - t;
      } else if (t >= c.to && t - c.to <= c.after) {
        state = "after";
        at = c.to + c.after;
        key = t - c.to;
      }
      if (!state || (c.off && c.off[state])) continue;
      const tpl = c.lines[state];
      if (!tpl) continue;
      found.push({ key, at, tpl, c, state });
    }
    found.sort((a, b) => a.key - b.key);
    return MOTD.MAX_LINES > 0 ? found.slice(0, MOTD.MAX_LINES) : found;
  }
  const lineSig = (pks) =>
    pks.map((p) => (p.c.name || "") + "|" + p.state + "|" + p.at).join(";");

  function lineNodes(tpl, c, leftEl) {
    const parts = [];
    tpl.split(/(\{\w+\})/).forEach((tok) => {
      if (tok === "{icon}") {
        if (c.icon) parts.push(iconNode(c.icon));
      } else if (tok === "{name}") parts.push(c.name || "");
      else if (tok === "{left}") parts.push(leftEl);
      else if (tok) parts.push(tok);
    });
    return parts;
  }

  function nowMs() {
    try {
      if (
        typeof Clock !== "undefined" &&
        Clock &&
        typeof Clock.now === "function"
      ) {
        const v = Clock.now();
        if (typeof v === "number" && isFinite(v)) return v;
      }
    } catch (e) {}
    return Date.now();
  }
  function resetStart(ms) {
    const H = MOTD.RESET_HOUR,
      M = MOTD.RESET_MINUTE;
    const d = new Date(ms);
    if (MOTD.RESET_UTC) {
      let b = Date.UTC(
        d.getUTCFullYear(),
        d.getUTCMonth(),
        d.getUTCDate(),
        H,
        M,
      );
      if (b > ms) b -= 86400000;
      return b;
    }
    let b = new Date(d.getFullYear(), d.getMonth(), d.getDate(), H, M);
    if (b.getTime() > ms)
      b = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, H, M);
    return b.getTime();
  }
  function logicalDate(ms) {
    const b = new Date(resetStart(ms));
    return MOTD.RESET_UTC
      ? new Date(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate(), 12)
      : new Date(b.getFullYear(), b.getMonth(), b.getDate(), 12);
  }

  let data = null;
  let cur = null;
  function render() {
    const nowT = nowMs();
    const now = new Date(nowT);
    const m = pickMessage(data, logicalDate(nowT));
    el.classList.remove("loading");
    eIco.style.display = MOTD.SHOW_ICON ? "" : "none";
    eIco.replaceChildren(iconNode(m.icon));
    eIco.classList.toggle("img", isImg(m.icon));
    eTitle.textContent = MOTD.SHOW_TITLE ? m.title || "" : "";
    eTitle.style.display = MOTD.SHOW_TITLE ? "" : "none";
    eDate.textContent = MOTD.SHOW_DATE
      ? now.toLocaleDateString(undefined, {
          day: "numeric",
          month: "short",
          year: "numeric",
        })
      : "";
    eMsg.textContent = m.message || "";

    const pks = MOTD.SHOW_COUNTDOWN ? pickLines(data, now) : [];
    cur = {
      lines: [],
      sig: lineSig(pks),
      day: resetStart(nowT),
      off: nowT - Date.now(),
      recheckAt: nowT + 30000,
    };
    if (!pks.length) {
      eCd.hidden = true;
      eCd.replaceChildren();
      return;
    }
    eCd.hidden = false;
    eCd.replaceChildren(
      ...pks.map((pk) => {
        const row = document.createElement("div");
        row.className = "m-line";
        const b = document.createElement("b");
        b.textContent = fmtLeft(pk.at - nowT);
        row.replaceChildren(...lineNodes(pk.tpl, pk.c, b));
        cur.lines.push({
          at: pk.at,
          b,
          hasLeft: pk.tpl.indexOf("{left}") >= 0,
        });
        return row;
      }),
    );
  }

  function loop() {
    if (!data || !cur) return;
    const t = nowMs();
    const off = t - Date.now();
    if (Math.abs(off - cur.off) > 1500) {
      render();
      return;
    }
    if (t >= cur.recheckAt) {
      cur.recheckAt = t + 30000;
      const pks = MOTD.SHOW_COUNTDOWN ? pickLines(data, new Date(t)) : [];
      if (lineSig(pks) !== cur.sig) {
        render();
        return;
      }
    }
    if (resetStart(t) !== cur.day) {
      cur.day = resetStart(t);
      if (MOTD.REFRESH_ON_RESET) refresh();
      else render();
      return;
    }
    for (const l of cur.lines) {
      const left = l.at - t;
      if (left <= 0) {
        render();
        return;
      }
      if (l.hasLeft) l.b.textContent = fmtLeft(left);
    }
  }
  setInterval(loop, 1000);

  function looksLikeJson(u8) {
    let i = 0;
    if (u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) i = 3;
    while (
      i < u8.length &&
      (u8[i] === 0x20 || u8[i] === 0x0a || u8[i] === 0x0d || u8[i] === 0x09)
    )
      i++;
    return u8[i] === 0x7b;
  }
  async function inflateRaw(u8) {
    if (typeof DecompressionStream === "function") {
      const stream = new Blob([u8])
        .stream()
        .pipeThrough(new DecompressionStream("deflate-raw"));
      return await new Response(stream).text();
    }

    const fn = window.decompressBase64 || window.decompressBase64_init;
    if (typeof fn === "function") {
      let bin = "";
      for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
      return await fn(btoa(bin));
    }
    throw new Error("cannot unpack .bin: no DecompressionStream");
  }
  async function parsePayload(buf, url) {
    const u8 = new Uint8Array(buf);
    const asJson = () => JSON.parse(new TextDecoder().decode(u8));
    const asPacked = async () => JSON.parse(await inflateRaw(u8));

    const order = looksLikeJson(u8)
      ? [
          ["text", asJson],
          ["bin", asPacked],
        ]
      : [
          ["bin", asPacked],
          ["text", asJson],
        ];
    let err;
    for (const [name, fn] of order) {
      try {
        const j = await fn();
        console.log("[MOTD] format:", name);
        return j;
      } catch (e) {
        err = e;
      }
    }
    throw err;
  }
  async function loadFirst(urls, force) {
    let last;
    for (const u of urls) {
      try {
        console.log("[MOTD] source:", u);
        const r = await fetch(u, { cache: force ? "reload" : "no-cache" });
        if (!r.ok) throw new Error(u + " -> " + r.status);
        return await parsePayload(await r.arrayBuffer(), u);
      } catch (e) {
        last = e;
        console.warn("[MOTD] failed:", u, e);
      }
    }
    throw last || new Error("no motd source");
  }

  const isDev =
    MOTD.USE_LOCAL_ON_DEV &&
    /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) &&
    MOTD.LOCAL_PORTS.indexOf(location.port) >= 0;
  function fetchData(force) {
    const bust = force || MOTD.CACHE_BUST ? "?t=" + Date.now() : "";
    const urls = (isDev ? MOTD.URLS_LOCAL : MOTD.URLS_REMOTE).map(
      (u) => u + bust,
    );
    return loadFirst(urls, force);
  }

  let refreshing = false;
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      const j = await fetchData(true);
      if (j.enabled === false) ready = false;
      else {
        ready = true;
        data = j;
      }
    } catch (e) {
      console.warn("[MOTD] refresh failed, keeping previous data", e);
    } finally {
      refreshing = false;
      sync();
      if (data) render();
    }
  }

  fetchData(false)
    .then((j) => {
      if (j.enabled === false) {
        ready = false;
        sync();
        return;
      }
      data = j;
      render();
    })
    .catch((e) => {
      console.warn("[MOTD] load failed", e);
      if (MOTD.HIDE_ON_FAIL) {
        ready = false;
        sync();
        return;
      }
      data = {};
      render();
    });
})();
