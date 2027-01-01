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
  let liveSha = null;
  const currentSha = () =>
    (liveSha ||= fetch(
      `https://api.github.com/repos/${REPO}/commits?per_page=1`,
    )
      .then((r) => r.json())
      .then((j) => {
        if (!/^[0-9a-f]{40}$/.test(j[0].sha)) throw new Error("bad sha");
        return j[0].sha;
      })
      .catch(() => ((liveSha = null), null)));
  currentSha();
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

  const EXT = ".gwedr.html";
  const stamp = (r) =>
    new Date(r.start).toISOString().slice(0, 16).replace(/:/g, "-");
  const fname = (r, kind) => `gwent-replay-${stamp(r)}-${kind}${EXT}`;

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

  const drawIcon = (im) => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const x = c.getContext("2d");
    if (im) x.drawImage(im, 0, 0, 64, 64);
    else {
      x.fillStyle = "#17130e";
      x.beginPath();
      x.arc(32, 32, 31, 0, Math.PI * 2);
      x.fill();
      x.lineWidth = 4;
      x.strokeStyle = "#e9b949";
      x.stroke();
      x.fillStyle = "#e9b949";
      x.font = "bold 38px Georgia,serif";
      x.textAlign = "center";
      x.textBaseline = "middle";
      x.fillText("G", 32, 35);
    }
    return c.toDataURL("image/png");
  };
  const iconPng = async (urls) => {
    for (const url of [...new Set(urls.filter(Boolean))]) {
      let obj = "";
      try {
        const r = await fetch(url, { cache: "force-cache" });
        if (!r.ok) continue;
        const blob = await r.blob();
        if (/^text\/html/i.test(blob.type)) continue;
        obj = URL.createObjectURL(blob);
        const im = await new Promise((ok, no) => {
          const i = new Image();
          i.onload = () => ok(i);
          i.onerror = no;
          i.src = obj;
        });
        return drawIcon(im);
      } catch {
      } finally {
        if (obj) URL.revokeObjectURL(obj);
      }
    }
    return drawIcon(null);
  };
  const toData = async (url, strict) => {
    const r = await fetch(url, { cache: "force-cache" });
    if (!r.ok) throw new Error(r.status);
    const blob = await r.blob();
    if (strict && /^text\/html/i.test(blob.type)) throw new Error("html");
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

  const NN = { me: "NotNamedPlayer-Me", op: "NotNamedPlayer-Opponent" };
  const fallbackNames = (side) => {
    const set = new Set(["", side === "op" ? "Opponent" : "You"]);
    if (side === "me") set.add("$$valexample$$");
    for (const t of Object.values(get(() => STRNG, {})))
      for (const v of [t?.ui?.elem?.definesJS?.players?.[side]])
        if (typeof v === "string") set.add(v.trim());
    return set;
  };
  const pName = (side, raw) =>
    fallbackNames(side).has(String(raw ?? "").trim()) ? NN[side] : raw;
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
      name: pName(
        id,
        get(
          () =>
            document.querySelector(
              `#stats-${id} [id^="name"], #stats-${id} .profile-name`,
            ).textContent,
        ) || get(() => p.name, id),
      ),
      pfp:
        pfpOf(id) ||
        bg(document.querySelector(`#stats-${id} .profile-img`)) ||
        bg(document.querySelector(`#stats-${id} .profile-img > *`)),
      faction: get(() => p.deck_data.faction, null),
      factionName: get(() => factions[p.deck_data.faction].name, ""),
      shield:
        bg(document.querySelector(`#stats-${id} .profile-img > div > div`)) ||
        get(
          () => [asset(`img/icons/deck_shield_${p.deck_data.faction}.png`)],
          null,
        ),
      hp: get(() => p.health, 0),
      ...(get(() => INFINITE.enabled, false)
        ? {
            won: get(
              () => game.roundHistory.filter((x) => x.winner === p).length,
              0,
            ),
          }
        : {}),
      total: get(() => p.total, 0),
      passed: !!get(() => p.passed),
      deck: get(() => p.deck.cards.filter((c) => !c._infiniteCopy).length, 0),
      grave: get(() => p.grave.cards.length, 0),
      graveCards: get(() => cards(p.grave.cards), []),
      leader: get(() => card(p.leader)),
      used: get(() => !p.leaderAvailable, false),
      ability: get(() => {
        const a = ability_data[id];
        return a.enabled
          ? { type: a.type, current: a.current, max: a.max }
          : null;
      }),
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
  const potionsOf = (p) =>
    Object.entries(
      get(() => potions.active_potions[p.ThatPlayerId], null) || {},
    )
      .filter(([, x]) => x?.active)
      .map(([id, x]) => ({
        id,
        key: x.translation_key,
        turns: x.turns_left,
        tpl: String(get(() => getTranslation(x.translation_key), "") || ""),
      }));
  function snapshot() {
    const rows = get(() => board.row, []);
    return {
      fog: fog(),
      potions: {
        me: get(() => potionsOf(player_me), []),
        op: get(() => potionsOf(player_op), []),
      },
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
  const animate2 = Card.prototype.animate2;
  if (animate2)
    Card.prototype.animate2 = function (name, ...a) {
      try {
        if (rec && !fog()) {
          tick();
          const u = String(iconURL("anim_" + name));
          log("anim", {
            id: idOf(this),
            a: asset(/url\([\"']?(.*?)[\"']?\)/.exec(u)?.[1] || u),
            grow: true,
          });
        }
      } catch (e) {
        console.warn("[replay]", e);
      }
      return animate2.call(this, name, ...a);
    };
  let d20Hooked = false;
  function hookD20() {
    const orig = window.displayD20Roll;
    if (d20Hooked || typeof orig !== "function") return;
    d20Hooked = true;
    window.displayD20Roll = function (roll, opts, ...a) {
      try {
        if (rec) {
          tick();
          log("d20", {
            roll,
            op:
              opts?.title ===
              get(() => getTranslation("ability_counter.d20.roll.name_sideB")),
          });
        }
      } catch (e) {
        console.warn("[replay]", e);
      }
      return orig.call(this, roll, opts, ...a);
    };
  }

  let coinHooked = false,
    toss = null;
  function flushToss() {
    if (!rec || !toss) return;
    if (Date.now() - toss.at < 60000) {
      tick();
      log("coin", {
        me: toss.me,
        rigged: toss.rigged,
        a: [asset(toss.img)],
      });
    }
    toss = null;
  }
  function hookCoin() {
    const orig = window.displayCoinToss;
    if (coinHooked || typeof orig !== "function") return;
    coinHooked = true;
    window.displayCoinToss = function (starter, images, ...a) {
      try {
        const img = images?.[starter];
        toss = {
          at: Date.now(),
          me: starter !== "op",
          // only scol_fake_coin() puts the "cheater" text in the result (a[0]);
          // the image name says nothing, special flips may use squirrel art
          rigged:
            !!map_results_txt?.cheater &&
            String(a[0]).includes(map_results_txt.cheater),
          img,
        };
        flushToss();
      } catch (e) {
        console.warn("[replay]", e);
      }
      return orig.call(this, starter, images, ...a);
    };
  }
  hookCoin();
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
      if (rec && out !== false && name && !name.startsWith("tf2/msg/")) {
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
    hookD20();
    hookCoin();
    if (rec?.rematch) {
      rec.rematch = false;
      log("rematch", {});
      flushToss();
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
      infinite: get(() => INFINITE.enabled === true, false),
      roundTimes: [],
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
    flushToss();
    schedule();
    currentSha().then((v) => {
      if (!v) return;
      sha = v;
      if (rec) rec.sha = sha;
    });
  }
  const myPfp = (r, who = "me") => {
    try {
      const st = [...r.events].reverse().find((e) => e.k === "state");
      const key = st?.s?.[who]?.pfp?.[0];
      const url = Object.entries(r.keys).find(([, k]) => k === key)?.[0];
      if (!url || /^(blob:|data:)/.test(url)) return null;
      const id = decodeURIComponent(
        url
          .split(/[?#]/)[0]
          .split("/")
          .pop()
          .replace(/\.[^.]*$/, ""),
      );
      return id ? { name: id, id, url } : null;
    } catch {
      return null;
    }
  };
  function metaFor(reason) {
    return {
      end: Date.now(),
      ms: Date.now() - rec.start,
      reason,
      infinite: rec.infinite,
      score: get(() => {
        if (rec.infinite) {
          const won = (p) =>
            game.roundHistory.filter((x) => x.winner === p).length;
          return `${won(player_me)} : ${won(player_op)}`;
        }
        return `${2 - player_op.health} : ${2 - player_me.health}`;
      }, "?"),
      server: rec.server,
      players: get(
        () => [pName("me", player_me.name), pName("op", player_op.name)],
        [],
      ),
      pfp: myPfp(rec),
    };
  }
  async function end(reason) {
    toss = null;
    if (!rec) return;
    tick();
    const meta = metaFor(reason);
    rec.meta = meta;
    if (rec.infinite)
      rec.rounds = get(
        () =>
          game.roundHistory.map((x, i) => ({
            t: rec.roundTimes[i] ?? meta.ms,
            me: x.score_me,
            op: x.score_op,
            winner:
              x.winner === player_me
                ? "me"
                : x.winner === player_op
                  ? "op"
                  : "draw",
          })),
        undefined,
      );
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
    autoExport(r).catch((e) => console.warn("[replay] auto export", e));
  }

  const autoExportOn = () =>
    location.hostname === "localhost" &&
    location.port === "1111" &&
    /[?&#]autoexportreplay=1/i.test(location.search + location.hash);
  function autoNotice(text) {
    try {
      if (
        typeof pushMessage === "function" &&
        typeof formatMessage2 === "function"
      )
        pushMessage(
          formatMessage2(`<color=#41FA66>[AUTO]</color> ${text}`),
          9000,
        );
      else if (typeof showSideTooltip === "function")
        showSideTooltip(`[AUTO] ${text}`, 9000);
    } catch (e) {
      console.warn("[replay]", e);
    }
  }
  async function autoExport(r) {
    if (!autoExportOn()) return;
    try {
      const { html } = await build(r, true, () => {});
      const name = fname(r, "full");
      const res = await fetch(
        "http://localhost:1111/local-api/save_replay?name=" +
          encodeURIComponent(name),
        {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: html,
        },
      );
      const j = await res.json().catch(() => ({}));
      if (!res.ok || j.code !== 1) throw new Error(j.error || res.status);
      console.log("[replay] auto exported", j.path);
      autoNotice(`Exported replay to "${j.path}"`);
    } catch (e) {
      console.warn("[replay] auto export failed", e);
      autoNotice(`Replay export failed: ${e.message || e}`);
    }
  }

  const clone = (v) => get(() => JSON.parse(JSON.stringify(v)), {});
  const boardList = () => {
    const g = get(() => the_image_json, null);
    if (!g) return null;
    const one = (e) =>
      e && typeof e === "object"
        ? {
            _animate: e._animate ?? null,
            deck: typeof e.deck === "string" ? e.deck : null,
            start: typeof e.start === "string" ? e.start : null,
            board: typeof e.board === "string" ? e.board : null,
          }
        : null;
    const out = {};
    for (const [n, e] of [
      ...Object.entries(g.images || {}),
      ["__fallback__", g.fallback],
    ]) {
      const x = one(e);
      if (x && (x.deck || x.start || x.board)) out[n] = x;
    }
    return out;
  };
  const gameLang = () => get(() => lang, "en");
  function bundle(r) {
    r.boards = boardList();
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
        ability_counter: t.ability_counter,
        potions: t.potions,
        ui: {
          secret_santa: t.ui?.secret_santa,
          notif: t.ui?.notif,
          replay: t.ui?.replay,
          elem: { definesJS: { players: t.ui?.elem?.definesJS?.players } },
        },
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
  const pnGame = (n) =>
    n === "NotNamedPlayer-Me"
      ? get(() => getTranslation("ui.elem.definesJS.players.me"), "You")
      : n === "NotNamedPlayer-Opponent"
        ? get(() => getTranslation("ui.elem.definesJS.players.op"), "Opponent")
        : n;
  const isInfinite = (m) => m?.infinite ?? m?.mode === "infinite";
  function report(r, assetCount, full) {
    const states = r.events.filter((e) => e.k === "state");
    const kinds = {};
    r.events.forEach((e) => (kinds[e.k] = (kinds[e.k] || 0) + 1));
    const rounds = [];
    const peak = { me: 0, op: 0 };
    let passes = { me: 0, op: 0 },
      prev = null;
    const infinite = isInfinite(r.meta);
    const addRound = (t, me, op, winner) =>
      rounds.push({
        n: rounds.length + 1,
        t,
        me,
        op,
        winner,
        winnerName:
          winner === "draw"
            ? "Draw"
            : pnGame(r.meta?.players?.[winner === "me" ? 0 : 1] ?? ""),
      });
    for (const { t, s } of states) {
      for (const side of ["me", "op"]) {
        peak[side] = Math.max(peak[side], s[side]?.total || 0);
        if (prev && s[side].passed && !prev[side].passed) passes[side]++;
      }
      if (prev && !infinite) {
        const lostMe = s.me.hp < prev.me.hp,
          lostOp = s.op.hp < prev.op.hp;
        if (lostMe || lostOp)
          addRound(
            t,
            prev.me.total,
            prev.op.total,
            lostMe && lostOp ? "draw" : lostMe ? "op" : "me",
          );
      }
      prev = s;
    }
    const last = prev;
    if (infinite && r.rounds)
      for (const x of r.rounds) addRound(x.t, x.me, x.op, x.winner);
    else if (infinite) {
      const winners = {
        "win-round": "me",
        "lose-round": "op",
        "draw-round": "draw",
      };
      let totals = [0, 0];
      for (const e of r.events) {
        if (e.k === "state" && (e.s.me.total || e.s.op.total))
          totals = [e.s.me.total, e.s.op.total];
        else if (e.k === "notif" && winners[e.name]) {
          addRound(e.t, ...totals, winners[e.name]);
          totals = [0, 0];
        }
      }
    }
    const urlOf = (k) => {
      const u = Object.entries(r.keys || {}).find(([, x]) => x === k)?.[0];
      return u && !isLocal(u) ? u : null;
    };
    const idFrom = (u) =>
      u
        ? decodeURIComponent(
            u
              .split(/[?#]/)[0]
              .split("/")
              .pop()
              .replace(/\.[^.]*$/, ""),
          )
        : null;
    const theme = [...r.events]
      .reverse()
      .find((e) => e.k === "theme" && e.key === "board");
    const boardPath = urlOf(theme ? theme.a : last?.board?.[0]);
    const allBoards = r.boards || boardList() || {};
    const boardName =
      boardPath &&
      Object.keys(allBoards).find((n) => allBoards[n].board === boardPath);
    const board = {
      id:
        boardName ||
        (allBoards.__fallback__ ? "__fallback__" : idFrom(boardPath)),
      path: boardPath,
      cut: {
        a: urlOf(last?.cut?.a?.[0]),
        b: urlOf(last?.cut?.b?.[0]),
      },
      all: allBoards,
    };
    const wins = (w) => rounds.filter((x) => x.winner === w).length;
    const side = (id) => ({
      faction: last?.[id]?.faction ?? null,
      leader: last?.[id]?.leader?.[4] ?? null,
      roundsWon: wins(id),
      peakTotal: peak[id],
      name: r.meta?.players?.[id === "me" ? 0 : 1] ?? null,
      passes: passes[id],
      pfp: myPfp(r, id),
    });
    return {
      winner:
        wins("me") === wins("op")
          ? "draw"
          : wins("me") > wins("op")
            ? "me"
            : "op",
      rounds,
      board,
      me: side("me"),
      op: side("op"),
      states: states.length,
      events: kinds,
      cards: Object.keys(r.info || {}).length,
      assets: assetCount,
      embedded: !!full,
      languages: Object.keys(r.i18n || {}),
    };
  }
  async function wrap(meta, shell, data) {
    const z = async (text) => {
      const u = new Uint8Array(
        await new Response(
          new Blob([text]).stream().pipeThrough(new CompressionStream("gzip")),
        ).arrayBuffer(),
      );
      let bin = "";
      for (let i = 0; i < u.length; i += 32768)
        bin += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
      return btoa(bin);
    };
    const BOOT =
      "const s=document.currentScript,H=document.documentElement,st=document.createElement('style');" +
      "st.textContent='html{background:#17130e}body{display:none}#gwl{position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:#17130e;color:#f4e7c3;font:16px Georgia,serif;text-align:center;padding:20px}#gwl i{width:46px;height:46px;border:4px solid #6f5830;border-top-color:#e9b949;border-radius:50%;animation:gwl 1s linear infinite}@keyframes gwl{to{transform:rotate(360deg)}}';" +
      "document.head.appendChild(st);" +
      "const L=document.createElement('div');L.id='gwl';L.innerHTML='<i></i><span>Loading replay...</span>';H.appendChild(L);" +
      "const say=x=>{L.lastChild.textContent=x};" +
      "addEventListener('DOMContentLoaded',async()=>{try{" +
      "say('Reading replay file...');" +
      "const t=[...document.body.childNodes].map(n=>n==s?'<scr'+'ipt>'+s.text+'</scr'+'ipt>':n.textContent).join('');" +
      "const J=JSON.parse(t);" +
      "const u=async x=>new Response(new Blob([Uint8Array.from(atob(x),c=>c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).text();" +
      "say('Unpacking player...');" +
      "const h=(await u(J.shell)).split('@@DA'+'TA@@').join(J.data);" +
      "say('Starting...');" +
      "document.open();document.write(h);document.close()" +
      "}catch(e){L.firstChild.style.display='none';say('Could not open this replay: '+(e&&e.message||e))}})";
    const esc = (t) =>
      t.replace(
        /[<>&\u007f-\uffff]/g,
        (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
      );
    return (
      '{"boot":"<scr' +
      "ipt>" +
      BOOT +
      "</scr" +
      'ipt>",' +
      '"format":"gwedr","schema":2,"meta":' +
      esc(JSON.stringify(meta)) +
      ',"shell":"' +
      (await z(shell)) +
      '"' +
      ',"data":"' +
      data +
      '"}'
    );
  }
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
    `https://raw.githubusercontent.com/${REPO}/${r.sha}/${encodeURI(p.split("?")[0].replace(/^(\.?\/)+/, "")).replace(/#/g, "%23")}`;
  const parallel = () => {
    const c = navigator.connection;
    return c && (c.saveData || c.effectiveType !== "4g") ? 2 : 4;
  };
  const stringsFor = (r) => {
    const states = r.events.filter((e) => e.k === "state"),
      last = states[states.length - 1]?.s;
    const files = ["me", "op"]
      .map((w) => r.info?.[last?.[w]?.leader?.[5]]?.card?.filename)
      .filter(Boolean);
    const out = {};
    const all = r.i18n || {};
    const srcLang = all.en ? "en" : all[r.lang] ? r.lang : Object.keys(all)[0];
    for (const [l, t] of srcLang ? [["en", all[srcLang]]] : [])
      out[l] = {
        factions: Object.fromEntries(
          Object.entries(t.factions || {}).map(([k, v]) => [
            k,
            { name: v?.name },
          ]),
        ),
        ui: {
          replay: { ...REPORT_STR, ...(t.ui?.replay || {}) },
          elem: { definesJS: { players: t.ui?.elem?.definesJS?.players } },
        },
        card: Object.fromEntries(
          files
            .map((f) => [f, t.card?.[f] ?? t.card?.[f.split("?")[0]]])
            .filter(([, v]) => v !== undefined),
        ),
      };
    return out;
  };
  async function build(r, full, progress) {
    const assets = {},
      src = {},
      list = Object.entries(r.assets);
    let next = 0,
      done = 0,
      failed = 0;
    const live = full ? await currentSha() : null;
    const same = r.sha === "HEAD" || (!!live && r.sha === live);
    console.log(
      "[replay] sha",
      r.sha,
      live
        ? same
          ? "(matches current)"
          : `(current is ${live})`
        : "(current unknown)",
    );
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
            const tries = /^https?:/.test(v)
              ? [v]
              : same
                ? [v, url]
                : live
                  ? [url]
                  : [url, v];
            let got = null;
            for (const t of tries) {
              got = await toData(t, true).catch(() => null);
              if (got) break;
            }
            if (!got) failed++;
            assets[k] = got || url;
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
      instruments: replay_instruments,
    };
    let rep = null;
    try {
      rep = report(r, Object.keys(assets).length, full);
    } catch (e) {
      console.warn("[replay] report", e);
    }
    const meta = {
      format: "gwedr",
      schema: 1,
      v: r.v,
      type: full ? "heavy" : "light",
      sha: r.sha,
      lang: r.lang,
      ...r.meta,
      report: rep,
    };
    try {
      meta.env_vars = { STRNG: stringsFor(r) };
    } catch (e) {
      console.warn("[replay] strings", e);
    }
    const esc = (t) =>
      String(t).replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";");
    const title = esc(
      [
        (r.meta?.players || []).map(pnGame).join(" vs "),
        r.meta?.score,
        isInfinite(r.meta) ? "Infinite Gwent replay" : "Gwent replay",
      ]
        .filter(Boolean)
        .join(" · "),
    );
    const site = location.origin + location.pathname.replace(/[^/]*$/, "");
    const icon = await iconPng([
      document.querySelector('link[rel~="icon"]')?.href,
      site + "favicon.ico",
      raw(r, "favicon.ico"),
      raw(r, "android-chrome-192x192.png"),
      "https://theredmineword.github.io/GWENT/favicon.ico",
    ]);
    const shell = page("@@DATA@@", icon, title).replace(
      "<body>",
      () => "<body>" + metaTag(meta),
    );
    const html = await wrap(
      meta,
      shell,
      await base64(await gzip(JSON.stringify(data))),
    );
    return { html, failed };
  }
  async function player(packed, wrap) {
    const bytes = Uint8Array.from(atob(packed), (c) => c.charCodeAt(0));
    const D = JSON.parse(
      await new Response(
        new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
      ).text(),
    );
    const log = (...a) => console.log("[replay]", ...a);
    (() => {
      const first = document.querySelector('link[rel~="icon"]');
      const apply = (url) => {
        document
          .querySelectorAll('link[rel~="icon"]')
          .forEach((x) => x.remove());
        const n = document.createElement("link");
        n.rel = "icon";
        n.type = "image/png";
        n.href = url;
        document.head.append(n);
      };
      const draw = (im) => {
        try {
          const c = document.createElement("canvas");
          c.width = c.height = 64;
          const x = c.getContext("2d");
          if (im) x.drawImage(im, 0, 0, 64, 64);
          else {
            x.fillStyle = "#17130e";
            x.beginPath();
            x.arc(32, 32, 31, 0, Math.PI * 2);
            x.fill();
            x.lineWidth = 4;
            x.strokeStyle = "#e9b949";
            x.stroke();
            x.fillStyle = "#e9b949";
            x.font = "bold 38px Georgia,serif";
            x.textAlign = "center";
            x.textBaseline = "middle";
            x.fillText("G", 32, 35);
          }
          apply(c.toDataURL("image/png"));
        } catch (e) {}
      };
      const href = first?.href || "";
      if (/^data:image\/png/.test(href)) return apply(href);
      const im = new Image();
      im.onload = () => draw(im);
      im.onerror = () => draw(null);
      im.src = href;
      if (!href) draw(null);
    })();
    const UI = {
      en: "Back|Play|Pause|Next|Save lite copy|Opponent hand|Weather|Hand|Bucket|score|lives|deck|grave|passed|Unknown|Victory|Defeat|Draw|Unfinished|Won by surrender|Lost by surrender|Opponent disconnected|Power|base|Row|Abilities|Official config|Custom server config|Dev environment|Close|Charge|Ability used!|Turn skip!|Fate roll!|Shield used!",
    };
    const KEYS =
      "back|play|pause|next|lite|ophand|weather|hand|bucket|score|lives|deck|grave|passed|unknown|victory|defeat|draw|unfinished|won by surrender|lost by surrender|opponent disconnected|power|base|row|abilities|official|custom|dev|close|charge|ability used|turn skipped|fate roll|shield used".split(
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
    const NN = { me: "NotNamedPlayer-Me", op: "NotNamedPlayer-Opponent" };
    const pn = (n) =>
      n === NN.me
        ? tr("ui.elem.definesJS.players.me") || "You"
        : n === NN.op
          ? tr("ui.elem.definesJS.players.op") || "Opponent"
          : n;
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
      const inf = D.info[key];
      if (inf?.card?.hero) {
        c.classList.add("hero");
        c.append(el("hs", "★"));
      }
      if (pow != null) {
        const b = el("p", pow),
          base = inf?.base;
        if (base != null && !inf.abilities?.includes("witcherschool")) {
          if (pow > base) b.classList.add("up");
          else if (pow < base) b.classList.add("dn");
        }
        c.append(b);
      }
      return c;
    };
    // received + given gifts as real replay cards (click one for details)
    const giftRows = (e, cls) =>
      [
        ["replay_received", e.got],
        ["replay_sent", e.sent],
      ].flatMap(([key, list]) => {
        const row = el(cls);
        row.append(...list.map(cardEl));
        return [el("", "🎁 " + tr("ui.secret_santa." + key)), row];
      });
    const box = (cls, [x, y, w, h], ...kids) => {
      const d = el(cls);
      d.style.cssText = `left:${x}%;top:${y}%;width:${w}%;height:${h}%`;
      d.append(...kids);
      return d;
    };
    const ROW_Y = [1.18, 13.5, 25.82, 39.78, 52.1, 64.42];
    function counterEl(a, y, who) {
      const d = box(
        "score",
        [3.4, y + 2.5, 2.81, 5],
        String(Math.floor(a.current)),
      );
      const desc = plain(tr(`ability.${a.type}.description`));
      d.title = `${T("charge")}: ${a.current}/${a.max}${desc ? "\n" + desc : ""}`;
      d.style.cssText += `;cursor:pointer;border:.2cqw solid #6f5830;background:conic-gradient(#e9b949 ${(a.current / a.max) * 360 || 0}deg,#d9c08966 0)`;
      d.dataset.ab = who;
      d.onclick = () => {
        $("card")?.remove();
        const c = el("card", d.title);
        c.id = "card";
        c.onclick = () => c.remove();
        document.body.append(c);
      };
      return d;
    }
    // a drop in charge between two states means the ability was used
    function abilityFx() {
      const speed = +$("speed").value;
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      for (const who of ["me", "op"]) {
        const a = states[i - 1]?.s[who]?.ability,
          b = states[i]?.s[who]?.ability;
        if (!a || !b || a.type !== b.type || b.current >= a.current) continue;
        const c = document.querySelector(`#game [data-ab="${who}"]`);
        if (!c) continue;
        const shield = b.type.startsWith("scorchstopper"),
          color = shield ? "#6fc3ff" : "#ffcc33";
        if (!still)
          c.animate(
            [
              { transform: "scale(1)", boxShadow: `0 0 0 0 ${color}` },
              {
                transform: "scale(1.5)",
                boxShadow: `0 0 2cqw .8cqw ${color}`,
                offset: 0.25,
              },
              { transform: "scale(1)", boxShadow: "0 0 0 2.5cqw transparent" },
            ],
            { duration: 1200 / speed, easing: "ease-out" },
          );
        const key = shield
          ? "shield used"
          : b.type === "d20cloner"
            ? "fate roll"
            : b.type === "turn_skiper" || b.type === "keadwen_weather"
              ? "turn skipped"
              : "ability used";
        const t = el("t", T(key));
        t.style.cssText = `position:absolute;left:3%;top:${who === "me" ? 58 : 21}%;color:${color};font-size:1.6cqw;z-index:8;pointer-events:none`;
        $("game").append(t);
        t.animate(
          [
            { opacity: 0, transform: "translateY(60%)" },
            { opacity: 1, transform: "none", offset: 0.2 },
            { opacity: 1, transform: "none", offset: 0.8 },
            { opacity: 0, transform: "translateY(-60%)" },
          ],
          NOTE / speed,
        ).onfinish = () => t.remove();
      }
    }
    function scoreBar(me, op) {
      if (me.won === undefined || op.won === undefined) return [];
      const part = (css, text) => {
        const d = el("t", text);
        d.style.cssText = css;
        return d;
      };
      const shield = (p) =>
        part(
          `flex:none;width:2.2cqw;height:2.2cqw;background:${img(p.shield)} center/contain no-repeat`,
        );
      const total = me.won + op.won;
      const track = part(
        "flex:1;height:.8cqw;background:#b8302a;border:.15cqw solid #cf8e09;border-radius:1cqw;overflow:hidden",
      );
      track.append(
        part(
          `height:100%;background:#2a6fd0;width:${total ? (100 * me.won) / total : 50}%`,
        ),
      );
      const bar = box(
        "ib",
        [35, 0.3, 30, 4],
        shield(me),
        part("font-size:1.1cqw", String(me.won)),
        track,
        part("font-size:1.1cqw", String(op.won)),
        shield(op),
      );
      bar.style.cssText +=
        ";display:flex;align-items:center;gap:.5cqw;z-index:5";
      return [bar];
    }
    function side(p, me, fogged) {
      const f = box("pfp", [6.66, me ? 62.89 : 25.58, 5.14, 10]);
      f.style.backgroundImage = img(p.pfp);
      const y0 = me ? 62.89 : 25.58;
      const shield = box("sh", [8.7, y0 + 7, 3.2, 3.2]);
      shield.style.backgroundImage = img(p.shield);
      const fname = p.faction
        ? tr("factions." + p.faction + ".name") || p.factionName
        : "";
      const fbox = box("t fn", [12.43, me ? 70.3 : 27.95, 9.73, 2.3], fname);
      fbox.title = fname;
      const gem = (n) => el("gem" + (n < p.hp ? " on" : ""));
      return [
        f,
        ...(p.shield ? [shield] : []),
        ...(fname ? [fbox] : []),
        box("t", [12.43, me ? 67.4 : 25.12, 9.73, 2.8], pn(p.name)),
        box(
          "hand",
          [12.49, me ? 62.74 : 32.57, 9.6, 3.87],
          el("t", `${T("hand")}: ${me ? p.hand.length : p.hand}`),
          ...(p.won === undefined ? [gem(1), gem(0)] : []),
        ),
        box(
          "score",
          [22.23, me ? 65.53 : 28.22, 2.81, 5],
          String(fogged ? "?" : p.total),
        ),
        ...(p.ability ? [counterEl(p.ability, y0, me ? "me" : "op")] : []),
        ...(p.passed
          ? [box("t mid", [0, me ? 59.3 : 37, 23.45, 2.8], T("passed"))]
          : []),
        ...(p.leader
          ? [
              box("z", [7.29, me ? 77.22 : 7.55, 5.24, 12.5], cardEl(p.leader)),
            ].map((d) => (p.used && d.classList.add("used"), d))
          : []),
        (() => {
          const d = box(
            "pile",
            [80.36, me ? 76.44 : 6.5, 5.8, 13.5],
            `${T("grave")}\n${p.grave}`,
          );
          d.style.cursor = "pointer";
          d.onclick = () => showGrave(p, me);
          return d;
        })(),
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
      if (
        ![
          "fireworks",
          "sound",
          "anim",
          "notif",
          "leader",
          "d20",
          "santa",
          "coin",
        ].includes(e.k)
      )
        return;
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
        W = document.documentElement.clientWidth || innerWidth,
        H = innerHeight;
      const sides = r.left > 1 && r.left >= r.top;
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
      document.querySelector("#card.gifts")?.remove();
      $("toss")?.remove();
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
        ...scoreBar(s.me, s.op),
        ...[
          [s.potions?.op, 21.2],
          [s.potions?.me, 55.6],
        ].flatMap(([list, y]) =>
          list?.length
            ? [
                box(
                  "pot",
                  [0.5, y, 22.5, 3.4],
                  ...list.map((x) => {
                    const b = el("pb", `🧪 ${potionName(x)} (${x.turns})`);
                    b.title = potionText(x);
                    return b;
                  }),
                ),
              ]
            : [],
        ),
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
            `${T(D.result)}\n${m.players.map(pn).join(" vs ")}\n${m.score} | ${time} | ${new Date(m.end).toLocaleString()}\n${(m.infinite ?? m.mode === "infinite") ? "Infinite Gwent\n" : ""}${T(m.server.type)}${m.server.host ? ` (${m.server.host})` : ""}`,
          ),
        );
      }
      moving = before && enter(before) ? MOVE : 0;
      $("seek").value = i;
      $("pos").textContent = `${i + 1}/${states.length}`;
      markChanges();
      const coin = cues[i].find((e) => e.k === "coin");
      if (coin) {
        const d = el("toss"),
          icon = el("ico");
        d.id = "toss";
        icon.style.backgroundImage = img(coin.a);
        d.append(icon, el("", coinText(coin)));
        d.onclick = () => d.remove();
        document.body.append(d);
      }
      if (animated) abilityFx();
      renderLog();
    }
    function markChanges() {
      const prev = states[i - 1]?.s;
      if (!prev) return;
      const old = new Map();
      [
        ...prev.rows.flatMap((r) => r.cards),
        ...prev.weather,
        ...prev.bucket,
        ...prev.me.hand,
      ].forEach((c) => c[2] != null && old.set(String(c[3]), c[2]));
      document.querySelectorAll("#game .c").forEach((c) => {
        const now = Number(c.querySelector(".p")?.textContent),
          was = old.get(c.dataset.id);
        if (was == null || isNaN(now) || now === was) return;
        const d = now - was;
        c.append(
          el("dl " + (d > 0 ? "up" : "dn"), (d > 0 ? "+" : "−") + Math.abs(d)),
        );
      });
    }

    const potionTpl = (x) => tr(x.key) || x.tpl || x.id;
    const potionName = (x) =>
      plain((/<color[^>]*>(.*?)<\/color>/.exec(potionTpl(x)) || [, x.id])[1]);
    const potionText = (x) =>
      plain(String(potionTpl(x)).replace(/<\/?color[^>]*>/g, "")).replace(
        "%s",
        x.turns,
      );
    const LOGDEF = {
      log_download: "Save log (.txt)",
      log_starts: "{p} starts",
      log_rigged: "Scoia'tael rigged the coin",
      grave_title: "Graveyard: {p}",
      grave_empty: "Empty.",
      grave_unknown:
        "The card list was not recorded in this replay ({n} cards).",
      log_potion_on: "{t} became active for {p}",
      log_potion_off: "{t} ended for {p}",
      log: "Log",
      log_empty: "Nothing yet.",
      log_played: "{p} played {c} into {r}",
      log_played_weather: "{p} played {c} (weather)",
      log_added: "{c} was added to {r}",
      log_added_weather: "{c} was added to the weather",
      log_added_bucket: "{c} was added to the bucket",
      log_added_bucket_by: "{c} was added to the bucket by {p}'s leader",
      log_moved: "{c} moved to {r}",
      log_removed: "{c} left the board",
      log_cleared: "Board cleared ({n} cards)",
      log_passed: "{p} passed",
      log_life: "{p} lost a life ({n} left)",
      log_leader: "{p} used leader {c}",
      log_drew: "{p} drew {c}",
      log_drew_n: "{p} drew {n} cards",
      log_row_close: "Close Combat row",
      log_row_ranged: "Ranged row",
      log_row_siege: "Siege row",
      log_side_me: "your",
      log_side_op: "enemy",
    };
    const L = (k, v = {}) =>
      String(D.i18n[lang]?.ui?.replay?.[k] || LOGDEF[k] || k).replace(
        /\{(\w+)\}/g,
        (m, n) => (v[n] != null ? v[n] : m),
      );
    function coinText(e) {
      const p = states[0]?.s?.[e.me ? "me" : "op"]?.name;
      const text = L("log_starts", { p: pn(p) });
      return e.rigged ? `${L("log_rigged")}\n${text}` : text;
    }
    const ROW_TYPE = ["siege", "ranged", "close", "close", "ranged", "siege"];
    function locate(s) {
      const m = new Map();
      s.rows.forEach((r, n) => {
        r.cards.forEach((c) => m.set(c[3], { z: "row", r: n }));
        if (r.special) m.set(r.special[3], { z: "row", r: n });
      });
      s.weather.forEach((c) => m.set(c[3], { z: "wx" }));
      s.bucket.forEach((c) => m.set(c[3], { z: "bk" }));
      s.me.hand.forEach((c) => m.set(c[3], { z: "hand" }));
      return m;
    }
    const logEntries = (() => {
      const out = [];
      const count = (h) => (Array.isArray(h) ? h.length : Number(h) || 0);
      const allCards = (s) =>
        [
          ...s.rows.flatMap((r) => [...r.cards, r.special]),
          ...s.weather,
          ...s.bucket,
          ...s.me.hand,
        ].filter(Boolean);
      for (let k = 1; k < states.length; k++) {
        const a = states[k - 1].s,
          b = states[k].s,
          pa = locate(a),
          pb = locate(b),
          add = (key, v) => out.push({ i: k, key, v });
        let opBudget = Math.max(0, count(a.op.hand) - count(b.op.hand));
        const nm = { me: b.me.name, op: b.op.name };
        const names = new Map();
        allCards(b).forEach((c) => names.set(c[3], { c: c[1], ck: c[5] }));
        allCards(a).forEach(
          (c) => names.has(c[3]) || names.set(c[3], { c: c[1], ck: c[5] }),
        );
        for (const [id, w] of pb) {
          if (w.z === "hand") continue;
          const was = pa.get(id);
          if (was && was.z === w.z && was.r === w.r) continue;
          const cn = names.get(id) || {},
            place = w.z === "row" ? { r: w.r } : {};
          if (was && was.z !== "hand") {
            if (w.z === "row") add("log_moved", { ...cn, ...place });
            continue;
          }
          if (w.z === "bk") {
            const lead = ["me", "op"].filter((x) => b[x].used);
            lead.length === 1
              ? add("log_added_bucket_by", { ...cn, p: nm[lead[0]] })
              : add("log_added_bucket", { ...cn });
            continue;
          }
          let who = null;
          if (was && was.z === "hand") who = "me";
          else if (opBudget > 0) ((who = "op"), opBudget--);
          const suffix = w.z === "wx" ? "_weather" : "";
          add((who ? "log_played" : "log_added") + suffix, {
            ...cn,
            p: who ? nm[who] : "",
            ...place,
          });
        }
        const gone = [...pa].filter(([id, w]) => w.z !== "hand" && !pb.has(id));
        if (gone.length >= 4) add("log_cleared", { n: gone.length });
        else
          gone.forEach(([id]) =>
            add("log_removed", { ...(names.get(id) || {}) }),
          );
        for (const who of ["me", "op"]) {
          if (b[who].passed && !a[who].passed)
            add("log_passed", { p: nm[who] });
          if (b[who].hp < a[who].hp)
            add("log_life", { p: nm[who], n: b[who].hp });
          if (b[who].used && !a[who].used)
            add("log_leader", {
              p: nm[who],
              c: b[who].leader?.[1] || "",
              ck: b[who].leader?.[5],
            });
        }
        for (const who of ["me", "op"]) {
          const before = new Map(
              (a.potions?.[who] || []).map((x) => [x.id, x]),
            ),
            after = new Map((b.potions?.[who] || []).map((x) => [x.id, x]));
          after.forEach(
            (x, id) =>
              before.has(id) || add("log_potion_on", { p: nm[who], pot: x }),
          );
          before.forEach(
            (x, id) =>
              after.has(id) || add("log_potion_off", { p: nm[who], pot: x }),
          );
        }
        const drawn = b.me.hand.filter((c) => !pa.has(c[3]));
        if (drawn.length > 3) add("log_drew_n", { p: nm.me, n: drawn.length });
        else
          drawn.forEach((c) =>
            add("log_drew", { p: nm.me, c: c[1], ck: c[5] }),
          );
      }
      cues.forEach((list, i) =>
        list
          .filter((e) => e.k === "coin")
          .forEach((coin) => out.push({ i, coin })),
      );
      D.events
        .filter((e) => e.k === "notif" && (e.en || e.local))
        .forEach((e) => {
          let n = 0;
          while (n + 1 < states.length && states[n + 1].t <= e.t) n++;
          out.push({ i: n, raw: e });
        });
      D.events
        .filter((e) => e.k === "santa")
        .forEach((e) => {
          let n = 0;
          while (n + 1 < states.length && states[n + 1].t <= e.t) n++;
          out.push({ i: n, santa: e });
        });
      return out
        .map((e, n) => ({ ...e, n }))
        .sort((x, y) => x.i - y.i || x.n - y.n);
    })();
    function showGrave(p, me) {
      stop();
      $("card")?.remove();
      const box = el("card gv"),
        x = document.createElement("button");
      box.id = "card";
      x.className = "x";
      x.textContent = "✕";
      x.title = T("close");
      x.setAttribute("aria-label", x.title);
      box.append(x, el("nm", L("grave_title", { p: pn(p.name) })));
      if (!p.graveCards) box.append(el("", L("grave_unknown", { n: p.grave })));
      else if (!p.graveCards.length) box.append(el("", L("grave_empty")));
      else {
        const grid = el("gg");
        grid.append(...p.graveCards.map(cardEl));
        box.append(grid);
      }
      x.onclick = (ev) => (ev.stopPropagation(), box.remove());
      document.body.append(box);
    }
    function logTxt() {
      const clock = (ms) =>
          `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`,
        t0 = states[0]?.t || 0,
        m = D.meta,
        first = states[0]?.s,
        head = [
          (m?.infinite ?? m?.mode === "infinite")
            ? "GWENT replay log (Infinite Gwent)"
            : "GWENT replay log",
          (m?.players || [first?.me.name, first?.op.name]).map(pn).join(" vs "),
          [T(D.result), m?.score].filter(Boolean).join(" | "),
          m?.end ? new Date(m.end).toLocaleString() : "",
        ].filter(Boolean);
      head.push("");
      return (
        head.join("\n") +
        "\n" +
        logEntries
          .map(
            (e) => `[${clock(Math.max(0, states[e.i].t - t0))}] ${logText(e)}`,
          )
          .join("\n") +
        "\n"
      );
    }
    function downloadLog() {
      const a = document.createElement("a"),
        url = URL.createObjectURL(
          new Blob([logTxt()], { type: "text/plain;charset=utf-8" }),
        );
      a.href = url;
      a.download = `gwent-replay-log-${new Date(D.meta?.end || Date.now()).toISOString().slice(0, 16).replace(/:/g, "-")}.txt`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    $("logdl").onclick = downloadLog;
    function logText(e) {
      if (e.coin) return coinText(e.coin).replace(/\n/g, " - ");
      if (e.santa)
        return ["received", "sent"]
          .map((k) => {
            const list = e.santa[k === "received" ? "got" : "sent"];
            return `🎁 ${tr("ui.secret_santa.replay_" + k)}: ${list.map((c) => plain(c[1])).join(", ") || "-"}`;
          })
          .join(" | ");
      if (e.raw)
        return plain(
          tr("ui.notif." + e.raw.name) || e.raw.local || e.raw.en,
        ).replace(/\n+/g, " ");
      const v = { ...e.v };
      if (v.p) v.p = pn(v.p);
      if (v.ck && D.info[v.ck]) v.c = nameOf(D.info[v.ck]);
      else if (v.c === "Unknown") v.c = T("unknown");
      if (v.pot) v.t = potionName(v.pot);
      if (v.r != null)
        v.r =
          L("log_row_" + ROW_TYPE[v.r]) +
          (v.r < 3 ? " (" + L("log_side_op") + ")" : "");
      return L(e.key, v);
    }
    function renderLog() {
      const p = $("logp");
      if (!p || p.hidden) return;
      const shown = logEntries.filter((e) => e.i <= i);
      p.replaceChildren(
        ...(shown.length
          ? shown.map((e) => {
              const d = el(
                "lg" + (e.raw ? " lgn" : "") + (e.i === i ? " lgc" : ""),
              );
              if (e.santa) {
                d.append(...giftRows(e.santa, "gr"));
                d.querySelectorAll(".c").forEach((c) => {
                  const open = c.onclick;
                  c.onclick = (ev) => (ev.stopPropagation(), open());
                });
              } else d.textContent = logText(e);
              d.onclick = () => (stop(), show(e.i));
              return d;
            })
          : [el("lg", L("log_empty"))]),
      );
      p.scrollTop = p.scrollHeight;
    }
    $("logbtn").onclick = () => {
      $("logp").hidden = !$("logp").hidden;
      renderLog();
    };
    function parseABC(abc) {
      // Also takes a base64 MIDI file, with or without a data: URI prefix.
      const b64 = abc.replace(/^\s*data:[^,]*,/, "").replace(/\s+/g, "");
      if (b64.startsWith("TVRoZA")) return parseMIDI(b64);
      function parseMIDI(text) {
        const B = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
        let p = 0;
        const num = (n) => {
          let v = 0;
          while (n--) v = v * 256 + B[p++];
          return v;
        };
        const vlq = () => {
          let v = 0,
            c;
          do {
            c = B[p++];
            v = v * 128 + (c & 127);
          } while (c & 128);
          return v;
        };
        p = 4;
        const headLen = num(4);
        num(2);
        const tracks = num(2),
          div = num(2);
        p = 8 + headLen;
        const notes = [],
          tempos = [],
          voices = new Map();
        for (let tr = 0; tr < tracks && p < B.length; ) {
          const id = num(4),
            size = num(4),
            end = p + size;
          if (id !== 0x4d54726b) {
            p = end;
            continue;
          }
          const open = new Map(),
            program = Array(16).fill(0);
          let tick = 0,
            status = 0;
          while (p < end) {
            tick += vlq();
            if (B[p] & 128) status = B[p++];
            if (status >= 0xf0) {
              const type = status === 0xff ? B[p++] : null,
                len = vlq();
              if (type === 0x51)
                tempos.push({
                  tick,
                  us: B[p] * 65536 + B[p + 1] * 256 + B[p + 2],
                });
              p += len;
              continue;
            }
            const kind = status >> 4,
              ch = status & 15,
              a = B[p++],
              b = kind === 12 || kind === 13 ? 0 : B[p++];
            if (kind === 12) program[ch] = a;
            if ((kind !== 8 && kind !== 9) || ch === 9) continue; // channel 10 is percussion
            const key = ch * 128 + a,
              list = open.get(key) || [];
            open.set(key, list);
            if (kind === 9 && b) {
              const name = tr + ":" + ch;
              if (!voices.has(name))
                voices.set(name, { n: voices.size, program: program[ch] });
              list.push({ from: tick, midi: a, voice: voices.get(name).n });
            } else {
              const x = list.shift();
              if (x) notes.push({ ...x, to: tick });
            }
          }
          p = end;
          tr++;
        }
        tempos.sort((a, b) => a.tick - b.tick);
        const seconds = (tick) => {
          if (div & 0x8000) return tick / ((256 - (div >> 8)) * (div & 255));
          let s = 0,
            last = 0,
            us = 500000;
          for (const t of tempos) {
            if (t.tick >= tick) break;
            s += ((t.tick - last) * us) / div / 1e6;
            last = t.tick;
            us = t.us;
          }
          return s + ((tick - last) * us) / div / 1e6;
        };
        const out = notes
          .map((x) => ({
            t: seconds(x.from),
            d: seconds(x.to) - seconds(x.from),
            midi: x.midi,
            voice: x.voice,
          }))
          .sort((a, b) => a.t - b.t);
        return {
          programs: [...voices.values()].map((v) => v.program),
          length: out.reduce((m, x) => Math.max(m, x.t + x.d), 0),
          notes: out,
        };
      }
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
    const INSTRUMENTS = D.instruments;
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
      // seconds of music queued in advance, so a busy phone does not starve it
      const AHEAD = 10;
      function tone(x, when) {
        const name = INSTRUMENTS[o.instruments?.[x.voice]]
          ? o.instruments[x.voice]
          : byProgram(song.programs[x.voice]);
        const ins = INSTRUMENTS[name],
          atk = Math.max(ins.a, 0.012),
          rel = 0.18,
          end = when + Math.max(x.d, atk + 0.05);
        const osc = ctx.createOscillator(),
          filter = ctx.createBiquadFilter(),
          g = ctx.createGain();
        osc.setPeriodicWave(
          (waves[name] ||= ctx.createPeriodicWave(
            new Float32Array(ins.h.length + 1),
            new Float32Array([0, ...ins.h]),
          )),
        );
        const freq = 440 * 2 ** ((x.midi - 69) / 12);
        const peak = 0.1 * Math.min(1, (700 / freq) ** 0.6);
        osc.frequency.value = freq;
        filter.type = "lowpass";
        filter.frequency.value = Math.min(ins.cut, Math.max(700, freq * 5));
        filter.Q.value = 0.2;
        g.gain.setValueAtTime(0, when);
        g.gain.linearRampToValueAtTime(peak, when + atk);
        g.gain.exponentialRampToValueAtTime(peak * ins.hold, end);
        g.gain.setValueAtTime(peak * ins.hold, end);
        g.gain.linearRampToValueAtTime(0, end + rel);
        if (ins.vib) {
          const lfo = ctx.createOscillator(),
            depth = ctx.createGain();
          lfo.frequency.value = ins.vib;
          depth.gain.value = osc.frequency.value * 0.005;
          lfo.connect(depth).connect(osc.frequency);
          lfo.start(when);
          lfo.stop(end + rel + 0.05);
        }
        osc.connect(filter).connect(g).connect(out);
        osc.start(Math.max(when, ctx.currentTime));
        osc.stop(end + rel + 0.05);
      }
      function pump() {
        while (ctx.state === "running") {
          const x = song.notes[at],
            when = loop + x.t;
          if (when > ctx.currentTime + AHEAD) break;
          if (when >= ctx.currentTime - 0.25) tone(x, when);
          if (++at >= song.notes.length) ((at = 0), (loop += song.length));
        }
      }
      return {
        ready: song.notes.length > 0,
        play() {
          if (!this.ready) return;
          if (!ctx) {
            // bigger audio buffer: fewer dropouts, latency does not matter for music
            ctx = new AudioContext({ latencyHint: "playback" });
            out = ctx.createGain();
            out.gain.value = level();
            const limit = ctx.createDynamicsCompressor();
            limit.threshold.value = -20;
            limit.knee.value = 30;
            limit.ratio.value = 4;
            limit.attack.value = 0.01;
            limit.release.value = 0.3;
            const tame = ctx.createBiquadFilter();
            tame.type = "lowpass";
            tame.frequency.value = 6500;
            tame.Q.value = 0.3;
            const len = Math.floor(ctx.sampleRate * 1.4),
              ir = ctx.createBuffer(2, len, ctx.sampleRate);
            for (let c = 0; c < 2; c++) {
              const d = ir.getChannelData(c);
              for (let k = 0; k < len; k++)
                d[k] = (Math.random() * 2 - 1) * (1 - k / len) ** 3;
            }
            const verb = ctx.createConvolver(),
              wet = ctx.createGain();
            verb.buffer = ir;
            wet.gain.value = 0.22;
            out.connect(tame);
            tame.connect(limit);
            tame.connect(verb);
            verb.connect(wet);
            wet.connect(limit);
            limit.connect(ctx.destination);
            loop = ctx.currentTime + 0.1;
            setInterval(pump, 200);
            document.addEventListener("visibilitychange", () => {
              if (!document.hidden) ctx.resume().then(pump);
            });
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
      if (e.k === "d20") {
        document.querySelectorAll(".note").forEach((x) => x.remove());
        const t = (k) => plain(tr("ability_counter.d20.roll." + k)) || "";
        const res =
          e.roll === 1 ? 1 : e.roll === 20 ? 2 : e.roll % 2 === 0 ? 3 : 4;
        const n = el(
          "note",
          `${t(e.op ? "name_sideB" : "name")}\n🎲 ${e.roll}\n${t("res" + res)}`,
        );
        document.body.append(n);
        setTimeout(() => n.remove(), NOTE / speed);
        return;
      }
      if (e.k === "sound") return void playSound(e);
      if (e.k === "fireworks") {
        if (!e.id) return;
        const card = document.querySelector(`.c[data-id="${e.id}"]`);
        (e.clips || []).forEach((a, b) =>
          setTimeout(() => playSound({ a, v: 0.7 }), (400 + b * 250) / speed),
        );
        if (!e.lib) return;
        return void replayFx(e.lib)
          .then((fx) => fx.launch(e.bursts, card, speed))
          .catch((err) => log("fireworks failed", err));
      }
      if (e.k === "santa") {
        $("card")?.remove();
        const n = el("card gv gifts"),
          x = document.createElement("button");
        n.id = "card";
        x.className = "x";
        x.textContent = "✕";
        x.title = T("close");
        x.setAttribute("aria-label", x.title);
        x.onclick = () => n.remove();
        n.append(x, ...giftRows(e, "gg"));
        document.body.append(n);
        // closes by itself only while playing; stays when paused or stepping
        setTimeout(() => timeout && n.remove(), (NOTE * 2) / speed);
        return;
      }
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
    let fireworksFx = null;
    const replayFx = (key) =>
      (fireworksFx ||= fetch(A(key))
        .then((res) => res.text())
        .then((code) => {
          const script = document.createElement("script");
          script.textContent = code;
          document.head.append(script);
          return window.FireworksFx;
        }));
    function step() {
      const from = states[i].t,
        to = states[i + 1]?.t ?? Infinity,
        speed = +$("speed").value;
      const now = cues[i],
        later = (ms, f) => timers.push(setTimeout(f, ms / speed));
      timers = [];
      let end = moving;
      if (now.some((e) => e.k === "coin")) end += NOTE;
      now.forEach((e) => {
        if (e.k === "fireworks" && e.id) {
          later(moving, () => fire(e, speed));
          end += 1600;
        }
        if (e.k === "sound")
          e.lead ? fire(e, speed) : later(moving, () => fire(e, speed));
        if (e.k === "anim") later(moving, () => fire(e, speed));
      });
      if (now.some((e) => e.k === "anim")) end += 1600;
      now
        .filter((e) => e.k === "d20")
        .forEach((e) => {
          later(end, () => fire(e, speed));
          end += NOTE;
        });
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
      now
        .filter((e) => e.k === "santa")
        .forEach((e) => {
          later(end, () => fire(e, speed));
          end += NOTE * 2;
        });
      if (i >= states.length - 1) return stop();
      const wait = Math.max(Math.min(to - from, 2500), end + 500, 900);
      timeout = setTimeout(() => {
        show(i + 1, true);
        step();
      }, wait / speed);
    }
    let relayoutRaf = 0;
    function relayout() {
      cancelAnimationFrame(relayoutRaf);
      relayoutRaf = requestAnimationFrame(() => {
        const nav = document.querySelector("nav");
        if (nav)
          document.documentElement.style.setProperty(
            "--navh",
            nav.offsetHeight + "px",
          );
        const s = states[i]?.s;
        if (!s) return;
        const theme = D.events
          .filter(
            (e) => e.k === "theme" && e.key === "board" && e.t <= states[i].t,
          )
          .pop();
        frame(theme ? theme.a : s.board);
      });
    }
    addEventListener("resize", relayout);
    addEventListener("orientationchange", () => {
      relayout();
      setTimeout(relayout, 250);
    });
    if (window.visualViewport)
      visualViewport.addEventListener("resize", relayout);
    relayout();
    setTimeout(relayout, 300);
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
        .filter((e) => e.k === "fireworks")
        .forEach((e) => fire(e, +$("speed").value));
      cues[i]
        .filter((e) => e.k === "leader" || e.k === "santa")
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
      $("logbtn").textContent = "☰ " + L("log");
      $("logdl").textContent = "⬇ " + L("log_download");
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
        // The live DOM carries inline data: URIs (board in #game, #cut halves,
        // leader art...). Reset everything the player rebuilds on load, or
        // they get baked into the shell and the lite copy grows instead of shrinking.
        const game = doc.querySelector("#game");
        game.replaceChildren();
        game.removeAttribute("style");
        doc.querySelectorAll("#cut,#lead").forEach((n) => n.remove());
        const logp = doc.querySelector("#logp");
        if (logp) {
          logp.replaceChildren();
          logp.hidden = true;
        }
        doc.removeAttribute("style");
        doc.querySelectorAll("[style]").forEach((n) => {
          if (/(data|blob):/i.test(n.getAttribute("style")))
            n.removeAttribute("style");
        });
        const tag = doc.querySelector("meta-gwenting");
        let metaObj = {};
        try {
          metaObj = JSON.parse(tag?.textContent || "{}");
        } catch (e) {}
        metaObj.type = "light";
        if (metaObj.report) metaObj.report.embedded = false;
        const raw = JSON.stringify(metaObj);
        if (tag) tag.textContent = raw;
        doc.querySelector("#lite").hidden = true;
        const z = await new Response(
          new Blob([JSON.stringify(d)])
            .stream()
            .pipeThrough(new CompressionStream("gzip")),
        ).arrayBuffer();
        let bin = "";
        new Uint8Array(z).forEach((b) => (bin += String.fromCharCode(b)));
        doc.querySelector("#data").textContent = "@@DA" + "TA@@";
        const a = document.createElement("a");
        a.href = URL.createObjectURL(
          new Blob(
            [
              await wrap(
                JSON.parse(raw),
                "<!doctype html>" + doc.outerHTML,
                btoa(bin),
              ),
            ],
            { type: "text/html" },
          ),
        );
        a.download = "gwent-replay-lite.gwedr.html";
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
    "body{margin:0;overflow-x:hidden;background:#17130e;color:#f4e7c3;font:14px Georgia,serif}#game{position:relative;container-type:size;margin:auto;width:min(100%,calc((100vh - var(--navh,48px))*16/9));width:min(100%,calc((100dvh - var(--navh,48px))*16/9));aspect-ratio:16/9;background:center/100% 100% no-repeat;overflow:hidden}:where(#game>div){font-size:1cqw}.hand{display:flex;align-items:center;gap:.25cqw}.hand .t{margin-right:.2cqw}#game>div{position:absolute;box-sizing:border-box}.z{display:flex;justify-content:center;gap:.15cqw}.c{flex:0 1 auto;height:100%;aspect-ratio:48/66;min-width:0;background-size:cover;position:relative;font-size:1cqw}.p{position:absolute;left:0;top:0;background:#000c;padding:0 .25cqw}.pot{display:flex;flex-direction:column;justify-content:flex-end;gap:.1cqw}.pb{font-size:.85cqw;line-height:1.2;background:#2b4a22cc;color:#eaf5d8;border:.1cqw solid #6f9b4a;border-radius:.4cqw;padding:0 .4cqw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.card.gv{width:min(560px,94vw)}.gg{display:grid;grid-template-columns:repeat(auto-fill,minmax(64px,1fr));gap:6px;margin-top:8px;text-align:left}.gv .c{height:auto;width:100%;font-size:12px}.gv .p{font-size:12px}.gv .hs{font-size:11px}.p.up{color:#e0a800}.p.dn{color:#ff5a4d}.c.hero{box-shadow:inset 0 0 0 .2cqw #e9b949}.hs{position:absolute;right:0;top:0;background:#000c;color:#e9b949;padding:0 .2cqw;font-size:.9cqw;line-height:1.2}.dl{position:absolute;left:0;bottom:0;background:#000d;padding:0 .25cqw;font-weight:700;font-size:1cqw;pointer-events:none}.dl.up{color:#6fdc6f}.dl.dn{color:#ff5a4d}.pfp{background-size:cover;border-radius:50%}.sh{background-size:contain;background-repeat:no-repeat;background-position:center;filter:drop-shadow(0 0 .2cqw #000)}.fn{font-size:.95cqw;font-weight:400;color:#d9c089}.t{white-space:nowrap;overflow:hidden;font-weight:700;text-shadow:0 0 .3cqw #000}.mid{text-align:center}.gem{flex:none;width:2.11cqw;aspect-ratio:1;box-sizing:border-box;border-radius:50%;background:#0009;border:.15cqw solid #776}.gem.on{background:#c8352b}.score,.pile{display:flex;align-items:center;justify-content:center;text-align:center;white-space:pre-line}.score{background:#d9c089;color:#000;border-radius:50%;font-weight:700;font-size:1.3cqw}.pile{background:#0008}.veil{background:#9aa3adcc}.row-score.veil{background:#9aa3ad}.note{position:fixed;left:0;right:0;top:35%;z-index:20;display:flex;gap:12px;align-items:center;justify-content:center;padding:14px;background:#000d;white-space:pre-line;text-align:center;font-size:clamp(13px,3.6vmin,18px);box-sizing:border-box;max-height:60vh;overflow:hidden}#toss{position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:15;display:flex;gap:12px;align-items:center;padding:8px 18px 8px 10px;width:max-content;max-width:94vw;box-sizing:border-box;background:#2d2418;border:2px solid #e9b949;border-radius:40px;white-space:pre-line;cursor:pointer}.ico{width:64px;height:64px;flex:none;background:center/contain no-repeat}.final{left:25%;right:25%;top:30%;z-index:10;white-space:pre-line;text-align:center;font-size:clamp(10px,2.2cqw,20px);padding:min(12px,1.2cqw);background:#000d;border:2px solid #6f5830}.card{position:fixed;z-index:30;left:50%;top:50%;transform:translate(-50%,-50%);width:min(320px,90vw);max-height:85vh;overflow:auto;padding:14px;background:#2d2418;border:2px solid #6f5830;white-space:pre-line;text-align:center}.x{position:sticky;top:0;float:right;width:36px;height:36px;margin:-6px -6px 0 0;border:2px solid #6f5830;border-radius:50%;background:#17130e;color:#f4e7c3;font-size:18px;cursor:pointer;z-index:1}.art{width:140px;height:190px;margin:auto;background:center/contain no-repeat}.c{cursor:pointer}.gifts .gg{grid-template-columns:repeat(auto-fit,96px);justify-content:center;margin-bottom:10px}.lg .gr{display:flex;gap:4px;margin:3px 0}.lg .gr .c{height:62px;flex:none;font-size:11px}.fx{position:absolute;inset:0;background:center/contain no-repeat;z-index:5}nav{position:sticky;bottom:0;display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;padding:8px;padding-bottom:calc(8px + env(safe-area-inset-bottom,0px));padding-left:calc(8px + env(safe-area-inset-left,0px));padding-right:calc(8px + env(safe-area-inset-right,0px));background:#2d2418;box-sizing:border-box;width:100%}nav button,nav select{min-height:34px;touch-action:manipulation}#seek{flex:1 1 120px;min-width:80px}html{-webkit-text-size-adjust:100%;overflow-x:hidden}";
  const CUT_CSS =
    "body{display:flex;flex-direction:column;justify-content:center;min-height:100vh;min-height:100dvh;width:100%}#game{flex:none}nav{background:rgba(23,19,14,.8)}#cut>div{position:fixed;z-index:-1;background-repeat:no-repeat}#cut.dim>div{filter:brightness(.45) saturate(.9)}.used{filter:grayscale(1) brightness(.6)}#lead{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;pointer-events:none;z-index:20;box-sizing:border-box;padding:2vh 4vw;text-align:center;font-size:clamp(14px,4vmin,20px);text-shadow:0 0 6px #000}#lead .art{flex:none;margin:0;width:auto;height:min(60vh,110vw);aspect-ratio:48/66;background:center/contain no-repeat}.nm{margin:10px 0 6px;padding-bottom:6px;border-bottom:1px solid #6f5830;color:#e9b949;font-size:22px;font-weight:700;letter-spacing:.02em}.sub{margin-bottom:8px;color:#c9b88f;font-style:italic}.bucket{background:center/cover no-repeat}#logbtn{position:fixed;z-index:40;top:calc(6px + env(safe-area-inset-top,0px));right:calc(6px + env(safe-area-inset-right,0px));min-height:34px;padding:4px 10px;border:2px solid #6f5830;border-radius:6px;background:#17130ecc;color:#f4e7c3;font:600 13px Georgia,serif;cursor:pointer;touch-action:manipulation}#logp{position:fixed;z-index:39;top:calc(46px + env(safe-area-inset-top,0px));right:calc(6px + env(safe-area-inset-right,0px));width:min(340px,calc(100vw - 12px));max-height:min(55vh,calc(100dvh - 120px));overflow-y:auto;overscroll-behavior:contain;box-sizing:border-box;padding:4px;background:#17130ee6;border:2px solid #6f5830;border-radius:6px;font:13px/1.3 Georgia,serif}#logp[hidden]{display:none}.lg{padding:5px 6px;border-bottom:1px solid #3a2f1e;cursor:pointer}.lg:last-child{border-bottom:0}.lgn{color:#e9b949;font-style:italic}.lgc{background:#4a3a1c}#game>.wx{z-index:2;pointer-events:none;background:bottom/cover no-repeat}";
  const page = (data, icon, title = "Gwent replay") =>
    `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" type="image/png" href="${icon}"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${title}</title><style>meta-gwenting{display:none}#ld{position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:#17130e;color:#f4e7c3;font:16px Georgia,serif}#ld i{width:46px;height:46px;border:4px solid #6f5830;border-top-color:#e9b949;border-radius:50%;animation:ld 1s linear infinite}@keyframes ld{to{transform:rotate(360deg)}}${CSS}${CUT_CSS}</style></head><body><div id="ld"><i></i><span>Loading replay...</span></div><div id="game"></div><nav><button id="prev">Back</button><button id="play">Play</button><button id="next">Next</button><input id="seek" type="range" min="0"><span id="pos"></span><select id="speed"><option value="1">1x</option><option value="2">2x</option><option value="4">4x</option></select><select id="lang"></select><button id="music" title="Music" hidden>♪</button><button id="logdl">⬇ Save log (.txt)</button><span id="res"></span><button id="lite" hidden>Save lite copy</button></nav><button id="logbtn">☰ Log</button><div id="logp" hidden></div><script type="text/plain" id="data">${data}<\/script><script>(${player})(document.getElementById("data").textContent,${wrap}).finally(()=>document.getElementById("ld")?.remove())<\/script></body></html>`;

  async function download(full, progress = () => {}, n = 0) {
    const r = await load(n);
    if (!r) return tt("none");
    const { html, failed } = await build(r, full, progress);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    a.download = fname(r, full ? "full" : "lite");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    return failed
      ? `${tt("saved")} ${tt("not_embedded")} ${failed}`
      : tt("saved");
  }
  // light replay for bug reports: the running match, or one that just ended
  async function reportFile() {
    let r;
    if (rec) {
      tick();
      r = {
        ...rec,
        events: rec.events.slice(),
        meta: metaFor("unfinished"),
        result: "unfinished",
      };
      bundle(r);
    } else {
      await ready;
      r = await load(0);
      if (!r?.meta || Date.now() - r.meta.end > 15 * 60 * 1000) return null;
    }
    r.i18n = Object.fromEntries(
      Object.entries(r.i18n || {}).filter(([l]) => l === "en" || l === r.lang),
    );
    // drop large embedded images (texture packs) to keep the upload small
    r.assets = Object.fromEntries(
      Object.entries(r.assets).map(([k, v]) => [
        k,
        /^data:/.test(v) && v.length > 100000 ? "" : v,
      ]),
    );
    return (await build(r, false, () => {})).html;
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
  // Console: DEBUG_instrumentplayerhtml() downloads a standalone ABC player and instrument editor.
  window.DEBUG_instrumentplayerhtml = function () {
    const src = player.toString(),
      from = src.indexOf("function parseABC"),
      to = src.indexOf("const INSTRUMENTS");
    if (from < 0 || to < from)
      throw new Error("parseABC not found in player()");

    function app(D, parseABC) {
      const $ = (id) => document.getElementById(id);
      const I = D.instruments,
        o = D.ost;
      const NEED = [
        "piano",
        "guitar",
        "bass",
        "violin",
        "harp",
        "strings",
        "organ",
        "flute",
      ];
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
      const COLORS = [
        "#e8b44c",
        "#5ec4b6",
        "#d9707a",
        "#8fa8ff",
        "#a6d46f",
        "#c68be0",
      ];
      let song, ctx, bus, master, verb, voices, muted;
      let playing = false,
        pos = 0,
        t0 = 0,
        next = 0,
        loopAt = 0;
      const speed = () => +$("speed").value;
      const now = () => {
        if (!playing) return pos;
        const t = pos + (ctx.currentTime - t0) * speed();
        return $("loop").checked ? t % song.length : Math.min(t, song.length);
      };
      function setup() {
        if (ctx) return;
        ctx = new AudioContext();
        master = ctx.createGain();
        const limit = ctx.createDynamicsCompressor();
        limit.threshold.value = -20;
        limit.ratio.value = 4;
        const tame = ctx.createBiquadFilter();
        tame.frequency.value = 6500;
        tame.Q.value = 0.3;
        verb = ctx.createConvolver();
        const len = Math.floor(ctx.sampleRate * 1.4),
          ir = ctx.createBuffer(2, len, ctx.sampleRate);
        for (let c = 0; c < 2; c++) {
          const d = ir.getChannelData(c);
          for (let k = 0; k < len; k++)
            d[k] = (Math.random() * 2 - 1) * (1 - k / len) ** 3;
        }
        verb.buffer = ir;
        const wet = ctx.createGain();
        wet.gain.value = 0.22;
        master.connect(tame);
        tame.connect(limit);
        tame.connect(verb).connect(wet).connect(limit);
        limit.connect(ctx.destination);
        volume();
      }
      function volume() {
        if (master) master.gain.value = +$("vol").value;
      }
      function tone(x, when, dur) {
        const ins = I[voices[x.voice]];
        if (!ins || muted.has(x.voice)) return;
        const atk = Math.max(ins.a, 0.012),
          end = when + Math.max(dur, atk + 0.05),
          hold = Math.max(ins.hold, 0.001),
          freq = 440 * 2 ** ((x.midi - 69) / 12),
          peak = 0.1 * Math.min(1, (700 / freq) ** 0.6);
        const osc = ctx.createOscillator(),
          f = ctx.createBiquadFilter(),
          g = ctx.createGain();
        osc.setPeriodicWave(
          ctx.createPeriodicWave(
            new Float32Array(ins.h.length + 1),
            new Float32Array([0, ...ins.h]),
          ),
        );
        osc.frequency.value = freq;
        f.frequency.value = Math.min(ins.cut, Math.max(700, freq * 5));
        f.Q.value = 0.2;
        g.gain.setValueAtTime(0, when);
        g.gain.linearRampToValueAtTime(peak, when + atk);
        g.gain.exponentialRampToValueAtTime(peak * hold, end);
        g.gain.linearRampToValueAtTime(0, end + 0.18);
        if (ins.vib) {
          const lfo = ctx.createOscillator(),
            depth = ctx.createGain();
          lfo.frequency.value = ins.vib;
          depth.gain.value = freq * 0.005;
          lfo.connect(depth).connect(osc.frequency);
          lfo.start(when);
          lfo.stop(end + 0.23);
        }
        osc.connect(f).connect(g).connect(bus);
        osc.start(when);
        osc.stop(end + 0.23);
      }
      function pump() {
        if (!playing) return;
        const horizon = pos + (ctx.currentTime - t0 + 0.5) * speed();
        for (;;) {
          if (next >= song.notes.length) {
            if (!$("loop").checked) break;
            next = 0;
            loopAt += song.length;
          }
          const x = song.notes[next],
            at = loopAt + x.t;
          if (at > horizon) break;
          const when = t0 + (at - pos) / speed();
          tone(x, Math.max(when, ctx.currentTime), x.d / speed());
          next++;
        }
        if (!$("loop").checked && now() >= song.length) pause(0);
      }
      function halt() {
        bus?.disconnect();
        bus = null;
        playing = false;
        $("play").textContent = "Play";
      }
      function pause(at = now()) {
        halt();
        pos = at;
      }
      function play() {
        if (!song.notes.length) return;
        setup();
        ctx.resume();
        halt();
        bus = ctx.createGain();
        bus.connect(master);
        t0 = ctx.currentTime + 0.05;
        loopAt = 0;
        next = song.notes.findIndex((x) => x.t >= pos);
        if (next < 0) next = song.notes.length;
        playing = true;
        for (const x of song.notes)
          if (x.t < pos && x.t + x.d > pos)
            tone(x, t0, (x.t + x.d - pos) / speed());
        $("play").textContent = "Pause";
        pump();
      }
      function seek(t) {
        const was = playing;
        pause(Math.max(0, Math.min(song.length, t)));
        if (was) play();
      }
      const refresh = () => seek(now());
      function voiceRows() {
        $("voices").replaceChildren(
          ...voices.map((name, n) => {
            const row = document.createElement("label"),
              on = document.createElement("input"),
              sel = document.createElement("select");
            on.type = "checkbox";
            on.checked = !muted.has(n);
            on.onchange = () => {
              on.checked ? muted.delete(n) : muted.add(n);
              refresh();
            };
            sel.append(
              ...Object.keys(I).map((k) => new Option(k, k, false, k === name)),
            );
            sel.onchange = () => {
              voices[n] = sel.value;
              $("edit").value = sel.value;
              editor();
              refresh();
            };
            row.style.color = COLORS[n % COLORS.length];
            row.append(on, " voice " + (n + 1) + " ", sel);
            return row;
          }),
        );
      }
      function editor() {
        const ins = I[$("edit").value];
        for (const k of ["a", "hold", "cut", "vib"]) {
          $(k).value = ins[k] || 0;
          $(k + "v").textContent = ins[k] || 0;
        }
        $("h").value = ins.h.join(", ");
      }
      function list(pick) {
        $("edit").replaceChildren(
          ...Object.keys(I).map((k) => new Option(k, k, false, k === pick)),
        );
        editor();
        voiceRows();
      }
      function load() {
        halt();
        pos = 0;
        song = parseABC($("abc").value);
        muted = new Set();
        voices = song.programs.map((p, n) =>
          I[o.instruments?.[n]] ? o.instruments[n] : byProgram(p),
        );
        $("seek").max = song.length;
        $("info").textContent =
          song.notes.length + " notes, " + voices.length + " voices";
        voiceRows();
      }
      function save(name, text) {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }
      function draw() {
        const c = $("roll"),
          g = c.getContext("2d"),
          t = now(),
          W = (c.width = c.clientWidth),
          H = (c.height = c.clientHeight);
        const pitches = song.notes.map((x) => x.midi),
          lo = pitches.reduce((a, b) => Math.min(a, b), 127) - 2,
          hi = pitches.reduce((a, b) => Math.max(a, b), 0) + 2,
          px = W / 10,
          h = H / (hi - lo + 1);
        for (const x of song.notes) {
          const left = W / 4 + (x.t - t) * px;
          if (left > W || left + x.d * px < 0 || muted.has(x.voice)) continue;
          g.fillStyle =
            x.t <= t && t < x.t + x.d
              ? "#fff"
              : COLORS[x.voice % COLORS.length];
          g.fillRect(
            left,
            (hi - x.midi) * h,
            Math.max(2, x.d * px - 1),
            Math.max(2, h - 1),
          );
        }
        g.fillStyle = "#f4e7c3";
        g.fillRect(W / 4, 0, 1, H);
        if (document.activeElement !== $("seek")) $("seek").value = t;
        $("time").textContent =
          t.toFixed(1) + " / " + song.length.toFixed(1) + " s";
        requestAnimationFrame(draw);
      }
      $("play").onclick = () => (playing ? pause() : play());
      $("stop").onclick = () => pause(0);
      $("back").onclick = () => seek(now() - 5);
      $("fwd").onclick = () => seek(now() + 5);
      $("seek").oninput = () => seek(+$("seek").value);
      $("roll").onclick = (e) =>
        seek(
          now() +
            (e.offsetX - $("roll").clientWidth / 4) /
              ($("roll").clientWidth / 10),
        );
      let rate = 1;
      $("speed").onchange = () => {
        const v = $("speed").value;
        $("speed").value = rate;
        const at = now(),
          was = playing;
        pause(at);
        $("speed").value = rate = v;
        if (was) play();
      };
      $("loop").onchange = refresh;
      $("vol").value = o.volume ?? 0.3;
      $("vol").oninput = volume;
      $("edit").onchange = editor;
      for (const k of ["a", "hold", "cut", "vib"])
        $(k).oninput = () => {
          I[$("edit").value][k] = +$(k).value;
          $(k + "v").textContent = $(k).value;
        };
      for (const k of ["a", "hold", "cut", "vib", "h"])
        $(k).addEventListener("change", () => refresh());
      $("h").onchange = () => {
        const h = $("h").value.split(",").map(Number);
        if (h.every(Number.isFinite)) I[$("edit").value].h = h;
        editor();
      };
      $("add").onclick = () => {
        const name = $("name").value.trim();
        if (!/^[a-z_]\w*$/i.test(name) || I[name])
          return ($("info").textContent = "Use a new name: letters, digits, _");
        I[name] = structuredClone(I[$("edit").value]);
        list(name);
      };
      $("del").onclick = () => {
        const name = $("edit").value;
        if (NEED.includes(name))
          return ($("info").textContent =
            name + " is built in and can’t be removed");
        delete I[name];
        voices = voices.map((v) => (v === name ? "piano" : v));
        list("piano");
        refresh();
      };
      $("open").onchange = async () => {
        const file = $("open").files[0];
        if (!file) return;
        const bytes = new Uint8Array(await file.arrayBuffer());
        $("abc").value =
          String.fromCharCode(...bytes.slice(0, 4)) === "MThd"
            ? btoa(Array.from(bytes, (c) => String.fromCharCode(c)).join(""))
            : new TextDecoder().decode(bytes);
        o.instruments = [];
        load();
      };
      $("apply").onclick = () => {
        o.instruments = voices;
        load();
      };
      $("saveabc").onclick = () => save("song.abc", $("abc").value);
      $("savejs").onclick = () =>
        save(
          "replay_config.js",
          "let replay_instruments = " +
            JSON.stringify(I, null, 2) +
            ";\n\nlet replay_ost = " +
            JSON.stringify(
              {
                ...o,
                abc: $("abc").value,
                volume: +$("vol").value,
                instruments: voices,
              },
              null,
              2,
            ) +
            ";\n",
        );
      $("abc").value = o.abc || "";
      load();
      list(voices[0] || "piano");
      setInterval(pump, 100);
      draw();
    }

    const slider = (id, label, min, max, step) =>
      `<label>${label} <input id="${id}" type="range" min="${min}" max="${max}" step="${step}"> <span id="${id}v"></span></label>`;
    const data = JSON.stringify({
      ost: replay_ost,
      instruments: replay_instruments,
    }).replace(/</g, "\\u003c");
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Instrument player</title>
<style>body{margin:0 auto;max-width:900px;padding:12px;background:#17130e;color:#f4e7c3;font:14px Georgia,serif}canvas{width:100%;height:260px;background:#0d0b08}div{display:flex;flex-wrap:wrap;gap:10px;margin:10px 0;align-items:center}#seek,#h,textarea{width:100%}textarea{height:200px;font-family:monospace}button,select,input,textarea{background:#2a231a;color:inherit;border:1px solid #6b5a3a}</style></head><body>
<canvas id="roll"></canvas><input id="seek" type="range" min="0" step="0.01">
<div><button id="back">-5 s</button><button id="play">Play</button><button id="stop">Stop</button><button id="fwd">+5 s</button><span id="time"></span>
<label>Speed <select id="speed"><option>0.5</option><option>0.75</option><option selected>1</option><option>1.25</option><option>1.5</option><option>2</option></select></label>
<label><input id="loop" type="checkbox" checked> Loop</label><label>Volume <input id="vol" type="range" min="0" max="1" step="0.01"></label></div>
<div id="voices"></div>
<div><label>Edit <select id="edit"></select></label><input id="name" placeholder="new name"><button id="add">Copy as new</button><button id="del">Delete</button></div>
<div>${slider("a", "Attack", 0, 1, 0.001)}${slider("hold", "Hold", 0.01, 1, 0.01)}${slider("cut", "Cutoff", 200, 8000, 50)}${slider("vib", "Vibrato", 0, 10, 0.1)}</div>
<label>Harmonics <input id="h"></label>
<div><label>Open ABC or MIDI <input id="open" type="file" accept=".abc,.txt,.mid,.midi"></label><button id="apply">Apply text (ABC or base64 MIDI)</button><button id="saveabc">Save text</button><button id="savejs">Save config for defines.js</button><span id="info"></span></div>
<textarea id="abc" spellcheck="false"></textarea>
<script>(${app})(${data}, ${src.slice(from, to).trim()});<\/script></body></html>`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    a.download = "instrument_player.html";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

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
          text = `${(m.players || []).map(pnGame).join(" vs ")}\n${m.score} | ${tt(m.reason)} | ${time}\n${new Date(m.end).toLocaleString()} | ${tt(m.server.type)}${(m.infinite ?? m.mode === "infinite") ? " | Infinite Gwent" : ""}`;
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
  hook("endRound", () => rec?.roundTimes?.push(Date.now() - rec.start));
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

  function santa(got, sent) {
    if (!rec) return;
    tick();
    log("santa", { got: cards(got), sent: cards(sent) });
  }

  function fireworks(card, bursts) {
    // no card = fireworks requested by the server, not part of the match
    if (!rec || !card) return;
    tick();
    const clips = window.FireworksFx.clips(bursts.length).map(asset);
    const lib = asset("javascript/fireworks.js");
    log("fireworks", { id: card ? idOf(card) : 0, bursts, clips, lib });
  }

  window.GwentReplay = {
    start,
    end,
    log,
    santa,
    fireworks,
    open: dialog,
    reportFile,
  };
})();
