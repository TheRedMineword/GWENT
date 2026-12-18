"use strict";
let globalerrsocketsshowingmessgae = false;
(function (global) {
  const PING = "1";
  const PONG = "2";
  const TE = new TextEncoder();
  const TD = new TextDecoder();

  async function deflate(str) {
    const cs = new CompressionStream("deflate-raw");
    const w = cs.writable.getWriter();
    w.write(TE.encode(str));
    w.close();
    return new Uint8Array(await new Response(cs.readable).arrayBuffer());
  }

  async function inflate(buf) {
    const ds = new DecompressionStream("deflate-raw");
    const w = ds.writable.getWriter();
    w.write(buf);
    w.close();
    return TD.decode(await new Response(ds.readable).arrayBuffer());
  }

  const AUTH_TEXT = {
    // Connect it one day to translation strings?
    en: "Could not verify your connection. Reload the page. If it repeats, turn off VPN or Private Relay.",
  };
  function authText(data) {
    const lang = String(
      (global.navigator && global.navigator.language) || "en",
    );
    const fallback = AUTH_TEXT.en;
    try {
      var l = "less";
      if (data !== null) {
        l = "";
      }
      const key = `interface_specialevents.authfail.reason${l}`;
      const t = getTranslation(key).replace("%s", data);
      if (typeof t === "string" && t && t !== key) return t;
    } catch (e) {}
    return fallback;
  }

  const IDLE_LOCK_KEY = "gwent_idle_lock";
  const IDLE_ACTIVITY_EVENTS = [
    "mousemove",
    "mousedown",
    "pointerdown",
    "keydown",
    "touchstart",
    "wheel",
  ];
  function readIdleLock() {
    try {
      return global.localStorage.getItem(IDLE_LOCK_KEY) === "1";
    } catch (e) {
      return false;
    }
  }
  function writeIdleLock(on) {
    try {
      if (on) global.localStorage.setItem(IDLE_LOCK_KEY, "1");
      else global.localStorage.removeItem(IDLE_LOCK_KEY);
    } catch (e) {}
  }
  function tr(key, fallback) {
    try {
      const t = getTranslation(key);
      if (typeof t === "string" && t && t !== key) return t;
    } catch (e) {}
    return fallback;
  }

  class ResilientSocket {
    constructor(url, opts = {}) {
      this.url = url;
      this.opts = Object.assign(
        {
          maxOutbox: 1000,
          retryBaseMs: 400,
          retryMaxMs: 3000,
          debug: false,
          idleMs: 10 * 60 * 1000,
          idleEnabled: true,
          isBusy: null,
        },
        opts,
      );

      // public handlers (same names as WebSocket)
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
      this.onstatus = null; // ("connecting"|"open"|"lost"|"resumed"|"failed", info)

      this._connected = false; // true after first successful handshake (gwent.js reads this)
      this.playerId = null;
      this.token = null;
      this.pingMs = 10000;
      this.graceMs = 15000;
      this.rtt = null;

      this.outSeq = 0; // last seq we assigned
      this.outbox = []; // {seq, bytes:Promise, sentOn}
      this.inSeq = 0; // last server seq we processed

      this.ws = null;
      this.ready = false; // handshake finished on current ws
      this.isResume = false;
      this.closedByUser = false;
      this.failed = false;
      this.lostAt = 0;
      this.attempt = 0;
      this.lastSeen = Date.now();
      this.lastPing = 0;
      this.pingSentAt = 0;
      this._rx = Promise.resolve(); // keeps inbound data frames in order
      this._tx = Promise.resolve(); // keeps outbound writes in order
      this._ackTimer = null;
      this._retryTimer = null;
      this._authRetries = 0;
      this._reauthing = false;
      this._tokenTried = false;
      this._openFired = false;

      this.idle = false;
      this._idleClosing = false;
      this._waking = false;
      this._idleQueue = [];
      this._lastActivity = Date.now();
      this.isBusy = this.opts.isBusy;
      this._onActivity = () => {
        this._lastActivity = Date.now();
      };
      IDLE_ACTIVITY_EVENTS.forEach((n) =>
        global.addEventListener(n, this._onActivity, { passive: true }),
      );

      this._watch = setInterval(() => this._tick(), 1000);
      this._onPageHide = (e) => {
        if (!e.persisted) this.close();
      };
      global.addEventListener("pagehide", this._onPageHide);

      if (readIdleLock()) {
        this.idle = true;
        setTimeout(() => this._announceIdle(true), 0);
      } else {
        this._open();
      }
    }

    get readyState() {
      if (this.closedByUser || this.failed) return 3;
      return this.ready && this.ws && this.ws.readyState === 1 ? 1 : 0;
    }

    /* ------------------------------------------------------------ public */

    /** Reliable send. Accepts JSON string or object. Never throws when offline - it queues. */
    sendJson(payload) {
      let obj;
      try {
        obj = typeof payload === "string" ? JSON.parse(payload) : payload;
      } catch (e) {
        console.error("[socket] payload is not JSON", e);
        return false;
      }
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
      if (this.closedByUser || this.failed) return false;
      if (this.idle) {
        if (obj.type !== "ping") {
          if (this._idleQueue.length < 50) this._idleQueue.push(obj);
          this._showIdleBanner();
        }
        return true;
      }

      if (obj.type !== "ping") {
        try {
          global.ErrorCatcher?.softLock?.activity("out", obj.type);
        } catch (e) {}
      }
      const msg = Object.assign({}, obj, { _s: ++this.outSeq });
      this.outbox.push({
        seq: msg._s,
        bytes: deflate(JSON.stringify(msg)),
        sentOn: null,
      });
      if (this.outbox.length > this.opts.maxOutbox) this.outbox.shift();
      this._flush();
      return true;
    }

    close() {
      if (this.closedByUser) return;
      this.closedByUser = true;
      clearInterval(this._watch);
      clearTimeout(this._retryTimer);
      global.removeEventListener("pagehide", this._onPageHide);
      this._removeActivityListeners();
      this._hideIdleBanner();
      try {
        if (this.ws && this.ws.readyState <= 1) this.ws.close(4000, "bye");
      } catch (e) {}
    }

    async idleDisconnect(reason = "inactive") {
      if (this.idle || this._idleClosing || this.closedByUser || this.failed)
        return false;
      this._idleClosing = true;
      try {
        if (typeof this.beforeIdle === "function") {
          try {
            await this.beforeIdle(reason);
          } catch (e) {}
        }
        if (this.ready && this.ws && this.ws.readyState === 1) {
          this.sendJson({
            type: "idle_disconnect",
            message: "Hi, I'm disconnecting",
            reason,
          });
          await this._tx;
        }
      } catch (e) {}
      this.idle = true;
      writeIdleLock(true);
      clearTimeout(this._retryTimer);
      const ws = this.ws;
      this.ws = null;
      this.ready = false;
      this._connected = false;
      this.lostAt = 0;
      this.attempt = 0;
      try {
        if (ws && ws.readyState <= 1) ws.close(4005, "idle");
      } catch (e) {}
      this._idleClosing = false;
      this._announceIdle(false);
      return true;
    }

    async wake() {
      if (!this.idle || this._waking) return false;
      this._waking = true;
      writeIdleLock(false);
      this._hideIdleBanner();
      this.playerId = null;
      this.token = null;
      this.isResume = false;
      this.outSeq = 0;
      this.inSeq = 0;
      this.outbox = [];
      this.lostAt = 0;
      this.attempt = 0;
      this.failed = false;
      this.ready = false;
      this._connected = false;
      this._authRetries = 0;
      this._reauthing = false;
      this._authFailedHandled = false;
      this._lastActivity = Date.now();
      this.idle = false;
      this._status("waking");
      await this._refreshToken();
      this._tokenTried = true;
      this._waking = false;
      const queued = this._idleQueue.splice(0);
      queued.forEach((m) => this.sendJson(m));
      this._open();
      return true;
    }

    _busy() {
      try {
        return typeof this.isBusy === "function" ? !!this.isBusy() : false;
      } catch (e) {
        return true; // if the check itself breaks, never kick the player
      }
    }

    _removeActivityListeners() {
      IDLE_ACTIVITY_EVENTS.forEach((n) =>
        global.removeEventListener(n, this._onActivity),
      );
    }

    _announceIdle(restored) {
      this._status("idle", { locked: true, restored });
      this._showIdleBanner();
    }

    _showIdleBanner() {
      try {
        const doc = global.document;
        if (!doc || !doc.body) return;
        let bar = doc.getElementById("gw-idle-banner");
        if (bar) return;
        bar = doc.createElement("div");
        bar.id = "gw-idle-banner";
        Object.assign(bar.style, {
          position: "fixed",
          left: "50%",
          bottom: "24px",
          transform: "translateX(-50%)",
          zIndex: "100000",
          display: "flex",
          alignItems: "center",
          gap: "12px",
          padding: "10px 16px",
          background: "rgba(20,20,20,.92)",
          color: "#eee",
          border: "1px solid #b8963e",
          borderRadius: "6px",
          font: "14px sans-serif",
          boxShadow: "0 4px 16px rgba(0,0,0,.5)",
        });
        const text = doc.createElement("span");
        text.textContent = tr(
          "interface_specialevents.idle.text",
          "Disconnected from the server due to inactivity.",
        );
        const btn = doc.createElement("button");
        btn.textContent = tr(
          "interface_specialevents.idle.button",
          "Reconnect",
        );
        Object.assign(btn.style, {
          cursor: "pointer",
          padding: "4px 12px",
          background: "#b8963e",
          color: "#111",
          border: "0",
          borderRadius: "4px",
          font: "inherit",
        });
        btn.onclick = () => this.wake();
        bar.append(text, btn);
        doc.body.appendChild(bar);
      } catch (e) {}
    }

    _hideIdleBanner() {
      try {
        const bar = global.document.getElementById("gw-idle-banner");
        if (bar) bar.remove();
      } catch (e) {}
    }

    /** TEST HELPER: drop the underlying socket without telling the server (simulates network loss). */
    simulateDrop() {
      try {
        this.ws && this.ws.close(4001, "test drop");
      } catch (e) {}
    }

    /* --------------------------------------------------------- internals */

    _log(...a) {
      if (this.opts.debug) console.log("[socket]", ...a);
    }

    _status(s, info) {
      this._log("status", s, info || "");
      if (typeof this.onstatus === "function") {
        try {
          this.onstatus(s, info);
        } catch (e) {
          console.error(e);
        }
      }
    }

    _httpBase() {
      const u = new URL(this.url, global.location && global.location.href);
      return (
        (u.protocol === "wss:" || u.protocol === "https:"
          ? "https://"
          : "http://") + u.host
      );
    }

    /** Load handshake.js again to get a new token. Always resolves. */
    _refreshToken() {
      return new Promise((resolve) => {
        try {
          const doc = global.document;
          const old = doc.querySelector('script[src*="api-js/handshake.js"]');
          const src = new URL(
            old ? old.src : this._httpBase() + "/api-js/handshake.js?v=999999",
          );
          src.searchParams.set("_", Date.now());
          const s = doc.createElement("script");
          const done = () => {
            clearTimeout(timer);
            s.remove();
            resolve();
          };
          const timer = setTimeout(done, 8000);
          s.crossOrigin = "anonymous";
          s.onload = s.onerror = done;
          s.src = src.href;
          doc.head.appendChild(s);
        } catch (e) {
          console.warn("[socket] token refresh failed", e);
          resolve();
        }
      });
    }

    _open() {
      if (this.closedByUser || this.failed) return;
      // handshake.js did not run (slow network, blocked): try once before connecting
      if (!global.authtokensocket && !this._tokenTried) {
        this._tokenTried = true;
        this._refreshToken().then(() => this._open());
        return;
      }
      let url = this.url;
      if (this.isResume && this.playerId) {
        url +=
          (url.includes("?") ? "&" : "?") +
          "resume=" +
          encodeURIComponent(this.playerId) +
          "&t=" +
          encodeURIComponent(this.token) +
          "&ack=" +
          this.inSeq;
      }
      if (url.includes("?")) {
        url = `${url}&`;
      } else {
        url = `${url}?`;
      }
      this._status("connecting", {
        attempt: this.attempt,
        resume: this.isResume,
      });

      let ws;
      try {
        ws = new WebSocket(`${url}auth=${global.authtokensocket || "N/A"}`);
      } catch (e) {
        return this._lost(e);
      }
      ws.binaryType = "arraybuffer";
      this.ws = ws;
      this.ready = false;
      this.lastSeen = Date.now();
      this.lastPing = Date.now();

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.lastSeen = Date.now();
        if (!this.isResume) {
          // fresh connection: server needs no handshake from us, we can send right away
          this.ready = true;
          this._flush();
          if (!this._openFired) {
            this._openFired = true;
            if (typeof this.onopen === "function")
              this.onopen({ type: "open" });
          }
        }
      };

      ws.onmessage = (ev) => {
        if (this.ws !== ws) return;
        this.lastSeen = Date.now();
        if (typeof ev.data === "string") return this._control(ev.data);
        const bytes = new Uint8Array(ev.data);
        // inflate is async: chain so messages are handled strictly in arrival order
        this._rx = this._rx
          .then(() => inflate(bytes))
          .then((json) => this._data(JSON.parse(json)))
          .catch((err) => console.error("[socket] decode failed", err));
      };

      ws.onerror = () => {
        /* onclose always follows; handled there */
      };

      ws.onclose = (ev) => {
        if (this.ws !== ws) return;
        this.ready = false;
        if (this.closedByUser) {
          if (typeof this.onclose === "function") this.onclose(ev);
          return;
        }
        this._lost(ev);
      };
    }

    _lost(why) {
      if (this.closedByUser || this.failed) return;
      if (!this._connected) {
        // never got a session -> nothing to resume; report like a normal WebSocket failure
        return this._fail(why, "initial connection failed");
      }
      if (!this.lostAt) {
        this.lostAt = Date.now();
        this._status("lost", { graceMs: this.graceMs });
      }
      const elapsed = Date.now() - this.lostAt;
      if (elapsed > this.graceMs) return this._fail(why, "grace period over");

      this.isResume = true;
      const wait = Math.min(
        this.opts.retryBaseMs * 2 ** this.attempt,
        this.opts.retryMaxMs,
      );
      this.attempt++;
      clearTimeout(this._retryTimer);
      this._retryTimer = setTimeout(
        () => this._open(),
        this.attempt === 1 ? 0 : wait,
      );
    }

    _fail(why, reason) {
      if (this.failed) return;
      this.failed = true;
      clearInterval(this._watch);
      clearTimeout(this._retryTimer);
      global.removeEventListener("pagehide", this._onPageHide);
      this._removeActivityListeners();
      this._status("failed", { reason });
      const ev = { type: "close", code: 4002, reason, fatal: true, cause: why };
      if (typeof this.onerror === "function" && !this._connected)
        this.onerror(ev);
      if (typeof this.onclose === "function") this.onclose(ev);
    }

    /* ------------------------------------------------------------ inbound */

    _control(s) {
      if (s === PING) return this._raw(PONG);
      if (s === PONG) {
        if (this.pingSentAt) this.rtt = Date.now() - this.pingSentAt;
        this.pingSentAt = 0;
        return;
      }
      if (s.charCodeAt(0) === 97) this._ackUpTo(parseInt(s.slice(1), 10));
    }

    _data(data) {
      if (!data || typeof data !== "object") return;

      // ---- handshake messages (never forwarded to the game) ----
      if (data.type === "resume_token") {
        this.playerId = data.playerId;
        this.token = data.token;
        if (data.pingMs) this.pingMs = data.pingMs;
        if (data.graceMs) this.graceMs = data.graceMs;
        if (data.resumeFailed) {
          // we asked to resume but server created a new player: old game is gone
          return this._fail(null, "session expired on server");
        }
        this._connected = true;
        this._authRetries = 0;
        return;
      }
      if (data.type === "resumed") {
        this.token = data.token || this.token;
        this._ackUpTo(data.inAck); // server already processed these
        this.lostAt = 0;
        this.attempt = 0;
        this._authRetries = 0;
        this.isResume = false;
        this.ready = true;
        this._status("resumed", { pending: data.pending });
        this._flush(); // everything above inAck is re-sent (sentOn != new ws)
        return;
      }

      // ---- server says our handshake auth was bad/missing (socket is ghosted, not dropped) ----
      if (
        data.type === "auth_failed" ||
        data.type === "missing_auth" ||
        data.type === "invalid_auth"
      ) {
        if (this._onAuthFailed(data)) return; // retrying silently
        // keep going: also forwarded to the game below so it can show its own UI
      }

      // ---- new lobbies are blocked while an update is in review ----
      if (data.type === "lobby_locked" && !global.GWENT_HANDLES_NOTICES) {
        try {
          silent_cancelSession();
          if (typeof warn_screen === "function")
            warn_screen(
              getTranslation(
                "interface_specialevents.nolobbies.reason",
              ).replace("%s", data.message) ||
                getTranslation("interface_specialevents.nolobbies.reasonless"),
            );
        } catch (e) {}
      }

      // ---- reliable data from server ----
      if (typeof data._s === "number") {
        if (data._s <= this.inSeq) {
          this._scheduleAck(); // duplicate (replay overlap) - just re-ack
          return;
        }
        this.inSeq = data._s;
        delete data._s;
        this._scheduleAck();
      }
      try {
        global.ErrorCatcher?.softLock?.activity("in", data.type);
      } catch (e) {}
      if (typeof this.onmessage === "function") {
        try {
          // may return a promise (gwent.js handler is async); not awaited on purpose
          const r = this.onmessage({ data, parsed: data, type: "message" });
          if (r && typeof r.catch === "function")
            r.catch((e) => console.error("[socket] handler", e));
        } catch (e) {
          console.error("[socket] handler", e);
        }
      }
      // let listeners added through addEventListener see it too
      for (const fn of this._listeners || []) {
        try {
          fn({ data, parsed: data, type: "message" });
        } catch (e) {
          console.error("[socket] listener", e);
        }
      }
    }

    _onAuthFailed(data) {
      if (this._authFailedHandled) return false;
      if (this._reauthing) return true;
      if (this._authRetries < 1) {
        this._authRetries++;
        this._reauthing = true;
        const old = this.ws;
        this.ws = null; // ignore further events from the rejected socket
        this.ready = false;
        try {
          old.close(4000, "reauth"); // also frees the server's ghost slot
        } catch (e) {}
        if (this.lostAt) this.lostAt = Date.now();
        this._status("reauth", { reason: data.reason });
        this._refreshToken().then(() => {
          this._reauthing = false;
          this._open();
        });
        return true;
      }
      this._authFailedHandled = true;
      const msg = authText(data.reason);
      globalerrsocketsshowingmessgae = true;
      this._status("auth_failed", {
        reason: data.reason,
        attempt: data.attempt,
      });

      // client-side persistence counter (survives page reloads, 10 min window)
      let count = 1;
      try {
        const KEY = "gwent_auth_fail";
        const now = Date.now();
        const rec = JSON.parse(global.localStorage.getItem(KEY) || "null");
        if (rec && now - rec.first < 10 * 60 * 1000) count = rec.count + 1;
        global.localStorage.setItem(
          KEY,
          JSON.stringify({ count, first: rec && count > 1 ? rec.first : now }),
        );
      } catch (e) {}
      const persistent = !!data.persistent || !!data.report_bug || count >= 3;

      try {
        fetch(this._httpBase() + "/api/bug-report", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          keepalive: true,
          body: JSON.stringify({
            kind: "auth_failed",
            reason: data.reason,
            count,
            userAgent: global.navigator.userAgent,
            lang: global.navigator.language,
            page: global.location.origin + global.location.pathname,
            hsErr: (global.__hsErr || []).join("; "),
            hasToken: !!global.authtokensocket,
          }),
        }).catch(() => {});
      } catch (e) {}

      try {
        if (typeof global.onAuthFailed === "function")
          global.onAuthFailed(data, persistent);
        else if (typeof warn_screen === "function") warn_screen(msg);
      } catch (e) {}
      this._fail(null, "auth failed: " + (data.reason || "unknown"));
      try {
        this.ws && this.ws.close();
      } catch (e) {}
      globalerrsocketsshowingmessgae = false;
      return false;
    }

    /** Compatibility with existing code that does socket.addEventListener("message", fn) */
    addEventListener(type, fn) {
      if (type !== "message") return;
      (this._listeners = this._listeners || new Set()).add(fn);
    }
    removeEventListener(type, fn) {
      if (type !== "message" || !this._listeners) return;
      this._listeners.delete(fn);
    }

    /* ----------------------------------------------------------- outbound */

    _raw(data) {
      const ws = this.ws;
      if (ws && ws.readyState === 1) {
        try {
          ws.send(data);
          return true;
        } catch (e) {}
      }
      return false;
    }

    _scheduleAck() {
      if (this._ackTimer) return;
      this._ackTimer = setTimeout(() => {
        this._ackTimer = null;
        if (this.ready) this._raw("a" + this.inSeq);
      }, 0);
    }

    _ackUpTo(n) {
      if (!(n > 0)) return;
      this.outbox = this.outbox.filter((e) => e.seq > n);
    }

    _flush() {
      this._tx = this._tx
        .then(async () => {
          const ws = this.ws;
          if (!this.ready || !ws || ws.readyState !== 1) return;
          for (const e of this.outbox.slice()) {
            if (e.sentOn === ws) continue;
            const bytes = await e.bytes;
            if (ws !== this.ws || ws.readyState !== 1 || !this.ready) return;
            ws.send(bytes);
            e.sentOn = ws;
          }
        })
        .catch((err) => console.error("[socket] flush", err));
    }

    /* ------------------------------------------------------------ keepalive */

    _tick() {
      if (this.closedByUser || this.failed) return;
      const ws = this.ws;
      if (!ws || ws.readyState !== 1) return;
      const now = Date.now();
      if (this.opts.idleEnabled && this.ready) {
        if (this._busy() || this.outbox.length > 0) this._lastActivity = now;
        else if (now - this._lastActivity >= this.opts.idleMs) {
          this.idleDisconnect("inactive");
          return;
        }
      }
      // server pings every pingMs; silence for 2.5x means the path is dead (server limit is 25s)
      if (now - this.lastSeen > this.pingMs * 2.5) {
        this._log("silent too long, dropping socket");
        try {
          ws.close(4003, "timeout");
        } catch (e) {}
        // some browsers delay onclose on dead sockets - force our own path
        setTimeout(() => {
          if (this.ws === ws) {
            this.ready = false;
            this._lost("timeout");
          }
        }, 500);
        return;
      }
      if (now - this.lastPing >= this.pingMs) {
        this.lastPing = now;
        this.pingSentAt = now;
        this._raw(PING);
      }
    }
  }

  global.ResilientSocket = ResilientSocket;
})(typeof window !== "undefined" ? window : globalThis);
