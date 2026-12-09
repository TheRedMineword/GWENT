(function () {
  "use strict";

  const D = (window.__dcDuel = {
    active: false,
    claimed: false,
    started: false,
    ticket: null,
    role: null,
    me: null,
    op: null,
    id: null, // id of the duel this identity belongs to
    bonded: false, // identity kept after a finished game while both players stay connected
  });

  const ICON_RE =
    /^https:\/\/(cdn\.discordapp\.com|media\.discordapp\.net)\/[\w\-./%@+?=&]+$/;
  window.dcDuelIconOk = (u) =>
    typeof u === "string" && u.length <= 300 && ICON_RE.test(u);
  window.dcDuelAllowsIcon = (u) =>
    D.active &&
    window.dcDuelIconOk(u) &&
    (u === D.me?.icon || u === D.op?.icon);

  function b64urlDecode(s) {
    s = String(s).replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    const bin = atob(s);
    return new TextDecoder().decode(
      Uint8Array.from(bin, (c) => c.charCodeAt(0)),
    );
  }
  function readHash() {
    const raw =
      (typeof __dcRaw !== "undefined" && __dcRaw) ||
      new URLSearchParams(location.hash.slice(1)).get("dc");
    if (!raw) return null;
    try {
      const o = JSON.parse(b64urlDecode(raw));
      if (
        o &&
        o.v === 1 &&
        typeof o.t === "string" &&
        (o.r === "host" || o.r === "guest")
      )
        return o;
    } catch (e) {
      console.warn("[duel] bad #dc hash", e);
    }
    return null;
  }
  function stripHash() {
    try {
      const p = new URLSearchParams(location.hash.slice(1));
      p.delete("dc");
      const h = p.toString();
      history.replaceState(
        null,
        "",
        location.pathname + location.search + (h ? "#" + h : ""),
      );
    } catch (e) {}
  }

  const boot = readHash();
  if (boot) {
    stripHash();
    D.ticket = boot.t;
    D.role = boot.r;
  }

  const tr = (key, fallback) => {
    try {
      const v = getTranslation(key);
      if (v && typeof v === "string" && v !== key) return v;
    } catch (e) {}
    return fallback;
  };
  const say = (t) => {
    try {
      showTooltip(t);
    } catch (e) {
      console.log("[duel]", t);
    }
  };

  const okIcon = (u) => (window.dcDuelIconOk(u) ? u : null);
  const S = {
    phase: "wait", // wait | matched | ended
    host: { name: "", icon: null, claimed: false, inLobby: false },
    guest: { name: "", icon: null, claimed: false, inLobby: false },
    lobbyCode: null,
    endsAt: (function () {
      const e = Number(boot && boot.e) || 0,
        ms = Number(boot && boot.ms) || 0;
      if (!e) return 0;
      const now = Date.now();
      return ms && (e <= now || e - now > ms) ? now + ms : e;
    })(),
    totalMs: Number(boot && boot.ms) || 0,
    lastLogN: 0,
    endText: "",
  };
  (function seedPreview() {
    if (!boot) return;
    const me = {
      name: String(boot.n || "").slice(0, 32),
      icon: okIcon(boot.i),
    };
    const op = {
      name: String(boot.o || "").slice(0, 32),
      icon: okIcon(boot.oi),
    };
    Object.assign(boot.r === "host" ? S.host : S.guest, me);
    Object.assign(boot.r === "host" ? S.guest : S.host, op);
    if (S.endsAt && !S.totalMs)
      S.totalMs = Math.max(1000, S.endsAt - Date.now());
  })();

  let overlay = null,
    els = {},
    tick = null,
    closeTimer = null;
  const logLines = [];

  function injectCss() {
    if (document.getElementById("dcd-css")) return;
    const st = document.createElement("style");
    st.id = "dcd-css";
    st.textContent = `
#dcd-overlay{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;
  background:rgba(10,8,5,.82);backdrop-filter:blur(3px);animation:dcd-fade .35s ease}
#dcd-overlay.dcd-out{animation:dcd-fadeout .45s ease forwards}
.dcd-box{width:560px;max-width:94vw;background:linear-gradient(#efe7d3,#ddd0b3);border:2px solid #6f5830;
  border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,.55);color:#2d2418;font-family:Georgia,serif;overflow:hidden;
  animation:dcd-rise .4s ease}
.dcd-head{padding:10px 16px;background:#6f5830;color:#f4e7c3;font-size:18px;font-weight:bold;text-align:center;border-bottom:1px solid #4f3d22}
.dcd-vs{display:flex;align-items:flex-start;justify-content:space-around;padding:22px 12px 6px}
.dcd-card{width:150px;text-align:center}
.dcd-pfp{position:relative;width:96px;height:96px;margin:0 auto;border-radius:50%;border:4px solid #6f5830;
  background:#cbbd9a center/cover no-repeat;display:flex;align-items:center;justify-content:center;
  font-size:40px;color:#6f5830;transition:filter .4s,opacity .4s,border-color .4s,box-shadow .4s}
.dcd-card.wait .dcd-pfp{filter:grayscale(.9);opacity:.65}
.dcd-card.wait .dcd-pfp::after{content:"";position:absolute;inset:-9px;border-radius:50%;border:3px solid #7a5b2e;
  animation:dcd-ring 1.7s ease-out infinite}
.dcd-card.ok .dcd-pfp{border-color:#3f8f3f;box-shadow:0 0 16px #3f8f3f99;animation:dcd-pop .5s ease}
.dcd-name{margin-top:10px;font-weight:bold;font-size:17px;word-break:break-word;min-height:22px}
.dcd-role{font-size:12px;opacity:.75}
.dcd-chip{display:inline-block;margin-top:6px;padding:2px 11px;border-radius:11px;font-size:12px;background:#8d8574;color:#fff;transition:background .3s}
.dcd-card.ok .dcd-chip{background:#3f8f3f}
.dcd-vsmark{margin-top:30px;font-size:28px;font-weight:bold;color:#6f5830;animation:dcd-bob 1.8s ease-in-out infinite}
.dcd-info{text-align:center;padding:8px 18px 0;font-size:16px;min-height:24px}
.dcd-sub{text-align:center;font-size:13px;opacity:.8;min-height:18px}
.dcd-dots i{font-style:normal;animation:dcd-dot 1.2s infinite}
.dcd-dots i:nth-child(2){animation-delay:.2s}.dcd-dots i:nth-child(3){animation-delay:.4s}
.dcd-timer{margin-top:10px;text-align:center;font-size:36px;font-weight:bold;font-variant-numeric:tabular-nums}
.dcd-timer.low{color:#b02a1e;animation:dcd-blink 1s ease-in-out infinite}
.dcd-bar{height:8px;margin:4px 24px 0;background:#b9aa86;border-radius:4px;overflow:hidden}
.dcd-bar>div{height:100%;width:100%;background:#7a5b2e;transition:width .3s linear,background .3s}
.dcd-bar.low>div{background:#b02a1e}
.dcd-hint{text-align:center;font-size:12px;opacity:.75;padding:4px 18px}
.dcd-log{margin:8px 22px 18px;padding:8px 10px;background:rgba(0,0,0,.08);border:1px solid #b9aa86;border-radius:4px;
  font:12px/1.55 Consolas,monospace;height:96px;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-end}
.dcd-log div{animation:dcd-fade .4s ease;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dcd-log b{opacity:.55;font-weight:normal;margin-right:6px}
.dcd-btn{display:block;margin:0 auto 18px;min-width:120px;padding:8px 18px;background:#7a5b2e;color:#f6edd8;border:1px solid #4f3d22;
  border-radius:4px;font:bold 16px Georgia,serif;cursor:pointer}
.dcd-btn:hover{background:#9b7539}
.dcd-box.matched .dcd-info{color:#2f7a2f;font-weight:bold}
.dcd-box.ended .dcd-info{color:#b02a1e;font-weight:bold}
@keyframes dcd-fade{from{opacity:0}to{opacity:1}}
@keyframes dcd-fadeout{to{opacity:0}}
@keyframes dcd-rise{from{transform:translateY(18px) scale(.97);opacity:0}to{transform:none;opacity:1}}
@keyframes dcd-ring{0%{transform:scale(.88);opacity:.9}100%{transform:scale(1.25);opacity:0}}
@keyframes dcd-pop{0%{transform:scale(.85)}60%{transform:scale(1.1)}100%{transform:scale(1)}}
@keyframes dcd-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
@keyframes dcd-dot{0%,80%,100%{opacity:.2}40%{opacity:1}}
@keyframes dcd-blink{0%,100%{opacity:1}50%{opacity:.45}}
`;
    document.head.appendChild(st);
  }

  const mk = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  function buildCard(side) {
    const card = mk("div", "dcd-card wait");
    const pfp = mk("div", "dcd-pfp");
    const name = mk("div", "dcd-name");
    const role = mk("div", "dcd-role");
    const chip = mk("div", "dcd-chip");
    card.append(pfp, name, role, chip);
    els[side] = { card, pfp, name, role, chip };
    return card;
  }

  function openPopup() {
    if (overlay) return;
    injectCss();
    clearTimeout(closeTimer);
    overlay = mk("div");
    overlay.id = "dcd-overlay";
    const box = mk("div", "dcd-box allow-click");
    els.box = box;
    box.append(mk("div", "dcd-head", tr("ui.duel.title", "Discord Duel")));

    const vs = mk("div", "dcd-vs");
    vs.append(
      buildCard("host"),
      mk("div", "dcd-vsmark", "VS"),
      buildCard("guest"),
    );
    box.append(vs);

    els.info = mk("div", "dcd-info");
    els.sub = mk("div", "dcd-sub");
    els.timer = mk("div", "dcd-timer");
    els.barWrap = mk("div", "dcd-bar");
    els.bar = mk("div");
    els.barWrap.append(els.bar);
    els.hint = mk(
      "div",
      "dcd-hint",
      tr(
        "ui.duel.hint",
        "If not everyone is in the lobby when the timer ends, nobody wins (stalemate).",
      ),
    );
    els.log = mk("div", "dcd-log");
    box.append(els.info, els.sub, els.timer, els.barWrap, els.hint, els.log);
    overlay.append(box);
    document.body.append(overlay);

    for (const l of logLines) els.log.append(l);
    tick = setInterval(renderTimer, 250);
    render();
  }

  function closePopup(fade = true) {
    if (!overlay) return;
    clearInterval(tick);
    const o = overlay;
    overlay = null;
    els = {};
    if (fade) {
      o.classList.add("dcd-out");
      setTimeout(() => o.remove(), 480);
    } else o.remove();
  }

  const dots = () => {
    const s = mk("span", "dcd-dots");
    s.innerHTML = "<i>.</i><i>.</i><i>.</i>";
    return s;
  };
  const setInfo = (el, text, withDots) => {
    el.textContent = text;
    if (withDots) el.append(" ", dots());
  };

  function renderSide(side) {
    const e = els[side],
      st = S[side];
    if (!e) return;
    const isMe = D.role === side;
    e.name.textContent = st.name || "?";
    e.role.textContent =
      (side === "host"
        ? tr("ui.duel.host", "Host")
        : tr("ui.duel.guest", "Guest")) +
      (isMe ? " · " + tr("ui.duel.you", "you") : "");
    const url = st.icon && window.dcDuelIconOk(st.icon) ? st.icon : null;
    e.pfp.style.backgroundImage = url
      ? `url("${url.replace(/["'()\\\s]/g, (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"))}")`
      : "";
    e.pfp.textContent = url
      ? ""
      : (st.name || "?").trim().charAt(0).toUpperCase();
    e.card.classList.toggle("ok", st.claimed);
    e.card.classList.toggle("wait", !st.claimed);
    e.chip.textContent = st.inLobby
      ? tr("ui.duel.in_lobby", "In lobby")
      : st.claimed
        ? tr("ui.duel.connected", "Connected")
        : tr("ui.duel.waiting", "Waiting…");
  }

  function render() {
    if (!overlay) return;
    renderSide("host");
    renderSide("guest");
    els.box.classList.toggle("matched", S.phase === "matched");
    els.box.classList.toggle("ended", S.phase === "ended");

    const me = D.role === "host" ? S.host : S.guest;
    const op = D.role === "host" ? S.guest : S.host;
    const opName = op.name || tr("ui.duel.opponent", "opponent");
    let info,
      sub = "",
      dotsOn = false;

    if (S.phase === "ended") info = S.endText;
    else if (S.phase === "matched")
      info = tr(
        "ui.duel.matched",
        "Both players are here! Pick your deck and get ready.",
      );
    else if (!D.claimed) {
      info = tr("ui.duel.connecting", "Connecting to the server");
      dotsOn = true;
    } else if (D.role === "host") {
      dotsOn = true;
      if (!S.host.inLobby)
        info = tr("ui.duel.creating_lobby", "Creating the lobby");
      else if (!S.guest.claimed)
        info = tr("ui.duel.wait_op", "Waiting for %s to arrive").replace(
          "%s",
          opName,
        );
      else info = tr("ui.duel.op_joining", "Opponent is joining the lobby");
    } else {
      dotsOn = true;
      if (!S.host.claimed)
        info = tr("ui.duel.wait_host", "Waiting for host %s to arrive").replace(
          "%s",
          opName,
        );
      else if (!S.host.inLobby)
        info = tr(
          "ui.duel.wait_lobby",
          "Waiting for the host to create the lobby",
        );
      else info = tr("ui.duel.joining", "Joining the lobby");
    }
    setInfo(els.info, info, dotsOn);
    if (S.lobbyCode && S.phase === "wait")
      sub = tr("ui.duel.lobby_code", "Lobby code: %s").replace(
        "%s",
        S.lobbyCode,
      );
    els.sub.textContent = sub;
    els.timer.style.display =
      els.barWrap.style.display =
      els.hint.style.display =
        S.phase === "wait" ? "" : "none";
    renderTimer();

    // ended -> OK button
    if (S.phase === "ended" && !els.btn) {
      els.btn = mk("button", "dcd-btn", tr("ui.duel.ok", "OK"));
      els.btn.onclick = () => closePopup();
      els.box.append(els.btn);
    }
  }

  function fmt(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(s / 3600);
    if (h > 0)
      return (
        h +
        ":" +
        String(Math.floor((s % 3600) / 60)).padStart(2, "0") +
        ":" +
        String(s % 60).padStart(2, "0")
      );
    return (
      String(Math.floor(s / 60)).padStart(2, "0") +
      ":" +
      String(s % 60).padStart(2, "0")
    );
  }
  function renderTimer() {
    if (!overlay || S.phase !== "wait" || !els.timer) return;
    const left = Math.max(0, S.endsAt - Date.now());
    els.timer.textContent = fmt(left);
    const low = left <= 10000;
    els.timer.classList.toggle("low", low);
    els.barWrap.classList.toggle("low", low);
    els.bar.style.width =
      (S.totalMs ? Math.min(100, (left / S.totalMs) * 100) : 0) + "%";
  }

  const LOG_TEXT = {
    host_connected: () =>
      D.role === "host" ? "You connected" : "Host connected",
    guest_connected: () =>
      D.role === "guest" ? "You connected" : "Opponent connected",
    lobby_created: () => "Lobby created",
    guest_joined: () =>
      D.role === "guest" ? "You joined the lobby" : "Opponent joined the lobby",
    matched: () => "Both players are in the lobby",
  };
  function addLog(text) {
    const t = new Date();
    const hh = [t.getHours(), t.getMinutes(), t.getSeconds()]
      .map((n) => String(n).padStart(2, "0"))
      .join(":");
    const row = mk("div");
    row.append(mk("b", null, hh), document.createTextNode(text));
    logLines.push(row);
    while (logLines.length > 6) logLines.shift().remove();
    if (els.log) {
      els.log.append(row);
      while (els.log.children.length > 6) els.log.firstChild.remove();
    }
  }

  function lockLobby(on) {
    try {
      player_ssettings_allow(false, !on, false);
    } catch (e) {}
  }
  function applyIdentity() {
    if (!D.active && !D.bonded) return;
    if (!D.me || !D.op) return;
    try {
      players.me = D.me.name;
      players.op = D.op.name;
      if (D.me.icon)
        set_pfp("me", "discord_icon!" + D.me.icon, { silent: true });
      if (D.op.icon)
        set_pfp("op", "discord_icon!" + D.op.icon, { silent: true });
      lockLobby(true);
    } catch (e) {
      console.warn("[duel] applyIdentity", e);
    }
  }

  let claimTries = 0,
    claimSentAt = 0,
    createdForTicket = null;
  function sendClaim() {
    if (
      !D.ticket ||
      !D.started ||
      D.claimed ||
      S.phase === "ended" ||
      claimTries >= 20
    )
      return;
    if (socket.readyState !== 1) return;
    if (Date.now() - claimSentAt < 4000) return;
    claimSentAt = Date.now();
    claimTries++;
    if (claimTries === 1)
      addLog(tr("ui.duel.log_claim", "Sending invite to the server"));
    comp_and_send(
      socket,
      JSON.stringify({ type: "duelClaim", ticket: D.ticket }),
    );
  }
  setInterval(() => {
    if (D.ticket && D.started && !D.claimed) sendClaim();
  }, 3000);

  let playPressed = false;
  function startDuelUi() {
    if (D.started || !D.ticket) return;
    D.started = true;
    claimTries = 0;
    addLog(tr("ui.duel.log_start", "Duel invite opened"));
    openPopup();
    setTimeout(sendClaim, 1200);
  }
  function onPlay() {
    playPressed = true;
    startDuelUi();
  }

  function onSummon(d) {
    if (D.claimed || D.active || typeof d.ticket !== "string") return;
    try {
      if (isconnectedtosession) return;
    } catch (e) {}
    D.ticket = d.ticket;
    D.role = d.role === "host" ? "host" : "guest";
    setMsLeft(d.msLeft, d.totalMs);
    if (playPressed) {
      D.started = true;
      claimTries = 0;
      addLog(tr("ui.duel.log_summon", "Discord invited you to a duel"));
      openPopup();
      sendClaim();
    }
  }

  function hookInicio() {
    if (typeof window.inicio !== "function") return false;
    if (window.inicio.__dcd) return true;
    const orig = window.inicio;
    const wrapped = function (...args) {
      const r = orig.apply(this, args); // run the real start first
      try {
        onPlay();
      } catch (e) {
        console.warn("[duel] onPlay", e);
      }
      return r;
    };
    wrapped.__dcd = true;
    window.inicio = wrapped;
    return true;
  }
  if (!hookInicio()) {
    let tries = 0;
    const t = setInterval(() => {
      if (hookInicio() || ++tries > 100) clearInterval(t);
    }, 100);
    window.addEventListener("load", hookInicio);
  }
  document.addEventListener(
    "click",
    (e) => {
      if (e.target && e.target.closest && e.target.closest("#button_start"))
        onPlay();
    },
    true,
  );
  if (typeof iniciou !== "undefined" && iniciou) onPlay();

  function setMsLeft(ms, total) {
    S.endsAt = Date.now() + Math.max(0, Number(ms) || 0);
    if (total) S.totalMs = Number(total) || S.totalMs;
  }

  function onInfo(d) {
    const okSide = (s) =>
      s &&
      typeof s.name === "string" &&
      (s.icon == null || window.dcDuelIconOk(s.icon));
    if (!okSide(d.me) || !okSide(d.op)) return;
    D.claimed = true;
    D.id = typeof d.id === "string" ? d.id : null;
    D.bonded = false;
    S.phase = "wait"; // a new duel starts a fresh popup state
    D.role = d.role === "host" ? "host" : "guest";
    D.me = { name: d.me.name, icon: d.me.icon || null };
    D.op = { name: d.op.name, icon: d.op.icon || null };
    D.active = true;
    Object.assign(D.role === "host" ? S.host : S.guest, D.me);
    Object.assign(D.role === "host" ? S.guest : S.host, D.op);
    setMsLeft(d.msLeft);
    if (!S.totalMs || S.totalMs < d.msLeft)
      S.totalMs = Number(d.msLeft) || S.totalMs;
    applyIdentity();
    try {
      document.getElementById("create-game")?.classList.add("hidden");
      document.getElementById("join-game")?.classList.add("hidden");
    } catch (e) {}
    render();
    if (D.role === "host" && createdForTicket !== D.ticket) {
      createdForTicket = D.ticket;
      createGame({ duelTicket: D.ticket });
    }
  }

  function onStatus(d) {
    if (S.phase === "ended") return;
    if (d.host)
      Object.assign(S.host, {
        claimed: !!d.host.claimed,
        inLobby: !!d.host.inLobby,
      });
    if (d.guest)
      Object.assign(S.guest, {
        claimed: !!d.guest.claimed,
        inLobby: !!d.guest.inLobby,
      });
    S.lobbyCode =
      typeof d.lobbyCode === "string" ? d.lobbyCode.slice(0, 12) : null;
    setMsLeft(d.msLeft, d.totalMs);
    for (const l of Array.isArray(d.log) ? d.log : []) {
      if (l && l.n > S.lastLogN) {
        S.lastLogN = l.n;
        const f = LOG_TEXT[l.ev];
        if (f) addLog(tr("ui.duel.log." + l.ev, f()));
      }
    }
    render();
  }

  function onMatched() {
    S.phase = "matched";
    S.host.claimed = S.guest.claimed = S.host.inLobby = S.guest.inLobby = true;
    render();
    applyIdentity();
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => closePopup(), 2200);
  }

  function clearBond() {
    const had = D.active || D.bonded;
    D.active = false;
    D.bonded = false;
    D.id = null;
    if (!had) return;
    lockLobby(false);
    try {
      set_pfp("op", null, { silent: true });
    } catch (e) {}
    try {
      // give "me" back the picture saved in localStorage (discord icons are never stored)
      set_pfp("me", localStorage.getItem(PFP_STORAGE_KEY), { silent: true });
    } catch (e) {}
  }

  function onEnd(d) {
    if (d && d.reason === "cannot_create" && D.active && S.host.inLobby) return;
    if (d && typeof d.id === "string" && D.id && d.id !== D.id) {
      console.log(
        "[duel] ignoring duelEnd of an older duel",
        d.id,
        "current",
        D.id,
      );
      return;
    }
    if (d && d.keep && !d.reset) {
      D.bonded = true;
      D.ticket = null;
      D.started = false;
      D.claimed = false;
      claimTries = 0;
      applyIdentity();
      closePopup();
      return;
    }
    const wasActive = D.active;
    D.active = false;
    D.bonded = false;
    D.ticket = null;
    D.started = false;
    D.claimed = false;
    claimTries = 0;
    claimSentAt = 0;
    lockLobby(false);
    try {
      set_pfp("op", null, { silent: true });
    } catch (e) {}
    try {
      set_pfp("me", localStorage.getItem(PFP_STORAGE_KEY), { silent: true });
    } catch (e) {}
    if (d.reset) {
      try {
        isconnectedtosession = false;
        reset_menu();
      } catch (e) {}
      try {
        document.getElementById("create-game")?.classList.remove("hidden");
        document.getElementById("join-game")?.classList.remove("hidden");
      } catch (e) {}
      S.phase = "ended";
      S.endText =
        d.status === "expired" || d.reason === "too_late"
          ? tr("ui.duel.expired", "Time is up - stalemate, nobody wins.")
          : tr("ui.duel.invalid", "This duel link is no longer valid.");
      addLog(S.endText);
      if (!overlay) openPopup();
      else render();
    } else {
      closePopup();
    }
  }

  socket.addEventListener("message", async (event) => {
    let d;
    try {
      d = await recv_and_decomp(event);
    } catch (e) {
      return;
    }
    if (!d || typeof d !== "object") return;
    switch (d.type) {
      case "welcome":
        if (D.active && D.claimed && S.phase !== "ended") {
          D.claimed = false;
          claimTries = 0;
          claimSentAt = 0;
        }
        setTimeout(sendClaim, 300);
        break;
      case "duelSummon":
        onSummon(d);
        break;
      case "duelInfo":
        onInfo(d);
        break;
      case "duelStatus":
        onStatus(d);
        break;
      case "duelMatched":
        onMatched();
        break;
      case "duelEnd":
        onEnd(d);
        break;
      case "sessionCreated":
      case "sessionJoined":
      case "sessionReady":
        setTimeout(applyIdentity, 1500);
        break;
      case "sessionUnready": // opponent left / lobby closed
      case "leaveSession": // opponent left
        if (D.bonded || (D.active && S.phase !== "wait")) clearBond();
        break;
    }
  });

  window.dcDuelClearBond = clearBond;

  socket.addEventListener("close", () => {
    claimSentAt = 0;
    if (S.phase !== "ended" && overlay)
      addLog("Connection lost, reconnecting...");
  });
  document.addEventListener("visibilitychange", () => {
    if (
      document.visibilityState === "visible" &&
      D.ticket &&
      D.started &&
      !D.claimed
    ) {
      claimSentAt = 0;
      sendClaim();
    }
  });

  // ---- debug helper:  __dcDuel.debug()  in the console ----
  D.debug = function () {
    const snap = {
      active: D.active,
      bonded: D.bonded,
      claimed: D.claimed,
      id: D.id,
      role: D.role,
      me: D.me,
      op: D.op,
      phase: S.phase,
      pfp: (typeof user_settings !== "undefined" && user_settings.pfp) || null,
      storedPfp: (function () {
        try {
          return localStorage.getItem(PFP_STORAGE_KEY);
        } catch (e) {
          return "n/a";
        }
      })(),
      hasTicket: !!D.ticket,
    };
    console.log("[duel debug]", snap);
    return snap;
  };
})();
