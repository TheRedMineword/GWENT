(() => {
  const REPO = "theredmineword/GWENT";
  let rec = null,
    lastState = "",
    timer = 0,
    saving = false,
    watcher = null,
    sha = "HEAD";
  const pending = new Set(),
    ids = new WeakMap();
  let nextId = 0;
  const history = [];
  const KEEP = 5;
  const idOf = (c) => ids.get(c) || (ids.set(c, ++nextId), nextId);
  const fog = () => get(() => FogOfWar.active, false);
  const get = (f, d = null) => {
    try {
      return f() ?? d;
    } catch {
      return d;
    }
  };
  const isLocal = (u) => /^(blob:|data:)/.test(u);

  const db = () =>
    new Promise((ok, no) => {
      const r = indexedDB.open("gwentReplay", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("s");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  async function idb(mode, fn) {
    const d = await db();
    return new Promise((ok, no) => {
      const t = d.transaction("s", mode),
        q = fn(t.objectStore("s"));
      t.oncomplete = () => {
        d.close();
        ok(q.result);
      };
      t.onerror = () => {
        d.close();
        no(t.error);
      };
    });
  }
  async function saveHistory() {
    for (;;) {
      try {
        await idb("readwrite", (s) => s.put(history, "history"));
        return;
      } catch (e) {
        console.warn("[replay] storage full", e);
        if (history.length < 2) return;
        history.pop();
      }
    }
  }
  function save() {
    if (saving || !rec) return;
    saving = true;
    setTimeout(() => {
      saving = false;
      if (rec) idb("readwrite", (s) => s.put(rec, "last")).catch(console.warn);
    });
  }

  const gzip = (text) =>
    new Response(
      new Blob([text]).stream().pipeThrough(new CompressionStream("gzip")),
    ).blob();
  const base64 = (blob) =>
    new Promise((ok) => {
      const f = new FileReader();
      f.onload = () => ok(f.result.split(",")[1]);
      f.readAsDataURL(blob);
    });
  async function load(n = 0) {
    if (history[n])
      return JSON.parse(
        await new Response(
          history[n].z.stream().pipeThrough(new DecompressionStream("gzip")),
        ).text(),
      );
    return idb("readonly", (s) => s.get("last")).catch(() => null);
  }

  const ready = (async () => {
    const stored = await idb("readonly", (s) => s.get("history"));
    if (stored) return void history.push(...stored);
    const r = await idb("readonly", (s) => s.get("last"));
    if (r?.meta) {
      history.push({ meta: r.meta, z: await gzip(JSON.stringify(r)) });
      await saveHistory();
    }
  })().catch((e) => console.warn("[replay]", e));

  const toData = async (url) => {
    const r = await fetch(url, { cache: "force-cache" });
    if (!r.ok) throw new Error(r.status);
    const blob = await r.blob();
    return new Promise((ok) => {
      const f = new FileReader();
      f.onload = () => ok(f.result);
      f.readAsDataURL(blob);
    });
  };
  function asset(url) {
    if (!url || !rec) return null;
    if (url.startsWith(location.origin))
      url = url.slice(
        location.origin.length + location.pathname.replace(/[^/]*$/, "").length,
      );
    let k = rec.keys[url];
    if (k) return k;
    k = rec.keys[url] = "a" + Object.keys(rec.keys).length;
    rec.assets[k] = url;
    const discord = /discord(app)?\.(com|net)\//.test(url);
    if (url.startsWith("blob:") || discord) {
      const r = rec;
      const p = toData(url)
        .then((d) => (r.assets[k] = d))
        .catch(() => (r.assets[k] = discord ? url : ""));
      pending.add(p);
      p.finally(() => {
        pending.delete(p);
        if (r === rec) save();
      });
    }
    return k;
  }
  const bg = (el) => {
    if (!el) return null;
    let v = el.style?.backgroundImage;
    if (!v || v === "none") v = getComputedStyle(el).backgroundImage;
    const layers = [...(v || "").matchAll(/url\((["']?)(.*?)\1\)/g)].map((m) =>
      asset(m[2]),
    );
    return layers.length ? layers : null;
  };

  const pfpOf = (id) => {
    const v = document
      .querySelector(`#stats-${id} .profile-img`)
      ?.style.getPropertyValue("--pfp-url");
    const url = /url\(["']?(.*?)["']?\)/.exec(v || "")?.[1];
    return url ? [asset(url)] : null;
  };
  const hidden = (c) =>
    fog() &&
    (get(() => FogOfWar.hides(c)) ||
      !!c.elem?.closest("#field-op, #grave-op, #leader-op"));
  const plain = (t) =>
    String(t || "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/?[a-z][^>]*>/gi, "")
      .replace(/^-# /gm, "")
      .replace(/\*+/g, "")
      .trim();
  function infoOf(c) {
    const key = idOf(c) + "|" + c.name;
    if (rec && !rec.info[key])
      rec.info[key] = {
        card: {
          name: c.name,
          filename: c.filename,
          faction: c.faction,
          row: c.row,
          hero: !!c.hero,
          istrapcard: !!c.istrapcard,
        },
        base: c.basePower ?? null,
        abilities: [...(c.abilities || [])],
      };
    return key;
  }
  const card = (c) =>
    hidden(c)
      ? [
          asset(
            /url\(["']?(.*?)["']?\)/.exec(
              get(() => FogOfWar.unknownImage(), ""),
            )?.[1],
          ),
          "Unknown",
          null,
          idOf(c),
          "Unknown",
        ]
      : [
          bg(c.elem),
          c.name,
          c.power ?? null,
          idOf(c),
          c.name_english || c.name,
          infoOf(c),
        ];
  const cards = (list) => (list || []).map(card);
  function side(p, id, showHand) {
    const hand = get(() => p.hand.cards, []);
    return {
      name:
        get(
          () =>
            document.querySelector(
              `#stats-${id} [id^="name"], #stats-${id} .profile-name`,
            ).textContent,
        ) || get(() => p.name, id),
      pfp:
        pfpOf(id) ||
        bg(document.querySelector(`#stats-${id} .profile-img`)) ||
        bg(document.querySelector(`#stats-${id} .profile-img > *`)),
      hp: get(() => p.health, 0),
      total: get(() => p.total, 0),
      passed: !!get(() => p.passed),
      deck: get(() => p.deck.cards.length, 0),
      grave: get(() => p.grave.cards.length, 0),
      leader: get(() => card(p.leader)),
      used: get(() => !p.leaderAvailable, false),
      hand: showHand ? cards(hand) : hand.length,
    };
  }
  function cutout() {
    const f = document.getElementById("mobile-frame");
    const a = f?.querySelector(".mf-a"),
      b = f?.querySelector(".mf-b");
    const one = bg(a);
    if (!one) return null;
    return {
      a: one,
      b: bg(b),
      fit: a.style.backgroundSize || "cover",
      mirror: f.classList.contains("mirror"),
      dim: f.classList.contains("dim"),
    };
  }
  function snapshot() {
    const rows = get(() => board.row, []);
    return {
      fog: fog(),
      me: side(
        get(() => player_me),
        "me",
        true,
      ),
      op: side(
        get(() => player_op),
        "op",
        false,
      ),
      rows: rows.map((r) => ({
        total: r.total ?? 0,
        cards: cards(r.cards),
        special: get(() => card(r.special)),
        wx: bg(get(() => r.elem_parent.querySelector(".row-weather"))),
      })),
      weather: get(() => cards(weather.cards), []),
      bucket: get(() => (game.usebucket ? cards(Bucket.cards) : []), []),
      bucketBg: get(() => {
        if (!game.usebucket) return null;
        const url = /url\(["']?(.*?)["']?\)/.exec(
          getComputedStyle(
            document.querySelector("#bucket .field-row-sub"),
            "::before",
          ).backgroundImage,
        )?.[1];
        return [asset(url || "img/icons/bucket.png")];
      }),
      board: bg(document.querySelector("main")),
      back: bg(document.querySelector(".deck-bg")),
      cut: cutout(),
    };
  }
  function tick() {
    if (!rec) return;
    try {
      const s = snapshot(),
        j = JSON.stringify(s);
      if (j !== lastState) {
        lastState = j;
        rec.events.push({ t: Date.now() - rec.start, k: "state", s });
        save();
      }
    } catch (e) {
      console.warn("[replay]", e);
    }
  }
  function log(k, data) {
    if (rec) {
      rec.events.push({ t: Date.now() - rec.start, k, ...data });
      save();
    }
  }
  const schedule = () => {
    if (!timer)
      timer = setTimeout(() => {
        timer = 0;
        tick();
      }, 60);
  };

  const animate = Card.prototype.animate;
  Card.prototype.animate = function (name, ...a) {
    try {
      if (rec && !fog()) {
        tick();
        const u = String(iconURL("anim_" + name));
        log("anim", {
          id: idOf(this),
          a: asset(/url\(["']?(.*?)["']?\)/.exec(u)?.[1] || u),
          grow: a[1] !== false,
        });
      }
    } catch (e) {
      console.warn("[replay]", e);
    }
    return animate.call(this, name, ...a);
  };
  const setImage = window.set_new_image;
  window.set_new_image = function (key, path, ...a) {
    const out = setImage.call(this, key, path, ...a);
    if (rec && (key === "board" || key === "deck")) {
      log("theme", { key, a: asset(path) });
      schedule();
    }
    return out;
  };

  const useLeader = Player.prototype.activateLeader;
  Player.prototype.activateLeader = function (...a) {
    try {
      if (rec) {
        tick();
        log("leader", { me: this === player_me });
      }
    } catch (e) {
      console.warn("[replay]", e);
    }
    return useLeader.apply(this, a);
  };

  const sfx = window.tocar;
  window.tocar = function (name, stopMusic, volume = 1) {
    const out = sfx.call(this, name, stopMusic, volume);
    try {
      if (rec && out !== false && name) {
        const path = "sfx/" + name + ".mp3";
        const src =
          get(() => getTexturePackBlob(path)) ||
          get(() => audio_cache[name]) ||
          path;
        log("sound", {
          a: asset(src.src || src),
          v: Math.min(1, Math.max(0, Number(volume) || 0)),
        });
      }
    } catch (e) {
      console.warn("[replay]", e);
    }
    return out;
  };

  const clean = (t) => String(t || "").replace(/<\/?color[^>]*>/g, "");
  let notifWatcher = null;
  function watchNotifications() {
    notifWatcher?.disconnect();
    const el = get(() => ui.notif_elem.children[0]);
    if (!el) return;
    notifWatcher = new MutationObserver(() => {
      const name = el.id.replace(/^notif-/, "");
      const css = getComputedStyle(el, "::after").content;
      const shown = /^".*"$/s.test(css)
        ? css.slice(1, -1).replace(/\\a ?/gi, "\n").replace(/\\(.)/g, "$1")
        : "";
      const local = clean(
        shown || get(() => getTranslation("ui.notif." + name), name),
      );
      log("notif", {
        name,
        local,
        en: clean(get(() => STRNG.en.ui.notif[name])) || local,
        a: bg(el),
      });
    });
    notifWatcher.observe(el, { attributes: true, attributeFilter: ["id"] });
  }

  function start() {
    if (rec?.rematch) {
      rec.rematch = false;
      log("rematch", {});
      watchNotifications();
      schedule();
      return;
    }
    rec = {
      server: serverInfo(),
      v: 2,
      start: Date.now(),
      sha,
      lang: gameLang(),
      keys: {},
      assets: {},
      info: {},
      events: [],
      result: null,
    };
    lastState = "";
    watcher?.disconnect();
    watcher = new MutationObserver(schedule);
    watcher.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    watchNotifications();
    schedule();
    fetch(`https://api.github.com/repos/${REPO}/commits?per_page=1`)
      .then((r) => r.json())
      .then((j) => {
        sha = j[0].sha;
        if (rec) rec.sha = sha;
      })
      .catch(() => {});
  }
  async function end(reason) {
    if (!rec) return;
    tick();
    const meta = {
      end: Date.now(),
      ms: Date.now() - rec.start,
      reason,
      score: get(
        () => `${2 - player_op.health} : ${2 - player_me.health}`,
        "?",
      ),
      server: rec.server,
      players: get(() => [player_me.name, player_op.name], []),
    };
    rec.meta = meta;
    watcher?.disconnect();
    notifWatcher?.disconnect();
    const r = rec;
    r.result = reason;
    rec = null;
    await Promise.allSettled([...pending]);
    try {
      bundle(r);
    } catch (e) {
      console.warn("[replay]", e);
    }
    await idb("readwrite", (s) => s.put(r, "last")).catch((e) =>
      console.warn("[replay]", e),
    );
    await ready;
    history.unshift({ meta, z: await gzip(JSON.stringify(r)) });
    history.length = Math.min(history.length, KEEP);
    await saveHistory();
  }

  const clone = (v) => get(() => JSON.parse(JSON.stringify(v)), {});
  const gameLang = () => get(() => lang, "en");
  function bundle(r) {
    const cardsUsed = Object.values(r.info).map((i) => i.card);
    const files = [
      ...new Set(cardsUsed.map((c) => String(c.filename).split("?")[0])),
    ];
    const pick = (o, keys) =>
      Object.fromEntries(
        keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]),
      );
    r.i18n = {};
    for (const [l, t] of Object.entries(get(() => STRNG, {}))) {
      if (l === "failure") continue;
      r.i18n[l] = clone({
        card_info: t.card_info,
        factions: t.factions,
        ability: t.ability,
        ui: { notif: t.ui?.notif, replay: t.ui?.replay },
        card: pick(t.card, cardsUsed.map((c) => c.filename).concat(files)),
      });
    }
    r.env = {
      classes: clone(
        pick(
          get(() => card_name_class),
          files,
        ),
      ),
      genders: clone(
        pick(
          get(() => card_gender),
          files.concat("undefined"),
        ),
      ),
      decorators: clone(get(() => classDecorators)),
      fogTurns: get(() => fog_of_war_conf.turns, 2),
      code: [filenameBase, visibleLength, deepClone, card_name_info]
        .map(String)
        .join("\n"),
    };
  }
  const TT = {
    last_session_replay: "Last session replay",
    save_lite: "Save light",
    save_full: "Save heavy",
    export_json: "Export JSON",
    close: "Close",
    download: "Download",
    delete: "Delete",
    confirm_delete: "Confirm delete",
    deleted: "Deleted.",
    delete_failed: "Delete failed. Try again.",
    json_desc: "Raw replay data for debugging.",
    lite_desc: "Light: small file, the replay needs internet.",
    full_desc: "Heavy: offline file with everything inside.",
    developer: "#DEBUG: Developer settings",
    official: "Official config",
    custom: "Custom server config|Dev environment",
    dev: "Dev environment",
    preparing: "Preparing…",
    packing: "Packing files",
    building: "Building HTML…",
    saved: "Saved.",
    not_embedded: "Files left as links:",
    failed: "Export failed. Try again, or save light.",
    none: "No replay saved yet. Finish a match first.",
    last_saved: "Last saved replay",
  };
  const tt = (k) => {
    const key = "ui.replay." + k.replace(/ /g, "_"),
      v = get(() => getTranslation(key));
    return typeof v === "string" && v && !v.includes(key) ? v : TT[k] || k;
  };
  let customHost = "";
  const connect = window.connect_to_custom_server;
  if (connect)
    window.connect_to_custom_server = function (url, ...a) {
      customHost = /^data:/.test(url)
        ? ""
        : get(() => new URL(url, location.href).host, "");
      return connect.call(this, url, ...a);
    };
  const serverInfo = () => {
    if (get(() => IsNowCustom, false))
      return { type: "custom", host: customHost };
    const url = get(() => wsUrl, "");
    return {
      type: /(localhost|127\.0\.0\.1):808[01]/.test(url) ? "dev" : "official",
      host: url.replace(/^wss?:\/\//, ""),
    };
  };
  const metaTag = (m) =>
    "<meta-gwenting>" +
    JSON.stringify(m).replace(
      /[<>&\u007f-\uffff]/g,
      (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
    ) +
    "</meta-gwenting>";

  const debugJson = () =>
    /[?&#]expor+t?jsonreplayshow=1/i.test(location.search + location.hash);

  const raw = (r, p) =>
    `https://raw.githubusercontent.com/${REPO}/${r.sha}/${encodeURI(p.replace(/^(\.?\/)+/, ""))}`;
  const parallel = () => {
    const c = navigator.connection;
    return c && (c.saveData || c.effectiveType !== "4g") ? 2 : 4;
  };
  async function build(r, full, progress) {
    const assets = {},
      src = {},
      list = Object.entries(r.assets);
    let next = 0,
      done = 0,
      failed = 0;
    progress(0, list.length);
    const worker = async () => {
      while (next < list.length) {
        const [k, v] = list[next++];
        if (isLocal(v) || !v) assets[k] = v;
        else {
          const url = /^https?:/.test(v) ? v : raw(r, v);
          assets[k] = url;
          if (full) {
            src[k] = url;
            assets[k] = await toData(v)
              .catch(() => toData(url))
              .catch(() => (failed++, url));
          }
        }
        progress(++done, list.length);
      }
    };
    await Promise.all(Array.from({ length: parallel() }, worker));
    const data = {
      meta: r.meta,
      info: r.info,
      i18n: r.i18n,
      env: r.env,
      events: r.events,
      assets,
      src,
      result: r.result,
      lang: r.lang,
      ost: replay_ost,
    };
    const meta = {
      v: r.v,
      type: full ? "heavy" : "light",
      sha: r.sha,
      lang: r.lang,
      ...r.meta,
    };
    const iconUrl =
      document.querySelector('link[rel~="icon"]')?.href ||
      "https://theredmineword.github.io/GWENT/favicon.ico";
    const icon = await toData(iconUrl).catch(() => iconUrl);
    const html = page(
      await base64(await gzip(JSON.stringify(data))),
      icon,
    ).replace("<!doctype html>", () => "<!doctype html>" + metaTag(meta));
    return { html, failed };
  }
  async function player(packed) {
    const bytes = Uint8Array.from(atob(packed), (c) => c.charCodeAt(0));
    const D = JSON.parse(
      await new Response(
        new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
      ).text(),
    );
    const log = (...a) => console.log("[replay]", ...a);
    const UI = {
      en: "Back|Play|Pause|Next|Save lite copy|Opponent hand|Weather|Hand|Bucket|score|lives|deck|grave|passed|Unknown|Victory|Defeat|Draw|Unfinished|Won by surrender|Lost by surrender|Opponent disconnected|Power|base|Row|Abilities|Official config|Custom server config|Dev environment|Close",
    };
    const KEYS =
      "back|play|pause|next|lite|ophand|weather|hand|bucket|score|lives|deck|grave|passed|unknown|victory|defeat|draw|unfinished|won by surrender|lost by surrender|opponent disconnected|power|base|row|abilities|official|custom|dev|close".split(
        "|",
      );
    const $ = (id) => document.getElementById(id);
    const A = (k) => D.assets[k] || "";
    const states = D.events.filter((e) => e.k === "state");
    let i = 0,
      timeout = null;
    const el = (cls, text) => {
      const d = document.createElement(
        cls === "l" || cls === "p" ? "b" : "div",
      );
      d.className = cls;
      if (text != null) d.textContent = text;
      return d;
    };
    const img = (k) =>
      []
        .concat(k || [])
        .filter(A)
        .map((x) => `url("${A(x)}")`)
        .join(",") || "none";
    const langs = [
      ...new Set(["en", ...Object.keys(UI), ...Object.keys(D.i18n)]),
    ];
    const pickLang = () => {
      for (const want of navigator.languages?.length
        ? navigator.languages
        : [navigator.language || "en"]) {
        const w = want.toLowerCase().replace("_", "-");
        const hit =
          langs.find((l) => l.toLowerCase() === w) ||
          langs.find(
            (l) => l.toLowerCase().split(/[-_]/)[0] === w.split("-")[0],
          );
        if (hit) return hit;
      }
      return "en";
    };
    let lang = pickLang();
    const T = (k) =>
      D.i18n[lang]?.ui?.replay?.[k.replace(/ /g, "_")] ||
      (UI[lang] || UI.en).split("|")[KEYS.indexOf(k)] ||
      k;
    const nested = (o, key) => key.split(".").reduce((v, k) => v?.[k], o);
    const tr = (key) => {
      const v = nested(D.i18n[lang], key) ?? nested(D.i18n.en, key);
      return typeof v === "string"
        ? v.replaceAll("%fogturnsofwar%", D.env.fogTurns)
        : v;
    };
    const plain = (t) =>
      String(t || "")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/?[a-z][^>]*>/gi, "")
        .replace(/^-# /gm, "")
        .replace(/\*+/g, "")
        .trim();
    const E = D.env;
    const nameInfo = new Function(
      "getTranslation",
      "card_name_class",
      "card_gender",
      "classDecorators",
      "console",
      E.code + "\nreturn card_name_info;",
    )((k) => tr(k) ?? k, E.classes, E.genders, E.decorators, {
      log() {},
      warn() {},
      error: console.error,
    });
    const nameOf = (i) =>
      tr("card." + i.card.filename) ||
      tr("card." + i.card.filename.split("?")[0]) ||
      i.card.name;
    const cardEl = ([k, name, pow, id, english, key]) => {
      const c = el("c");
      c.style.backgroundImage = img(k);
      c.title = D.info[key] ? nameOf(D.info[key]) : T("unknown");
      c.dataset.id = id;
      c.onclick = () => details(k, c.title, pow, D.info[key]);
      if (pow != null) c.append(el("p", pow));
      return c;
    };
    const box = (cls, [x, y, w, h], ...kids) => {
      const d = el(cls);
      d.style.cssText = `left:${x}%;top:${y}%;width:${w}%;height:${h}%`;
      d.append(...kids);
      return d;
    };
    const ROW_Y = [1.18, 13.5, 25.82, 39.78, 52.1, 64.42];
    function side(p, me, fogged) {
      const f = box("pfp", [6.66, me ? 62.89 : 25.58, 5.14, 10]);
      f.style.backgroundImage = img(p.pfp);
      const gem = (n) => el("gem" + (n < p.hp ? " on" : ""));
      return [
        f,
        box("t", [12.43, me ? 67.4 : 25.12, 9.73, 2.8], p.name),
        box(
          "hand",
          [12.49, me ? 62.74 : 32.57, 9.6, 3.87],
          el("t", `${T("hand")}: ${me ? p.hand.length : p.hand}`),
          gem(1),
          gem(0),
        ),
        box(
          "score",
          [22.23, me ? 65.53 : 28.22, 2.81, 5],
          String(fogged ? "?" : p.total),
        ),
        ...(p.passed
          ? [box("t mid", [0, me ? 59.3 : 37, 23.45, 2.8], T("passed"))]
          : []),
        ...(p.leader
          ? [
              box("z", [7.29, me ? 77.22 : 7.55, 5.24, 12.5], cardEl(p.leader)),
            ].map((d) => (p.used && d.classList.add("used"), d))
          : []),
        box(
          "pile",
          [80.36, me ? 76.44 : 6.5, 5.8, 13.5],
          `${T("grave")}\n${p.grave}`,
        ),
        box(
          "pile",
          [89.71, me ? 76.4 : 6.47, 5.8, 13.5],
          `${T("deck")}\n${p.deck}`,
        ),
      ];
    }
    const cues = states.map(() => []);
    let at = -1;
    D.events.forEach((e, n) => {
      if (e.k === "state") return void at++;
      if (!["sound", "anim", "notif", "leader"].includes(e.k)) return;
      let to = at;
      if (e.k === "sound") {
        const next = D.events
          .slice(n + 1)
          .find((x) => x.k === "state" || x.k === "anim");
        if (next?.k === "state" && next.t - e.t <= 1000)
          ((to = at + 1), (e.lead = true));
      }
      cues[Math.max(0, to)]?.push(e);
    });
    const MOVE = 600,
      NOTE = 1800;
    let moving = 0,
      timers = [];
    function enter(before) {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const speed = +$("speed").value;
      let moved = false;
      document.querySelectorAll("#game .c").forEach((c) => {
        const a = before.get(c.dataset.id),
          b = c.getBoundingClientRect();
        if (!a)
          return (
            (moved = true),
            void c.animate(
              [
                {
                  opacity: 0,
                  transform: "translateY(-12%) scale(1.35)",
                  zIndex: 6,
                },
                { opacity: 1, transform: "none", zIndex: 6 },
              ],
              { duration: MOVE / speed, easing: "ease-out" },
            )
          );
        const x = a.left - b.left,
          y = a.top - b.top;
        if (Math.abs(x) < 1 && Math.abs(y) < 1) return;
        moved = true;
        c.animate(
          [
            {
              transformOrigin: "0 0",
              transform: `translate(${x}px,${y}px) scale(${a.width / b.width || 1})`,
              zIndex: 6,
            },
            { transformOrigin: "0 0", transform: "none", zIndex: 6 },
          ],
          { duration: MOVE / speed, easing: "ease-in-out" },
        );
      });
      return moved;
    }
    function frame(board) {
      let f = $("cut");
      if (!f) {
        f = el("");
        f.id = "cut";
        f.append(el(""), el(""));
        document.body.prepend(f);
      }
      const s = states[i]?.s;
      if (!s) return;
      const c = s.cut || {
        a: board,
        b: board,
        fit: "cover",
        mirror: true,
        dim: true,
      };
      const r = $("game").getBoundingClientRect(),
        W = document.documentElement.clientWidth,
        H = innerHeight;
      const sides =
        r.left > H - r.height - $("game").nextElementSibling.offsetHeight;
      const rects = sides
        ? [
            [0, 0, r.left, H],
            [r.right, 0, W - r.right, H],
          ]
        : [
            [0, 0, W, r.top],
            [0, r.bottom, W, H - r.bottom],
          ];
      f.className = c.dim ? "dim" : "";
      [...f.children].forEach((d, n) => {
        const [x, y, w, h] = rects[n];
        d.style.cssText = `left:${x}px;top:${y}px;width:${Math.max(0, w)}px;height:${Math.max(0, h)}px`;
        d.style.backgroundImage = img(n ? c.b || c.a : c.a);
        d.style.backgroundSize = c.fit;
        d.style.backgroundPosition = sides
          ? n && !c.mirror
            ? "left center"
            : "right center"
          : n && !c.mirror
            ? "center top"
            : "center bottom";
        if (n && c.mirror)
          d.style.transform = sides ? "scaleX(-1)" : "scaleY(-1)";
      });
    }
    const weatherEl = (at, k) => {
      const d = box("wx", at);
      d.style.backgroundImage = img(k);
      return d;
    };
    function show(n, animated) {
      const before =
        animated &&
        new Map(
          [...document.querySelectorAll("#game .c")].map((c) => [
            c.dataset.id,
            c.getBoundingClientRect(),
          ]),
        );
      i = Math.max(0, Math.min(states.length - 1, n));
      const s = states[i]?.s;
      if (!s) return;
      const rows = s.rows.slice(0, 6).flatMap((r, n) => {
        const y = ROW_Y[n],
          veil = s.fog && n < 3;
        return [
          box(
            "score row-score" + (veil ? " veil" : ""),
            [26.8, y + 3.6, 2.5, 4.5],
            String(s.fog ? "?" : r.total),
          ),
          box(
            "z" + (veil ? " veil" : ""),
            [36.82, y, 42.21, 11.7],
            ...r.cards.map(cardEl),
          ),
          ...(r.special
            ? [
                box(
                  "z" + (veil ? " veil" : ""),
                  [29.65, y, 7.04, 11.7],
                  cardEl(r.special),
                ),
              ]
            : []),
          ...(r.wx ? [weatherEl([29.52, y + 0.6, 49.48, 11.7], r.wx)] : []),
        ];
      });
      const theme = D.events
        .filter(
          (e) => e.k === "theme" && e.key === "board" && e.t <= states[i].t,
        )
        .pop();
      $("game").style.backgroundImage = img(theme ? theme.a : s.board);
      frame(theme ? theme.a : s.board);
      $("game").replaceChildren(
        ...side(s.op, false, s.fog),
        ...side(s.me, true, s.fog),
        ...rows,
        box("z", [7.39, 41.16, 14.55, 12.75], ...s.weather.map(cardEl)),
        box("z", [30.23, 78.04, 48.56, 11.83], ...s.me.hand.map(cardEl)),
        ...(s.bucketBg || s.bucket.length
          ? [box("z bucket", [81, 33.1, 12, 13], ...s.bucket.map(cardEl))]
          : []),
      );
      const bucket = document.querySelector("#game .bucket");
      if (bucket) bucket.style.backgroundImage = img(s.bucketBg);
      if (i === states.length - 1 && D.meta) {
        const m = D.meta,
          time = `${Math.floor(m.ms / 60000)}:${String(Math.floor(m.ms / 1000) % 60).padStart(2, "0")}`;
        $("game").prepend(
          el(
            "final",
            `${T(D.result)}\n${m.players.join(" vs ")}\n${m.score} | ${time} | ${new Date(m.end).toLocaleString()}\n${T(m.server.type)}${m.server.host ? ` (${m.server.host})` : ""}`,
          ),
        );
      }
      moving = before && enter(before) ? MOVE : 0;
      $("seek").value = i;
      $("pos").textContent = `${i + 1}/${states.length}`;
    }
    function parseABC(abc) {
      const BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 },
        FIFTHS = { F: -1, C: 0, G: 1, D: 2, A: 3, E: 4, B: 5 };
      const MODES = {
        lyd: 1,
        mix: -1,
        dor: -2,
        min: -3,
        aeo: -3,
        m: -3,
        phr: -4,
        loc: -5,
      };
      const frac = (x) => {
        const [a, b] = x.split("/");
        return a / (b || 1);
      };
      let unit = 1 / 8,
        beat = 1 / 4,
        bpm = 120,
        key = {},
        id = "1";
      const voices = new Map(),
        programs = {};
      const voice = () =>
        voices.get(id) ||
        voices
          .set(id, {
            notes: [],
            t: 0,
            acc: {},
            from: 0,
            fromT: 0,
            end: null,
            broken: 1,
            tri: 0,
            triR: 1,
            open: new Map(),
          })
          .get(id);
      function field(f, x) {
        x = x.trim();
        if (f === "L") unit = frac(x) || unit;
        else if (f === "V") id = x.split(/\s+/)[0];
        else if (f === "Q") {
          const m = /(?:(\d+\/\d+)\s*=\s*)?(\d+)/.exec(
            x.replace(/"[^"]*"/g, ""),
          );
          if (m) {
            bpm = +m[2];
            beat = m[1] ? frac(m[1]) : 1 / 4;
          }
        } else if (f === "K") {
          const m = /^([A-G])([#b]?)\s*([a-z]*)/i.exec(x);
          key = {};
          if (!m) return;
          const mode = m[3].toLowerCase(),
            n =
              FIFTHS[m[1].toUpperCase()] +
              (m[2] === "#" ? 7 : m[2] ? -7 : 0) +
              (MODES[mode === "m" ? "m" : mode.slice(0, 3)] || 0);
          [..."FCGDAEB"].slice(0, Math.max(0, n)).forEach((c) => (key[c] = 1));
          [..."BEADGCF"]
            .slice(0, Math.max(0, -n))
            .forEach((c) => (key[c] = -1));
        }
      }
      const TOKEN =
        /"[^"]*"|![^!]*!|\{[^}]*\}|\[([A-Za-z]):([^\]]*)\]|(:\|\[?2?|\|:|::|\[1|\|1|\|\]|\|\||\[\||\[2|\|)|\((\d)|([<>])|(-)|(\[)|(\])(\d*\/*\d*)|(\^\^|__|\^|_|=)?([A-Ga-gzx])([,']*)(\d*)(\/*)(\d*)/g;
      let chord = null;
      const length = (n, slash, d) =>
        (+n || 1) / (slash ? +d || 2 ** slash.length : 1);
      function add(v, { midi, d, tied }) {
        let x = v.open.get(midi);
        v.open.delete(midi);
        if (x && Math.abs(x.t + x.d - v.t) < 0.01) x.d += d;
        else v.notes.push((x = { t: v.t, d, midi }));
        if (tied) v.open.set(midi, x);
        return x;
      }
      function advance(v, dur, notes) {
        v.t += dur;
        v.last = { notes, dur };
      }
      for (const line of abc.split(/\r?\n/)) {
        const prog = /^%%MIDI program (\d+)/.exec(line);
        if (prog) programs[id] = +prog[1];
        const text = line.replace(/%.*/, ""),
          head = /^([A-Za-z]):(.*)/.exec(text);
        if (head) {
          field(head[1], head[2]);
          continue;
        }
        for (const m of text.matchAll(TOKEN)) {
          const [
            ,
            f,
            fx,
            bar,
            trip,
            arrow,
            tie,
            open,
            close,
            chordLen,
            acc,
            note,
            oct,
            num,
            slash,
            den,
          ] = m;
          if (f) {
            field(f, fx);
            continue;
          }
          const v = voice();
          if (bar) {
            v.acc = {};
            if (bar === "[1" || bar === "|1")
              ((v.end = v.notes.length), (v.endT = v.t));
            if (bar.startsWith(":")) {
              const stopT = v.end == null ? v.t : v.endT,
                shift = v.t - v.fromT;
              v.notes.push(
                ...v.notes
                  .slice(v.from, v.end ?? v.notes.length)
                  .map((x) => ({ ...x, t: x.t + shift })),
              );
              v.t += stopT - v.fromT;
              v.end = null;
            }
            if (bar.startsWith(":") || bar === "|:")
              ((v.from = v.notes.length), (v.fromT = v.t));
          } else if (trip) {
            v.tri = +trip;
            v.triR = ({ 2: 3, 3: 2, 4: 3, 6: 2 }[trip] || 2) / trip;
          } else if (arrow && v.last) {
            const d = (v.last.dur / 2) * (arrow === ">" ? 1 : -1);
            v.last.notes.forEach((x) => (x.d += d));
            v.t += d;
            v.broken = arrow === ">" ? 0.5 : 1.5;
          } else if (tie) {
            if (chord) {
              const y = chord.notes[chord.notes.length - 1];
              if (y) y.tied = true;
            } else v.last?.notes.forEach((x) => v.open.set(x.midi, x));
          } else if (open) chord = { notes: [], dur: 0 };
          else if (close && chord) {
            const mul = length(
              .../^(\d*)(\/*)(\d*)/.exec(chordLen || "").slice(1),
            );
            advance(
              v,
              chord.dur * mul,
              chord.notes.map((x) => add(v, { ...x, d: x.d * mul })),
            );
            chord = null;
          } else if (note) {
            let dur = unit * length(num, slash, den) * (60 / (bpm * beat));
            if (!chord) {
              dur *= v.broken;
              v.broken = 1;
            }
            if (v.tri) {
              dur *= v.triR;
              if (!chord) v.tri--;
            }
            let x = null;
            if (!/[zx]/.test(note)) {
              const up = note.toUpperCase(),
                octave =
                  (note === up ? 4 : 5) +
                  [...oct].reduce((n, c) => n + (c === "'" ? 1 : -1), 0);
              const slot = up + octave;
              if (acc)
                v.acc[slot] = { "^^": 2, "^": 1, "=": 0, _: -1, __: -2 }[acc];
              const midi =
                12 * (octave + 1) + BASE[up] + (v.acc[slot] ?? key[up] ?? 0);
              x = { midi, d: dur };
            }
            if (chord) {
              if (x) chord.notes.push(x);
              chord.dur ||= dur;
            } else advance(v, dur, x ? [add(v, x)] : []);
          }
        }
      }
      const used = [...voices].filter(([, v]) => v.notes.length),
        list = used.map(([, v]) => v);
      return {
        programs: used.map(([name]) => programs[name]),
        length: Math.max(0, ...list.map((v) => v.t)),
        notes: list
          .flatMap((v, n) => v.notes.map((x) => ({ ...x, voice: n })))
          .sort((a, b) => a.t - b.t),
      };
    }
    const INSTRUMENTS = {
      guitar: {
        h: [1, 0.6, 0.45, 0.25, 0.2, 0.1, 0.08],
        a: 0.004,
        hold: 0.05,
        cut: 2800,
      },
      violin: {
        h: [1, 0.5, 0.35, 0.25, 0.2, 0.15, 0.1, 0.08],
        a: 0.08,
        hold: 0.85,
        cut: 3200,
        vib: 5.5,
      },
      piano: { h: [1, 0.4, 0.2, 0.1], a: 0.005, hold: 0.2, cut: 4000 },
      flute: { h: [1, 0.15, 0.05], a: 0.06, hold: 0.9, cut: 5000, vib: 5 },
      strings: {
        h: [1, 0.5, 0.33, 0.25, 0.2, 0.16],
        a: 0.2,
        hold: 0.8,
        cut: 2000,
      },
      organ: { h: [1, 0.8, 0, 0.6, 0, 0, 0, 0.4], a: 0.02, hold: 1, cut: 5000 },
      harp: { h: [1, 0.3, 0.1], a: 0.004, hold: 0.03, cut: 3000 },
      bass: { h: [1, 0.5, 0.2], a: 0.02, hold: 0.6, cut: 900 },
    };
    const byProgram = (n) =>
      n == null
        ? "piano"
        : n >= 24 && n < 32
          ? "guitar"
          : n >= 32 && n < 40
            ? "bass"
            : n >= 40 && n < 45
              ? "violin"
              : n === 46
                ? "harp"
                : n >= 48 && n < 56
                  ? "strings"
                  : n >= 16 && n < 24
                    ? "organ"
                    : n >= 72 && n < 80
                      ? "flute"
                      : "piano";
    const music = (() => {
      const o = D.ost || {},
        song = parseABC(o.abc || "");
      let ctx = null,
        out = null,
        at = 0,
        loop = 0,
        muted = false;
      const level = () =>
        muted ? 0 : Math.min(1, Math.max(0, Number(o.volume ?? 0.3) || 0));
      const waves = {};
      function tone(x, when) {
        const name = INSTRUMENTS[o.instruments?.[x.voice]]
          ? o.instruments[x.voice]
          : byProgram(song.programs[x.voice]);
        const ins = INSTRUMENTS[name],
          end = when + Math.max(x.d, ins.a + 0.05);
        const osc = ctx.createOscillator(),
          filter = ctx.createBiquadFilter(),
          g = ctx.createGain();
        osc.setPeriodicWave(
          (waves[name] ||= ctx.createPeriodicWave(
            new Float32Array(ins.h.length + 1),
            new Float32Array([0, ...ins.h]),
          )),
        );
        osc.frequency.value = 440 * 2 ** ((x.midi - 69) / 12);
        filter.type = "lowpass";
        filter.frequency.value = ins.cut;
        g.gain.setValueAtTime(0, when);
        g.gain.linearRampToValueAtTime(0.12, when + ins.a);
        g.gain.exponentialRampToValueAtTime(0.12 * ins.hold, end);
        g.gain.linearRampToValueAtTime(0, end + 0.08);
        if (ins.vib) {
          const lfo = ctx.createOscillator(),
            depth = ctx.createGain();
          lfo.frequency.value = ins.vib;
          depth.gain.value = osc.frequency.value * 0.005;
          lfo.connect(depth).connect(osc.frequency);
          lfo.start(when);
          lfo.stop(end + 0.1);
        }
        osc.connect(filter).connect(g).connect(out);
        osc.start(Math.max(when, ctx.currentTime));
        osc.stop(end + 0.1);
      }
      function pump() {
        while (ctx.state === "running") {
          const x = song.notes[at],
            when = loop + x.t;
          if (when > ctx.currentTime + 1) break;
          if (when >= ctx.currentTime - 0.1) tone(x, when);
          if (++at >= song.notes.length) ((at = 0), (loop += song.length));
        }
      }
      return {
        ready: song.notes.length > 0,
        play() {
          if (!this.ready) return;
          if (!ctx) {
            ctx = new AudioContext();
            out = ctx.createGain();
            out.gain.value = level();
            const limit = ctx.createDynamicsCompressor();
            out.connect(limit).connect(ctx.destination);
            loop = ctx.currentTime + 0.1;
            setInterval(pump, 200);
          }
          ctx.resume().then(pump);
        },
        toggle() {
          muted = !muted;
          if (out) out.gain.value = level();
          return muted;
        },
      };
    })();
    if (D.ost?.consolelog) console.log("[replay] OST:", D.ost.consolelog);
    $("music").hidden = !music.ready;
    $("music").onclick = () => {
      $("music").style.opacity = music.toggle() ? 0.4 : 1;
    };
    function stop() {
      clearTimeout(timeout);
      timers.forEach(clearTimeout);
      timers = [];
      timeout = null;
      $("play").textContent = T("play");
    }
    function details(k, name, pow, info) {
      stop();
      $("card")?.remove();
      const box = el("card"),
        art = el("art");
      box.id = "card";
      art.style.backgroundImage = img(k);
      const x = document.createElement("button");
      x.className = "x";
      x.textContent = "✕";
      x.title = T("close");
      x.setAttribute("aria-label", x.title);
      box.append(x, art);
      const [head, ...rest] = (
        (info && plain(nameInfo({ ...info.card, name }, 9999))) ||
        name
      ).split("\n");
      box.append(el("nm", head));
      if (rest.length) box.append(el("sub", rest.join("\n")));
      if (info) {
        if (pow != null)
          box.append(
            el("", `${T("power")}: ${pow} (${T("base")} ${info.base})`),
          );
        const list = info.abilities.map((a) => [
          tr(`ability.${a}.name`) || a,
          plain(tr(`ability.${a}.description`)),
        ]);
        if (list.length)
          box.append(
            el("", `${T("abilities")}: ${list.map((x) => x[0]).join(", ")}`),
            ...list.filter((x) => x[1]).map((x) => el("", x[1])),
          );
      }
      log("card", name, info);
      box.onclick = () => box.remove();
      document.body.append(box);
    }
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") $("card")?.remove();
    });
    const sounds = {};
    async function playSound(e) {
      const url = A(e.a);
      if (!url) return log("no sound file", e.a);
      sounds[e.a] ||= fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error(r.status);
          return r.arrayBuffer();
        })
        .then((b) => URL.createObjectURL(new Blob([b], { type: "audio/mpeg" })))
        .catch((err) => {
          log("sound fetch failed", url.slice(0, 120), err);
          return url;
        });
      const a = new Audio(await sounds[e.a]);
      a.volume = e.v;
      a.play().catch((err) => log("sound blocked", err));
    }
    function fire(e, speed) {
      log(e.k, e.t, e.name || e.id || "");
      if (e.k === "leader") {
        const leader = states[i].s[e.me ? "me" : "op"].leader;
        if (!leader) return;
        $("lead")?.remove();
        const d = el("lead"),
          art = el("art");
        d.id = "lead";
        art.style.backgroundImage = img(leader[0]);
        d.append(
          art,
          el("", D.info[leader[5]] ? nameOf(D.info[leader[5]]) : T("unknown")),
        );
        document.body.append(d);
        d.animate(
          [
            { opacity: 0, transform: "scale(.8)" },
            { opacity: 1, transform: "none", offset: 0.15 },
            { opacity: 1, transform: "none", offset: 0.85 },
            { opacity: 0, transform: "scale(1.1)" },
          ],
          NOTE / speed,
        ).onfinish = () => d.remove();
        return;
      }
      if (e.k === "notif") {
        document.querySelectorAll(".note").forEach((x) => x.remove());
        const n = el("note"),
          icon = el("ico");
        icon.style.backgroundImage = img(e.a);
        n.append(icon, el("", plain(tr("ui.notif." + e.name) || e.local)));
        document.body.append(n);
        setTimeout(() => n.remove(), NOTE / speed);
        return;
      }
      if (e.k === "sound") return void playSound(e);
      const c = document.querySelector(`.c[data-id="${e.id}"]`);
      if (!c) return;
      const o = el("fx");
      o.style.backgroundImage = img(e.a);
      c.append(o);
      const big = e.grow ? 1.5 : 1;
      o.animate(
        [
          { opacity: 0, transform: "scale(1)" },
          { opacity: 1, transform: `scale(${big})`, offset: 0.2 },
          { opacity: 1, transform: `scale(${big})`, offset: 0.8 },
          { opacity: 0, transform: "scale(1)" },
        ],
        1600 / speed,
      ).onfinish = () => o.remove();
    }
    function step() {
      const from = states[i].t,
        to = states[i + 1]?.t ?? Infinity,
        speed = +$("speed").value;
      const now = cues[i],
        later = (ms, f) => timers.push(setTimeout(f, ms / speed));
      timers = [];
      let end = moving;
      now.forEach((e) => {
        if (e.k === "sound")
          e.lead ? fire(e, speed) : later(moving, () => fire(e, speed));
        if (e.k === "anim") later(moving, () => fire(e, speed));
      });
      if (now.some((e) => e.k === "anim")) end += 1600;
      now
        .filter((e) => e.k === "leader")
        .forEach((e) => {
          later(end, () => fire(e, speed));
          end += NOTE;
        });
      now
        .filter((e) => e.k === "notif")
        .forEach((e) => {
          later(end, () => fire(e, speed));
          end += NOTE;
        });
      if (i >= states.length - 1) return stop();
      const wait = Math.max(Math.min(to - from, 2500), end + 500, 900);
      timeout = setTimeout(() => {
        show(i + 1, true);
        step();
      }, wait / speed);
    }
    addEventListener("resize", () => {
      const s = states[i]?.s;
      if (!s) return;
      const theme = D.events
        .filter(
          (e) => e.k === "theme" && e.key === "board" && e.t <= states[i].t,
        )
        .pop();
      frame(theme ? theme.a : s.board);
    });
    $("seek").max = states.length - 1;
    $("seek").oninput = (e) => {
      stop();
      show(+e.target.value);
    };
    $("prev").onclick = () => {
      stop();
      show(i - 1);
    };
    $("next").onclick = () => {
      stop();
      if (i >= states.length - 1) return;
      show(i + 1, true);
      cues[i].filter((e) => e.k === "sound").forEach(playSound);
      cues[i]
        .filter((e) => e.k === "leader")
        .forEach((e) => fire(e, +$("speed").value));
    };
    $("play").onclick = () => {
      if (timeout) return stop();
      $("play").textContent = T("pause");
      music.play();
      step();
    };
    function labels() {
      $("prev").textContent = T("back");
      $("next").textContent = T("next");
      $("lite").textContent = T("lite");
      $("play").textContent = T(timeout ? "pause" : "play");
      $("res").textContent = T(D.result);
    }
    $("lang").replaceChildren(
      ...langs.map((l) => new Option(l.toUpperCase(), l)),
    );
    $("lang").value = lang;
    $("lang").onchange = (e) => {
      lang = e.target.value;
      labels();
      show(i);
    };
    labels();
    if (Object.keys(D.src).length) {
      $("lite").hidden = false;
      $("lite").onclick = async () => {
        const d = { ...D, assets: { ...D.assets, ...D.src }, src: {} };
        const doc = document.documentElement.cloneNode(true);
        doc.querySelector("#game").replaceChildren();
        const tag = doc.querySelector("meta-gwenting");
        const head = tag
          ? `<meta-gwenting>${tag.innerHTML.replace('"type":"heavy"', '"type":"light"')}</meta-gwenting>`
          : "";
        tag?.remove();
        doc.querySelector("#lite").hidden = true;
        const z = await new Response(
          new Blob([JSON.stringify(d)])
            .stream()
            .pipeThrough(new CompressionStream("gzip")),
        ).arrayBuffer();
        let bin = "";
        new Uint8Array(z).forEach((b) => (bin += String.fromCharCode(b)));
        doc.querySelector("#data").textContent = btoa(bin);
        const a = document.createElement("a");
        a.href = URL.createObjectURL(
          new Blob(["<!doctype html>" + head + doc.outerHTML], {
            type: "text/html",
          }),
        );
        a.download = "gwent-replay-lite.html";
        a.click();
      };
    }
    log("loaded", {
      states: states.length,
      events: D.events.length,
      languages: Object.keys(D.i18n),
      recordedIn: D.lang,
    });
    show(0);
  }
  const CSS =
    "body{margin:0;background:#17130e;color:#f4e7c3;font:14px Georgia,serif}#game{position:relative;container-type:size;margin:auto;width:min(100vw,calc((100vh - 48px)*16/9));aspect-ratio:16/9;background:center/100% 100% no-repeat;overflow:hidden}:where(#game>div){font-size:1cqw}.hand{display:flex;align-items:center;gap:.25cqw}.hand .t{margin-right:.2cqw}#game>div{position:absolute;box-sizing:border-box}.z{display:flex;justify-content:center;gap:.15cqw}.c{flex:0 1 auto;height:100%;aspect-ratio:48/66;min-width:0;background-size:cover;position:relative;font-size:1cqw}.p{position:absolute;left:0;top:0;background:#000c;padding:0 .25cqw}.pfp{background-size:cover;border-radius:50%}.t{white-space:nowrap;overflow:hidden;font-weight:700;text-shadow:0 0 .3cqw #000}.mid{text-align:center}.gem{flex:none;width:2.11cqw;aspect-ratio:1;box-sizing:border-box;border-radius:50%;background:#0009;border:.15cqw solid #776}.gem.on{background:#c8352b}.score,.pile{display:flex;align-items:center;justify-content:center;text-align:center;white-space:pre-line}.score{background:#d9c089;color:#000;border-radius:50%;font-weight:700;font-size:1.3cqw}.pile{background:#0008}.veil{background:#9aa3adcc}.row-score.veil{background:#9aa3ad}.note{position:fixed;left:0;right:0;top:35%;z-index:20;display:flex;gap:12px;align-items:center;justify-content:center;padding:14px;background:#000d;white-space:pre-line;text-align:center;font-size:clamp(13px,3.6vmin,18px);box-sizing:border-box;max-height:60vh;overflow:hidden}.ico{width:64px;height:64px;flex:none;background:center/contain no-repeat}.final{left:25%;right:25%;top:30%;z-index:10;white-space:pre-line;text-align:center;font-size:clamp(10px,2.2cqw,20px);padding:min(12px,1.2cqw);background:#000d;border:2px solid #6f5830}.card{position:fixed;z-index:30;left:50%;top:50%;transform:translate(-50%,-50%);width:min(320px,90vw);max-height:85vh;overflow:auto;padding:14px;background:#2d2418;border:2px solid #6f5830;white-space:pre-line;text-align:center}.x{position:sticky;top:0;float:right;width:36px;height:36px;margin:-6px -6px 0 0;border:2px solid #6f5830;border-radius:50%;background:#17130e;color:#f4e7c3;font-size:18px;cursor:pointer;z-index:1}.art{width:140px;height:190px;margin:auto;background:center/contain no-repeat}.c{cursor:pointer}.fx{position:absolute;inset:0;background:center/contain no-repeat;z-index:5}nav{position:sticky;bottom:0;display:flex;gap:8px;padding:8px;background:#2d2418}#seek{flex:1}";
  const CUT_CSS =
    "body{display:flex;flex-direction:column;justify-content:center;min-height:100vh;min-height:100dvh}#game{flex:none}nav{background:rgba(23,19,14,.8)}#cut>div{position:fixed;z-index:-1;background-repeat:no-repeat}#cut.dim>div{filter:brightness(.45) saturate(.9)}.used{filter:grayscale(1) brightness(.6)}#lead{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;pointer-events:none;z-index:20;box-sizing:border-box;padding:2vh 4vw;text-align:center;font-size:clamp(14px,4vmin,20px);text-shadow:0 0 6px #000}#lead .art{flex:none;margin:0;width:auto;height:min(60vh,110vw);aspect-ratio:48/66;background:center/contain no-repeat}.nm{margin:10px 0 6px;padding-bottom:6px;border-bottom:1px solid #6f5830;color:#e9b949;font-size:22px;font-weight:700;letter-spacing:.02em}.sub{margin-bottom:8px;color:#c9b88f;font-style:italic}.bucket{background:center/cover no-repeat}#game>.wx{z-index:2;pointer-events:none;background:bottom/cover no-repeat}";
  const page = (data, icon) =>
    `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="${icon}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gwent replay</title><style>meta-gwenting{display:none}${CSS}${CUT_CSS}</style></head><body><div id="game"></div><nav><button id="prev">Back</button><button id="play">Play</button><button id="next">Next</button><input id="seek" type="range" min="0"><span id="pos"></span><select id="speed"><option value="1">1x</option><option value="2">2x</option><option value="4">4x</option></select><select id="lang"></select><button id="music" title="Music" hidden>♪</button><span id="res"></span><button id="lite" hidden>Save lite copy</button></nav><script type="text/plain" id="data">${data}<\/script><script>(${player})(document.getElementById("data").textContent)<\/script></body></html>`;

  async function download(full, progress = () => {}, n = 0) {
    const r = await load(n);
    if (!r) return tt("none");
    const { html, failed } = await build(r, full, progress);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    a.download = `gwent-replay-${new Date(r.start).toISOString().slice(0, 16).replace(/:/g, "-")}-${full ? "full" : "lite"}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    return failed
      ? `${tt("saved")} ${tt("not_embedded")} ${failed}`
      : tt("saved");
  }
  async function exportJson(n = 0) {
    const r = await load(n);
    if (!r) return tt("none");
    const { keys, ...data } = r;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    );
    a.download = `gwent-replay-${r.start}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    return tt("saved");
  }
  async function remove(entry) {
    const n = history.indexOf(entry);
    if (n >= 0) {
      history.splice(n, 1);
      await saveHistory();
    }
    if (!rec && (!entry || n === 0))
      await idb("readwrite", (s) => s.delete("last"));
  }
  let closeDialog = null;
  function dialog() {
    closeDialog?.();
    const make = (tag, css = "", text) => {
      const e = document.createElement(tag);
      e.className = "allow-click";
      e.style.cssText = css;
      e.style.setProperty("text-decoration", "none", "important");
      if (text != null) e.textContent = text;
      return e;
    };
    const overlay = make(
      "div",
      "position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(10,8,5,.75);backdrop-filter:blur(2px)",
    );
    const box = make(
      "div",
      "display:flex;flex-direction:column;width:500px;max-width:92vw;max-height:90vh;background:linear-gradient(#efe7d3,#ddd0b3);border:2px solid #6f5830;border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,.55);color:#2d2418;font:16px Georgia,serif;overflow:hidden",
    );
    const header = make(
      "div",
      "padding:10px 16px;background:#6f5830;color:#f4e7c3;font-size:18px;font-weight:bold;text-align:center;border-bottom:1px solid #4f3d22",
      tt("last_session_replay"),
    );
    const content = make("div", "padding:18px 20px;overflow:auto");
    const list = make("div"),
      formats = make(
        "div",
        "display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 8px",
      );
    const help = make("div", "font-size:13px;min-height:2.6em");
    const bar = make("progress", "width:100%"),
      note = make("div", "min-height:1.3em;text-align:center;font-weight:bold");
    const buttons = make(
      "div",
      "display:flex;flex-wrap:wrap;justify-content:center;gap:14px;margin-top:12px",
    );
    bar.hidden = true;
    const button = (text, run) => {
      const b = make(
        "button",
        "min-width:120px;padding:8px 18px;background:#7a5b2e;color:#f6edd8;border:1px solid #4f3d22;border-radius:4px;font:bold 16px Georgia,serif;cursor:pointer",
        text,
      );
      b.type = "button";
      b.onclick = run;
      b.onmouseenter = () => (b.style.background = "#9b7539");
      b.onmouseleave = () => (b.style.background = "#7a5b2e");
      buttons.append(b);
      return b;
    };
    const choice = (parent, css, text, on, pick) => {
      const c = make(
        "button",
        "padding:8px 14px;border:2px solid #6f5830;border-radius:4px;font:16px Georgia,serif;cursor:pointer;white-space:pre-line;line-height:1.35;" +
          css,
        text,
      );
      c.type = "button";
      const paint = (hover) => {
        const active = c.getAttribute("aria-pressed") === "true";
        c.style.background = active
          ? "#7a5b2e"
          : hover
            ? "#d3c29c"
            : "transparent";
        c.style.color = active ? "#f6edd8" : "#2d2418";
      };
      c.mark = (v) => {
        c.setAttribute("aria-pressed", v);
        paint(false);
      };
      c.onmouseenter = () => paint(true);
      c.onmouseleave = () => paint(false);
      c.onclick = () => {
        pick();
        [...parent.children].forEach((x) => x.mark?.(x === c));
      };
      c.mark(on);
      parent.append(c);
    };
    let entries = [],
      selected = null,
      format = "lite",
      busy = false,
      armed = false;
    function refresh() {
      down.disabled = del.disabled = !selected || busy;
      del.disabled ||= !!rec && !selected?.saved;
      del.textContent = tt(armed ? "confirm_delete" : "delete");
      [down, del].forEach((b) => (b.style.opacity = b.disabled ? 0.5 : 1));
      help.textContent = tt(format + "_desc");
    }
    function render() {
      list.replaceChildren();
      if (!entries.includes(selected)) selected = entries[0] || null;
      entries.forEach((x) => {
        const m = x.meta;
        let text = tt("last_saved");
        if (m) {
          const time = `${Math.floor(m.ms / 60000)}:${String(Math.floor(m.ms / 1000) % 60).padStart(2, "0")}`;
          text = `${(m.players || []).join(" vs ")}\n${m.score} | ${tt(m.reason)} | ${time}\n${new Date(m.end).toLocaleString()} | ${tt(m.server.type)}`;
        }
        choice(
          list,
          "display:block;width:100%;margin-bottom:6px",
          text,
          x === selected,
          () => {
            selected = x;
            armed = false;
            refresh();
          },
        );
      });
      if (!entries.length)
        list.append(make("div", "text-align:center", tt("none")));
      help.hidden = !entries.length;
      formats.style.display = entries.length ? "flex" : "none";
      refresh();
    }
    async function fill() {
      await ready;
      entries = history.map((h) => ({ meta: h.meta, saved: h }));
      const r = !rec && (await load(-1));
      if (r && !r.meta) entries.unshift({ meta: null, saved: null });
      render();
    }
    const down = button(tt("download"), async () => {
      busy = true;
      armed = false;
      refresh();
      bar.hidden = false;
      bar.removeAttribute("value");
      note.textContent = tt("preparing");
      try {
        const n = history.indexOf(selected.saved);
        note.textContent =
          format === "json"
            ? await exportJson(n)
            : await download(
                format === "full",
                (i, total) => {
                  bar.max = total || 1;
                  bar.value = i;
                  note.textContent =
                    i < total
                      ? `${tt("packing")} ${i}/${total}`
                      : tt("building");
                },
                n,
              );
      } catch (e) {
        console.warn("[replay]", e);
        note.textContent = tt("failed");
      }
      bar.hidden = true;
      busy = false;
      refresh();
    });
    const del = button(tt("delete"), async () => {
      if (!armed) {
        armed = true;
        return refresh();
      }
      armed = false;
      busy = true;
      refresh();
      try {
        await remove(selected.saved);
        note.textContent = tt("deleted");
      } catch (e) {
        console.warn("[replay]", e);
        note.textContent = tt("delete_failed");
      }
      busy = false;
      await fill();
    });
    const onKey = (e) => e.key === "Escape" && closeDialog();
    closeDialog = () => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
    };
    button(tt("close"), () => closeDialog());
    ["lite", "full", ...(debugJson() ? ["json"] : [])].forEach((f) =>
      choice(
        formats,
        "flex:1",
        tt(
          f === "lite"
            ? "save_lite"
            : f === "full"
              ? "save_full"
              : "export_json",
        ),
        f === format,
        () => {
          format = f;
          refresh();
        },
      ),
    );
    overlay.addEventListener(
      "mousedown",
      (e) => e.target === overlay && closeDialog(),
    );
    document.addEventListener("keydown", onKey);
    content.append(list, formats, help, bar, note, buttons);
    box.append(header, content);
    overlay.append(box);
    document.body.append(overlay);
    refresh();
    fill().catch((e) => {
      console.warn("[replay]", e);
      note.textContent = tt("failed");
    });
  }

  function hook(name, before, after) {
    const orig = Game.prototype[name];
    Game.prototype[name] = async function (...a) {
      before?.(...a);
      const out = await orig.apply(this, a);
      after?.();
      return out;
    };
  }
  hook("startGame", start);
  hook("endGame", () => {
    const me = get(() => player_me.health, 1),
      op = get(() => player_op.health, 1);
    if (me <= 0 && op <= 0) {
      if (get(() => game_draw_force_rematch)) {
        if (rec) rec.rematch = true;
      } else end("draw");
    } else end(op <= 0 ? "victory" : "defeat");
  });
  hook("surrenderEnd", (winner) =>
    end(
      winner === get(() => player_me)
        ? "won by surrender"
        : "lost by surrender",
    ),
  );
  hook("returnToCustomization", () => {
    end("unfinished");
  });

  window.GwentReplay = { start, end, log, open: dialog };
})();
