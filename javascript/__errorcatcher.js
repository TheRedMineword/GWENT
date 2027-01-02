const frameRe = (fn, file) =>
  new RegExp(
    `(?:^|\\n)\\s*(?:at\\s+)?(?:async\\s+)?(?:new\\s+)?(?:[\\w$]+\\.)*${fn}(?:@|\\s+\\()[^\\n]*?${file.replace(
      /\./g,
      "\\.",
    )}(?:\\?[^\\s:]*)?:\\d+:\\d+`,
  );

// Matches only if BOTH patterns appear, in any order
const allOf = (...res) =>
  new RegExp(res.map((re) => `(?=[\\s\\S]*(?:${re.source}))`).join(""));

// "null.passed" error across Chrome / Firefox / Safari
const NULL_PASSED_RE =
  /Cannot read properties of null \(reading 'passed'\)|can't access property "passed",? [^\n]*? is null|null is not an object \(evaluating '[^']*\.passed'\)/;

// Any "null/undefined .passed" error (read or write) in Chrome / Firefox / Safari
// Ignore any error whose stack passes through these gwent.js functions
const IGNORED_FRAME_FNS = ["endTurn", "endRound", "startTurn", "startRound"];

// Any "null/undefined .passed" error (read or write). Uses PASSED_ERROR_RE if
// another script already defines it, otherwise this built-in version.
const PASSED_RE =
  typeof PASSED_ERROR_RE !== "undefined"
    ? PASSED_ERROR_RE
    : /Cannot (?:read|set) propert(?:y|ies) of (?:null|undefined) \((?:reading|setting) 'passed'\)|can't access property "passed",? [^\n]*? is (?:null|undefined)|(?:null|undefined) is not an object \(evaluating '[^']*\.passed'\)/;

const IGNORED_ERRORS = [
  {
    type: "Promise",
    message:
      /Cannot read properties of null \(reading 'reset'\)[\s\S]*at Game\.reset/,
  },
  {
    type: "Promise",
    message:
      /Cannot read properties of undefined \(reading 'passed'\)[\s\S]*at Player\.enableLeader/,
  },
  { message: frameRe("enableLeader", "gwent.js") },
  { message: frameRe("reset", "gwent.js") },
  { type: "Promise", message: PASSED_RE },
  { message: PASSED_RE },

  // New: ignore by stack frame alone (Promise rejections and normal errors)
  ...IGNORED_FRAME_FNS.flatMap((fn) => [
    { type: "Promise", message: frameRe(fn, "gwent.js") },
    { message: frameRe(fn, "gwent.js") },
  ]),
];

// Ignored errors that can leave the game stuck (turn/round flow, ".passed").
// They stay hidden from the player, but they arm the soft lock detector.
const SOFTLOCK_SUSPECT_RES = [
  PASSED_RE,
  ...IGNORED_FRAME_FNS.map((fn) => frameRe(fn, "gwent.js")),
];

let error_strings = {
  title: "Game Error",
  default:
    "An unexpected error occurred, and the game may not be working correctly. You can send a report to help us fix the issue.",
  JavaScript:
    "An error occurred in the game code. We recommend reloading the page. Please send a report to help us fix the issue.",
  Promise:
    "A background operation failed. The game may become unstable. Please send a report to help us fix the issue.",
  Fatal:
    "A critical error occurred and the game cannot continue properly. Please send a report to help us fix the issue.",
  ask: "Would you like to send an error report? A screenshot, logs, and player data will be included.",
  btn_send: "Send Report",
  btn_reload: "Reload",
  btn_close: "Close",
  opsync: {
    title: "Game Desync Detected",
    text: "Your game crashed, and your game and your opponent's game now show very different things (for example a different round, or both of you think it is your own turn). The match may be stuck for both of you.",
    text_scan:
      "Your game and your opponent's game show different things (for example a different score). The match may be out of sync.",
    ask: "Do you want to call a soft lock? The match will be cancelled for both players.",
    btn_softlock: "Call Soft Lock",
    btn_keep: "Keep Playing",
    wait: "%s s",
    diff: "Differences: %s",
  },
  sending_title: "Sending Report",
  steps: {
    screenshot: "Taking Screenshot",
    browser: "Checking Browser",
    logs: "Reading Logs",
    connect: "Connecting to Server",
    send: "Sending Report",
    response: "Server Response",
  },
  done: "Report sent. Thank you!",
  failed: "Failed to send report: ",
  minimal_note:
    "If you close this window without sending a report, only the error message, where it happened in the code and your browser's capabilities are sent automatically (no logs, screenshot or player data).",
  contact_title: "Send Report",
  contact_intro:
    "Optional: leave a way to reach you if we need more details. This is encrypted on the server and only developers can open it.",
  contact_label:
    "Contact (optional) - e-mail, GitHub, Discord or anything else",
  contact_hint:
    "You do not have to fill anything in. The report also includes your browser capabilities (what it can and can not run) and basic game state - never passwords.",
  custom_title: "Report a Bug",
  custom_intro:
    "Describe the problem you ran into. A screenshot, logs and basic game state are included automatically so the developers can find it.",
  message_label: "What happened? (optional)",
  message_label_required: "What happened?",
  message_placeholder:
    "Describe what you did, what you expected and what happened instead...",
  include_browser: "Include browser information",
  invalid_field: "Please check the highlighted field.",
  btn_continue: "Send Report",
  result_title: "Report Sent",
  result_id: "Report ID",
  result_password: "Report password",
  result_keep:
    "Keep the ID and the password. Developer answers are published encrypted and only this password can open them.",
  result_where:
    "To check for an answer, open the downloaded report file, or in the game go to: ☰ menu → Player Settings → Bug Reports.",
  btn_download: "Download report file",
  btn_copy: "Copy",
  contact_warning:
    "You left contact details. Developers will NEVER ask you for passwords or any other private information, and every real message will mention your bug report ID: %s. Ignore anything else.",
  dl: {
    title: "GWENT bug report",
    intro:
      "Keep this file. It lets you check whether the developers answered your report.",
    id: "Report ID",
    password: "Password",
    mirrors: "Answer mirrors",
    check: "Check for an answer",
    checking: "Checking…",
    nothing: "No answer yet. Try again later.",
    unreachable: "Could not reach this mirror.",
    state: "State",
    accepted: "Accepted",
    tags: "Tags",
    message: "Message from the developers",
    wrong: "The message could not be decrypted (wrong password?).",
    warning:
      "Developers will NEVER ask you for passwords or private data. Real messages always mention bug report ID %s.",
    placeholder: "(placeholder - this mirror does not exist yet)",
  },
};
const brDeepMerge = (base, over) => {
  if (!over || typeof over !== "object") return base;
  for (const k of Object.keys(over)) {
    if (
      over[k] &&
      typeof over[k] === "object" &&
      !Array.isArray(over[k]) &&
      base[k] &&
      typeof base[k] === "object"
    )
      brDeepMerge(base[k], over[k]);
    else base[k] = over[k];
  }
  return base;
};
try {
  brDeepMerge(error_strings, deepClone(getTranslation("ui_error_strings")));
  console.log("error strings is now:", error_strings);
} catch (e) {
  // console.error("error strings", e)
}

const MAX_LOGS = 500;
const MAX_POST_LOGS = 300;
const POST_ERROR_MS = 20000;
const MAX_LOG_LEN = 2000;
const MAX_PLAYER_MESSAGE = 4000;
const MAX_STORE_CHARS = 200000;
const LOGS_KEY = "game_logs";
const ERRORS_KEY = "game_errors";

// ---------------------------------------------------------------------------
// CORE
// ---------------------------------------------------------------------------
(function () {
  "use strict";

  // keep originals so our own output never recurses into the wrappers
  const orig = {
    log: console.log.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
  };

  const safeStr = (v) => {
    if (typeof v === "string") return v;
    if (v instanceof Error) return v.stack || v.message;
    try {
      return JSON.stringify(v);
    } catch (_) {
      return String(v);
    }
  };

  // Reads file / line / column from the top frame of a stack string.
  //   Firefox: enableLeader@https://.../gwent.js:2035:20
  //   Chrome:  at async Player.enableLeader (https://.../gwent.js:2035:20)
  //            at https://.../gwent.js:2035:20
  function parseStackLocation(stack) {
    const empty = { source: "", line: 0, column: 0 };
    if (typeof stack !== "string") return empty;
    for (const raw of stack.split("\n")) {
      const m = raw
        .trim()
        .match(/(?:^|@|\(|\s)((?:[a-z][\w+.-]*:)?[^\s()@]*?):(\d+):(\d+)\)?$/i);
      if (m) return { source: m[1], line: +m[2], column: +m[3] };
    }
    return empty;
  }

  const isIgnored = (type, message) =>
    IGNORED_ERRORS.some(
      (r) =>
        (!r.type || r.type === type) &&
        (r.message instanceof RegExp
          ? r.message.test(message)
          : message.includes(r.message)),
    );

  const SoftLock = {
    cfg: {
      pollMs: 1000,
      suspectTtlMs: 90000,
      suspectQuietMs: 45000,
      suspectLockedMs: 15000,
      passiveMs: 60000,
      severeTtlMs: 180000,
      severeLockedMs: 5000, // crashed + my turn + UI blocked
      severeInboundMs: 15000, // crashed + opponent acted + nothing moved
      startStallMs: 75000, // match started, round 0, UI locked, no traffic (coin toss / mulligan / "start" lost)
      firstTurnLockedMs: 30000, // very first turn of the match, my UI never opened
      firstTurnIdleMs: 90000, // very first turn, nobody sent or did anything
      severeOpTurnMs: 20000, // crashed on my turn, now "opponent's turn", I sent nothing
      // optional extra () => true while something legit is open (no fire)
      isBusy() {
        return !!document.querySelector(
          "#pick-board-tint, .briefing-overlay, .santa-overlay",
        );
      },
      inGame: () => typeof gameInProgress !== "undefined" && !!gameInProgress,
    },
    lastActivity: Date.now(),
    lastInbound: 0,
    moveStartedAt: 0,
    lastOutGame: 0, // last game message WE sent (play / pass / ...)
    crash: null, // { at, turn: "me"|"op"|"?", canAct } snapshot taken at the crash
    lastProgress: Date.now(),
    lastChange: 0, // last real board change, used by OpSync.quiet()
    changeSig: "",
    sig: "",
    suspectedAt: 0,
    severe: false,
    reason: "",
    lockedSince: 0,
    startLockedSince: 0,
    fired: false,
    timer: null,

    // kind: "in" (game message received), "out" (sent) or nothing
    activity(kind, type) {
      const now = Date.now();
      this.lastActivity = now;
      if (["play", "useLeader", "pass", "SpecialAbility"].includes(type)) {
        this.moveStartedAt = 0;
        try {
          if (OpSync.dlg?.scan) OpSync.cancel();
        } catch (_) {}
      }
      if (kind === "in") {
        if (
          type !== "op_error" &&
          type !== "op_error_state" &&
          !String(type).startsWith("op_scan") &&
          type !== "update_stalemate_restart"
        )
          this.lastInbound = now;
      } else if (kind === "out") {
        if (
          type !== "op_error" &&
          type !== "op_error_state" &&
          !String(type).startsWith("op_scan") &&
          type !== "headlesschicken__softlock"
        )
          this.lastOutGame = now;
      }
    },

    // whose turn does THIS client think it is
    whoseTurn() {
      try {
        if (game.currPlayer === player_me) return "me";
        if (game.currPlayer === player_op) return "op";
      } catch (_) {}
      return "?";
    },

    // can the player actually click something right now? (my turn + UI open)
    canAct() {
      try {
        if (this.whoseTurn() !== "me" || !(game.roundCount > 0)) return false;
        const main = document.getElementsByTagName("main")[0];
        return !!main && !main.classList.contains("noclick");
      } catch (_) {
        return false;
      }
    },

    suspect(reason, err, severe = false) {
      if (this.fired) return;
      this.suspectedAt = Date.now();
      if (severe && !this.crash)
        this.crash = {
          at: this.suspectedAt,
          turn: this.whoseTurn(),
          canAct: this.canAct(),
        };
      this.severe = this.severe || !!severe;
      this.reason = String(reason || "unknown");
      try {
        pushLog("warn", [
          "[SoftLock] suspect" + (severe ? " (SEVERE):" : ":"),
          this.reason,
          err ? safeStr(err).split("\n")[0] : "",
        ]);
      } catch (_) {}
    },

    clearSuspicion() {
      this.suspectedAt = 0;
      this.severe = false;
      this.crash = null;
      this.lastInbound = 0;
    },

    reset() {
      this.fired = false;
      this.clearSuspicion();
      this.lockedSince = 0;
      this.startLockedSince = 0;
      this.sig = "";
      this.lastActivity = this.lastProgress = Date.now();
    },

    progressSig() {
      const t = (f) => {
        try {
          return f();
        } catch (_) {
          return "";
        }
      };
      return [
        t(() => turncount),
        t(() => game.roundCount),
        t(() => game.currPlayer && game.currPlayer.tag),
        t(() => game.roundHistoryResults.length),
        t(() => (player_me.passed ? 1 : 0)),
        t(() => (player_op.passed ? 1 : 0)),
        t(() => player_me.hand.cards.length),
        t(() => player_op.hand.cards.length),
        t(() => board.row.reduce((n, r) => n + r.cards.length, 0)),
      ].join("|");
    },

    // board locked and nothing animating / open (any turn, any phase)
    uiBlocked() {
      try {
        if (typeof game === "undefined" || !game) return false;
        const main = document.getElementsByTagName("main")[0];
        if (!main || !main.classList.contains("noclick")) return false;
        if (
          typeof ui_display_times !== "undefined" &&
          ui_display_times &&
          (ui_display_times.is_busy ||
            ui_display_times.is_transitioning ||
            (ui_display_times.queue && ui_display_times.queue.length))
        )
          return false;
        if (typeof this.cfg.isBusy === "function" && this.cfg.isBusy())
          return false;
        return true;
      } catch (_) {
        return false;
      }
    },

    // my turn, real round running, board locked
    myTurnLocked() {
      try {
        if (typeof player_me === "undefined") return false;
        if (game.currPlayer !== player_me || !(game.roundCount > 0))
          return false;
        return this.uiBlocked();
      } catch (_) {
        return false;
      }
    },

    // coin toss / mulligan / waiting for "start": no round yet
    inStartPhase() {
      try {
        return game.roundCount === 0;
      } catch (_) {
        return false;
      }
    },

    // first turn of the first round, nobody has finished a turn yet
    isFirstTurn() {
      try {
        return game.roundCount === 1 && turncount <= 1;
      } catch (_) {
        return false;
      }
    },

    tick() {
      const c = this.cfg;
      const now = Date.now();
      let inGame = false;
      try {
        inGame = !!c.inGame();
      } catch (_) {}

      // not in a match: nothing to watch, and re-arm for the next match
      if (!inGame) return this.reset();
      if (this.fired) return;

      const current = this.progressSig();
      if (current !== this.changeSig) {
        this.changeSig = current;
        this.lastChange = now;
      }

      // tab in background or connection being restored: not a soft lock
      const offline =
        typeof socket !== "undefined" && socket && socket.readyState !== 1;
      if (document.hidden || offline) {
        this.lockedSince = 0;
        this.lastActivity = this.lastProgress = now;
        return;
      }

      // is the game still moving?
      const sig = this.progressSig();
      if (sig !== this.sig) {
        this.sig = sig;
        this.lastProgress = this.lastActivity = now;
        this.lockedSince = 0;
        // it moved on by itself: a mild suspicion was a false alarm. A severe
        // one (real crash) stays: the turn flip itself may be the symptom.
        if (!this.severe) this.clearSuspicion();
      }

      if (this.myTurnLocked()) this.lockedSince = this.lockedSince || now;
      else this.lockedSince = 0;

      if (this.inStartPhase() && this.uiBlocked())
        this.startLockedSince = this.startLockedSince || now;
      else this.startLockedSince = 0;

      const idleFor = now - Math.max(this.lastActivity, this.lastProgress);
      const lockedFor = this.lockedSince ? now - this.lockedSince : 0;
      const sinceProgress = now - this.lastProgress;

      if (this.suspectedAt) {
        const ttl = this.severe ? c.severeTtlMs : c.suspectTtlMs;
        if (now - this.suspectedAt > ttl) this.clearSuspicion();
      }

      if (this.suspectedAt && this.severe) {
        const cr = this.crash || { at: this.suspectedAt, turn: "?" };
        const turn = this.whoseTurn();
        if (turn === "me" && this.canAct()) {
          // crash window is up but the player can still play: not stuck
          this.clearSuspicion();
        } else {
          // 1) my turn, UI blocked
          if (
            lockedFor >= c.severeLockedMs &&
            sinceProgress >= c.severeLockedMs
          )
            return this.fire("crash, my turn, UI blocked: " + this.reason);
          // 2) opponent acted after my crash, my game did not move
          if (
            this.lastInbound > cr.at &&
            now - this.lastInbound >= c.severeInboundMs &&
            sinceProgress >= c.severeInboundMs
          )
            return this.fire(
              "crash, no progress after opponent: " + this.reason,
            );
          // 3) crashed on my turn, my client now says "opponent's turn", but the
          //    opponent never got a play/pass from me -> both wait forever
          if (
            cr.turn === "me" &&
            turn === "op" &&
            this.lastOutGame < cr.at &&
            now - cr.at >= c.severeOpTurnMs &&
            sinceProgress >= c.severeOpTurnMs
          )
            return this.fire(
              "crash on my turn, opponent never got it: " + this.reason,
            );
        }
      }

      if (this.suspectedAt) {
        if (idleFor >= c.suspectQuietMs && sinceProgress >= c.suspectQuietMs)
          return this.fire(this.reason);
        if (lockedFor >= c.suspectLockedMs && idleFor >= c.suspectLockedMs)
          return this.fire(this.reason);
      }

      // ---- no error needed: the match simply never got going --------------
      const startLockedFor = this.startLockedSince
        ? now - this.startLockedSince
        : 0;
      if (startLockedFor >= c.startStallMs && idleFor >= c.startStallMs)
        return this.fire(
          "match start stalled (coin toss / mulligan / start never arrived)",
        );

      const first = this.isFirstTurn();
      if (
        first &&
        this.whoseTurn() === "op" &&
        idleFor >= c.firstTurnIdleMs &&
        sinceProgress >= c.firstTurnIdleMs
      )
        return this.fire(
          "first turn: opponent's turn on my screen, nothing happens",
        );

      const passive = first ? c.firstTurnLockedMs : c.passiveMs;
      if (lockedFor >= passive && idleFor >= passive)
        return this.fire("my turn, board locked, no traffic");
    },

    fire(reason) {
      this.fired = true;
      this.clearSuspicion();
      console.error("[SoftLock] game looks soft locked:", reason);
      try {
        if (typeof gamesoftlock === "function") {
          Promise.resolve(gamesoftlock()).catch((e) =>
            orig.error("[SoftLock] gamesoftlock failed", e),
          );
        } else {
          orig.error("[SoftLock] gamesoftlock() is not defined");
        }
      } catch (e) {
        orig.error("[SoftLock] gamesoftlock failed", e);
      }
    },

    start() {
      if (this.timer) return;
      this.timer = setInterval(() => {
        try {
          this.tick();
        } catch (_) {}
      }, this.cfg.pollMs);
    },
  };

  // ---- console log saver ([log] [warn] [error]) ---------------------------
  // sessionStorage, wiped on every start so it can never grow forever
  const store = (() => {
    try {
      return window.sessionStorage;
    } catch (_) {
      return null;
    }
  })();
  try {
    store?.removeItem(LOGS_KEY);
    store?.removeItem(ERRORS_KEY);
  } catch (_) {}
  // drop leftovers from the old localStorage version
  try {
    localStorage.removeItem(LOGS_KEY);
    localStorage.removeItem(ERRORS_KEY);
  } catch (_) {}

  let logBuffer = [];
  let logSeq = 0; // increasing id, lets us find "logs after the error"
  // error object -> { before: copy of logs at crash time, seq: last log id }
  const errorMeta = new WeakMap();
  const activeMetas = new Set(); // errors that are still collecting "after" lines

  // write to storage; on quota/size problems keep halving the buffer
  function persistLogs() {
    if (!store) return;
    for (let i = 0; i < 6; i++) {
      try {
        const json = JSON.stringify(logBuffer);
        if (json.length > MAX_STORE_CHARS) throw new Error("too big");
        store.setItem(LOGS_KEY, json);
        return;
      } catch (_) {
        logBuffer = logBuffer.slice(Math.ceil(logBuffer.length / 2));
      }
    }
  }

  let saveTimer = null;
  function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      persistLogs();
    }, 500);
  }

  function whenBodyReady(fn) {
    if (document.body) fn();
    else document.addEventListener("DOMContentLoaded", fn, { once: true });
  }

  function pushLog(level, args) {
    let text = args.map(safeStr).join(" ");
    if (text.length > MAX_LOG_LEN) text = text.slice(0, MAX_LOG_LEN) + "…";
    const entry = {
      seq: ++logSeq,
      level,
      text,
      time: new Date().toISOString(),
    };
    logBuffer.push(entry);
    if (logBuffer.length > MAX_LOGS) logBuffer = logBuffer.slice(-MAX_LOGS);
    // lines after an error go to that error's own buffer, so the ring buffer
    // eviction (or a busy game) can never push them out of the report
    for (const m of activeMetas)
      if (m.after.length < MAX_POST_LOGS) m.after.push(entry);
    scheduleSave();
  }

  ["log", "warn", "error"].forEach((level) => {
    console[level] = function (...args) {
      orig[level](...args);
      try {
        pushLog(level, args);
      } catch (_) {}
    };
  });

  window.addEventListener("beforeunload", persistLogs);

  // ---- ErrorCatcher -------------------------------------------------------
  const ErrorCatcher = {
    errors: [],
    crashShown: false,

    // Automatic errors (window "error" / "unhandledrejection")
    log(type, message, source = "", line = 0, column = 0) {
      message = String(message).slice(0, 4000);

      if (isIgnored(type, message)) {
        orig.warn(
          "[ErrorCatcher] Ignored phantom error:",
          message.split("\n")[0],
        );
        pushLog("warn", ["[ignored]", type, message.split("\n")[0]]);
        if (SOFTLOCK_SUSPECT_RES.some((re) => re.test(message)))
          SoftLock.suspect("ignored error: " + message.split("\n")[0]);
        return;
      }

      this._record({
        type,
        message,
        source,
        line,
        column,
        time: new Date().toISOString(),
      });
    },

    // Manual fatal error:   fatal(e, "MESSAGE")
    // Shows the same crash window as any other error, but with YOUR message
    // as the main text. The original error (stack) is kept in the report.
    // Never filtered by IGNORED_ERRORS.
    fatal(e, message) {
      const original =
        e instanceof Error ? e.stack || e.message : e == null ? "" : safeStr(e);
      const custom = message == null ? "" : String(message);

      this._record(
        {
          type: "Fatal",
          message: [custom, original].filter(Boolean).join("\n").slice(0, 4000),
          custom, // shown in the crash window
          original: String(original).slice(0, 4000), // first line shown as detail
          source: "manual",
          line: 0,
          column: 0,
          time: new Date().toISOString(),
        },
        true,
      );
    },

    // shared by log() and fatal()
    _record(error, force = false) {
      // instant copy of the logs that exist right now, taken before our own
      // "[Game Error]" line is added, so the report shows what led to the crash
      const meta = {
        before: logBuffer.slice(),
        seq: logSeq,
        after: [],
        until: Date.now() + POST_ERROR_MS,
      };
      errorMeta.set(error, meta);
      activeMetas.add(meta);
      setTimeout(() => activeMetas.delete(meta), POST_ERROR_MS);
      // a crashed game is often silent, so write state snapshots after the error
      // so the report is never "300 lines before, nothing after"
      [0, 1000, 3000, 7000, 14000].forEach((ms) =>
        setTimeout(() => {
          try {
            const v = typeof BREnv !== "undefined" ? BREnv.gameVars() : {};
            pushLog("probe", [`[probe +${ms}ms]`, JSON.stringify(v)]);
          } catch (_) {}
        }, ms),
      );

      try {
        SoftLock.suspect(
          error.type + ": " + String(error.message).split("\n")[0],
          null,
          error.type === "Fatal",
        );
      } catch (_) {}

      this.errors.push(error);
      console.error("[Game Error]", error);

      // Keep only the latest 100 errors
      if (this.errors.length > 100) this.errors = this.errors.slice(-100);
      try {
        store?.setItem(ERRORS_KEY, JSON.stringify(this.errors.slice(-20)));
      } catch (_) {}

      // A report is being sent right now: never replace that window
      const sending = !!document.getElementById("__ec_steps");

      // Normal errors: only the first one opens the window.
      // Fatal errors: always open the window (unless a report is sending).
      if (force ? !sending : !this.crashShown) {
        this.crashShown = true;
        // body may not exist yet if the error happens very early
        whenBodyReady(() => {
          try {
            showCrashScreen(error);
          } catch (e) {
            this.crashShown = false; // allow the next error to try again
            orig.error("[ErrorCatcher] crash screen failed", e);
          }
        });
      }
    },

    getErrors() {
      return [...this.errors];
    },

    getLogs() {
      return [...logBuffer];
    },

    clear() {
      this.errors = [];
      logBuffer = [];
      try {
        store?.removeItem(ERRORS_KEY);
        store?.removeItem(LOGS_KEY);
      } catch (_) {}
    },

    // Test the catcher. NOTE: errors typed directly into the DevTools console
    // do NOT reach window "error" events, so throw from async code instead.
    // kinds: "js" (default), "promise", "fatal"
    test(kind = "js") {
      if (kind === "promise")
        Promise.reject(new Error("ErrorCatcher test (promise)"));
      else if (kind === "fatal")
        this.fatal(
          new Error("ErrorCatcher test (fatal)"),
          "Test fatal message",
        );
      else
        setTimeout(() => {
          throw new Error("ErrorCatcher test (js)");
        }, 0);
    },
  };

  function explain(message) {
    if (message !== "Script error.") return message;
    try {
      const hidden = Array.from(document.scripts)
        .filter(
          (s) =>
            s.src &&
            !s.crossOrigin &&
            new URL(s.src).origin !== location.origin,
        )
        .map((s) => s.src.split("?")[0]);
      return (
        message +
        "\nlang=" +
        navigator.language +
        " hasToken=" +
        !!window.authtokensocket +
        " hsErr=" +
        (window.__hsErr || []).join("; ") +
        "\ncross-origin scripts without crossorigin: " +
        (hidden.join(", ") || "none")
      );
    } catch (_) {
      return message;
    }
  }

  window.addEventListener("error", function (event) {
    ErrorCatcher.log(
      "JavaScript",
      explain(event.message || "Unknown error"),
      event.filename,
      event.lineno,
      event.colno,
    );
  });

  window.addEventListener("unhandledrejection", function (event) {
    const reason = event.reason;
    const loc = parseStackLocation(reason?.stack);
    ErrorCatcher.log(
      "Promise",
      reason?.stack || reason?.message || String(reason),
      loc.source || reason?.fileName || "",
      loc.line || reason?.lineNumber || 0,
      loc.column || reason?.columnNumber || 0,
    );
  });

  ErrorCatcher.softLock = SoftLock;
  // for code that swallows errors itself (e.g. handlePlayerError):
  //   ErrorCatcher.suspectSoftLock("Player.endTurn", e)
  ErrorCatcher.suspectSoftLock = (reason, err, severe) =>
    SoftLock.suspect(reason, err, severe);
  SoftLock.start();

  window.ErrorCatcher = ErrorCatcher;
  // short global alias:  fatal(e, "MESSAGE")
  window.fatal = (e, message) => ErrorCatcher.fatal(e, message);

  // ---------------------------------------------------------------------------
  // UI
  // ---------------------------------------------------------------------------
  function injectStyle() {
    if (document.getElementById("__ec_style")) return;
    const s = document.createElement("style");
    s.id = "__ec_style";
    s.textContent = `
#__ec_overlay{position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.65);
  display:flex;align-items:center;justify-content:center;font-family:Georgia,serif}
#__ec_box{width:min(92vw,460px);background:linear-gradient(#ece3cc,#dccfb0);
  border:2px solid #7a5c2e;border-radius:10px;overflow:hidden;color:#3b2a10;
  box-shadow:0 10px 40px rgba(0,0,0,.6)}
#__ec_title{background:linear-gradient(#85652f,#6f5226);color:#f3e8cd;text-align:center;
  font-weight:bold;font-size:20px;padding:14px}
#__ec_body{padding:18px 22px;font-size:15px;line-height:1.4;max-height:60vh;overflow:auto}
#__ec_detail{margin-top:10px;font:12px monospace;background:rgba(0,0,0,.08);
  border-radius:4px;padding:6px 8px;max-height:90px;overflow:auto;white-space:pre-wrap;word-break:break-word}
#__ec_btns{display:flex;flex-direction:column;gap:10px;padding:0 22px 20px}
.__ec_btn{background:#7a5c2e;color:#f3e8cd;border:1px solid #5a4220;border-radius:5px;
  font:bold 17px Georgia,serif;padding:10px;cursor:pointer}
.__ec_btn:hover{background:#8d6b35}
.__ec_btn:disabled{background:#8b8672;color:#b5b09c;cursor:default}
.__ec_small{margin-top:8px;font-size:12px;opacity:.75}
.__ec_l{display:block;margin-top:8px;font-size:13px}
.__ec_in{display:block;width:100%;box-sizing:border-box;margin-top:3px;padding:6px;font:14px Georgia,serif;
  background:#f6f0de;border:1px solid #7a5c2e;border-radius:4px;color:#3b2a10}
.__ec_in.bad{outline:2px solid #a33}
textarea.__ec_in{resize:vertical;min-height:90px}
.__ec_kv{margin-top:8px}.__ec_kv b{display:block;font-size:12px;opacity:.8}
.__ec_kv code{display:block;font:15px monospace;background:rgba(0,0,0,.1);padding:5px 7px;border-radius:4px;user-select:all;word-break:break-all}
.__ec_warn{margin-top:10px;padding:8px;border:1px solid #a33;border-radius:5px;background:rgba(170,51,51,.1);font-size:13px}
#__ec_steps{list-style:none;margin:0;padding:0}
#__ec_steps li{padding:5px 0 5px 28px;position:relative;opacity:.45}
#__ec_steps li.active,#__ec_steps li.done,#__ec_steps li.fail{opacity:1}
#__ec_steps li::before{content:"○";position:absolute;left:4px}
#__ec_steps li.active::before{content:"";width:12px;height:12px;left:4px;top:9px;
  border:2px solid #7a5c2e;border-top-color:transparent;border-radius:50%;
  animation:__ec_spin .8s linear infinite}
#__ec_steps li.done::before{content:"✔";color:#3d7a2e}
#__ec_steps li.fail::before{content:"✖";color:#a33}
#__ec_stream{margin-top:8px;font-size:13px;max-height:110px;overflow:auto}
@keyframes __ec_spin{to{transform:rotate(360deg)}}
#__ec_ask{position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.7);
  display:flex;align-items:center;justify-content:center;font-family:Georgia,serif}
#__ec_askbox{width:min(92vw,460px);background:linear-gradient(#ece3cc,#dccfb0);
  border:2px solid #a33;border-radius:10px;overflow:hidden;color:#3b2a10;outline:none;
  box-shadow:0 10px 40px rgba(0,0,0,.6)}
#__ec_asktitle{background:linear-gradient(#a33,#822);color:#f3e8cd;text-align:center;
  font-weight:bold;font-size:20px;padding:14px}
#__ec_askbody{padding:18px 22px;font-size:15px;line-height:1.4}
#__ec_askbtns{display:flex;gap:10px;padding:0 22px 20px}
#__ec_askbtns .__ec_btn{flex:1}`;
    document.head.appendChild(s);
  }

  const $ = (id) => document.getElementById(id);
  const esc = (t) =>
    String(t).replace(
      /[&<>]/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c],
    );

  function showCrashScreen(error) {
    injectStyle();
    const old = $("__ec_overlay");
    if (old) old.remove();

    // Fatal errors show the custom message as the main text;
    // everything else uses the translated text for its type.
    const isFatal = error.type === "Fatal";
    const text =
      isFatal && error.custom
        ? error.custom
        : error_strings[error.type] || error_strings.default;
    const detail = isFatal
      ? String(error.original || "").split("\n")[0]
      : String(error.message).split("\n")[0];

    const overlay = document.createElement("div");
    overlay.id = "__ec_overlay";
    overlay.innerHTML = `
      <div id="__ec_box">
        <div id="__ec_title">${esc(error_strings.title)}</div>
        <div id="__ec_body">
          <div>${esc(text)}</div>
          ${detail ? `<div id="__ec_detail">${esc(detail)}</div>` : ""}
          <div style="margin-top:12px"><b>${esc(error_strings.ask)}</b></div>
          <div class="__ec_small">${esc(error_strings.minimal_note)}</div>
        </div>
        <div id="__ec_btns">
          <button class="__ec_btn" id="__ec_send">${esc(error_strings.btn_send)}</button>
          <button class="__ec_btn" id="__ec_reload">${esc(error_strings.btn_reload)}</button>
          <button class="__ec_btn" id="__ec_close">${esc(error_strings.btn_close)}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    prefetchReportUrl();
    $("__ec_close").onclick = () => {
      sendMinimal(error);
      overlay.remove();
    };
    $("__ec_reload").onclick = async () => {
      await Promise.race([
        sendMinimal(error),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
      location.reload();
    };
    $("__ec_send").onclick = () => showContactForm(error);

    try {
      OpSync.announce();
    } catch (e) {}
  }

  function showProgress() {
    $("__ec_title").textContent = error_strings.sending_title;
    const keys = Object.keys(error_strings.steps);
    $("__ec_body").innerHTML = `<ul id="__ec_steps">${keys
      .map((k) => `<li data-step="${k}">${esc(error_strings.steps[k])}</li>`)
      .join("")}</ul><div id="__ec_stream"></div>`;
    $("__ec_btns").innerHTML =
      `<button class="__ec_btn" id="__ec_close2" disabled>${esc(
        error_strings.btn_close,
      )}</button>`;
    $("__ec_close2").onclick = () => $("__ec_overlay")?.remove();
  }

  const setStep = (key, state) => {
    const li = document.querySelector(`#__ec_steps li[data-step="${key}"]`);
    if (li) li.className = state;
  };

  const streamLine = (msg) => {
    const el = $("__ec_stream");
    if (!el) return;
    const d = document.createElement("div");
    d.textContent = msg;
    el.appendChild(d);
    el.scrollTop = el.scrollHeight;
  };

  // ---------------------------------------------------------------------------
  // OPPONENT SYNC
  // A crashed client sends op_error with { eid, state }. The opponent compares
  // that state with its own game and answers op_error_state { eid, state,
  // diverged }. Only when BOTH sides see a really different game is the
  // crashed player asked (always asked, with an activation delay) whether to
  // call a soft lock. Nothing here ever fires a soft lock by itself.
  // ---------------------------------------------------------------------------
  const OpSync = {
    cfg: {
      activationMs: 7000, // buttons are dead for this long
      checks: 3, // desync must be confirmed by this many checks in a row (both sides)
      recheckMs: 2500, // pause between two checks
      guardMs: 600, // and a click right after they wake up is still ignored
      cooldownMs: 60000, // after an answer, do not ask again for this long
      pendingMs: 10000, // how long ONE check waits for the opponent's answer
      scanMinMs: 150000,
      scanMaxMs: 270000,
      quietMs: 15000,
      moveMaxMs: 180000,
      scanRetryMs: 15000,
      softDiffs: 2, // soft difference groups needed to count as diverged (hand size is ignored: it is synced on play)
    },
    pending: null, // { eid, at, n } the crash we announced, n = current check (0-based)
    recheckTimer: null,
    askedAt: 0,
    dlg: null, // { close() }
    ignored: false,

    _num(f) {
      try {
        const v = f();
        return Number.isFinite(v)
          ? Math.max(-1, Math.min(999, Math.trunc(v)))
          : -1;
      } catch (_) {
        return -1;
      }
    },

    // everything below is a plain number / "me" | "op" | "?"; -1 = unreadable
    snapshot() {
      const n = (f) => OpSync._num(f);
      return {
        round: n(() => game.roundCount),
        rounds: n(() => game.roundHistoryResults.length),
        turn: SoftLock.whoseTurn(),
        myPassed: n(() => (player_me.passed ? 1 : 0)),
        opPassed: n(() => (player_op.passed ? 1 : 0)),
        myHand: n(() => player_me.hand.cards.length),
        opHand: n(() => player_op.hand.cards.length),
        board: n(() => board.row.reduce((c, r) => c + r.cards.length, 0)),
        myHealth: n(() => player_me.health),
        opHealth: n(() => player_op.health),
        myTotal: n(() => player_me.total),
        opTotal: n(() => player_op.total),
        myDeck: n(() => player_me.deck.cards.length),
        opDeck: n(() => player_op.deck.cards.length),
      };
    },

    // a = my snapshot, b = the opponent's (mirrored: its "me" is my "op")
    compare(a, b) {
      const hard = [];
      const soft = [];
      if (!a || !b) return { diverged: false, hard, soft };
      const ok = (x) => Number.isInteger(x) && x >= 0;
      const differ = (x, y) => ok(x) && ok(y) && x !== y;

      if (differ(a.round, b.round)) hard.push("round");
      if (differ(a.rounds, b.rounds)) hard.push("finishedRounds");
      // both think it is their own turn / both think it is the other's turn
      if (
        ok(a.round) &&
        ok(b.round) &&
        a.round > 0 &&
        b.round > 0 &&
        a.turn !== "?" &&
        a.turn === b.turn
      )
        hard.push("turn");

      if (differ(a.myPassed, b.opPassed) || differ(a.opPassed, b.myPassed))
        soft.push("passed");
      // hand sizes are NOT compared: they can differ for a moment and are
      // synced by the clients when the card is played
      if (differ(a.myTotal, b.opTotal) || differ(a.opTotal, b.myTotal))
        hard.push("score");
      if (differ(a.board, b.board)) soft.push("board");
      if (differ(a.myDeck, b.opDeck) || differ(a.opDeck, b.myDeck))
        soft.push("deck");
      if (differ(a.myHealth, b.opHealth) || differ(a.opHealth, b.myHealth))
        soft.push("health");

      return {
        diverged: hard.length > 0 || soft.length >= this.cfg.softDiffs,
        hard,
        soft,
      };
    },

    _send(obj) {
      comp_and_send(socket, JSON.stringify(obj));
    },

    quiet() {
      const now = Date.now();
      const { quietMs, moveMaxMs } = this.cfg;
      if (SoftLock.moveStartedAt && now - SoftLock.moveStartedAt < moveMaxMs)
        return false;
      const last = Math.max(
        SoftLock.lastChange,
        SoftLock.lastInbound,
        SoftLock.lastOutGame,
      );
      return now - last >= quietMs;
    },

    scan() {
      if (!SoftLock.cfg.inGame()) {
        this.ignored = false;
        return true;
      }
      if (
        this.pending?.scan &&
        Date.now() - this.pending.at > this.cfg.pendingMs
      )
        this.pending = null;
      if (this.ignored || this.pending || this.dlg || SoftLock.fired)
        return false;
      if (document.hidden || socket?.idle || !this.quiet()) return false;
      this.pending = { eid: randomEid(), at: Date.now(), n: 0, scan: true };
      this._sendCheck();
      return true;
    },

    scheduleScan(delay) {
      const { scanMinMs, scanMaxMs, scanRetryMs } = this.cfg;
      const wait = delay ?? scanMinMs + Math.random() * (scanMaxMs - scanMinMs);
      setTimeout(() => {
        let done = true;
        try {
          done = this.scan();
        } catch (_) {}
        this.scheduleScan(done ? undefined : scanRetryMs);
      }, wait);
    },

    // called when OUR crash window opens: starts check 1 of `cfg.checks`
    announce() {
      clearTimeout(this.recheckTimer);
      this.pending = { eid: randomEid(), at: Date.now(), n: 0 };
      this._sendCheck();
    },

    _sendCheck() {
      const p = this.pending;
      if (!p) return;
      p.at = Date.now();
      let state = null;
      try {
        state = this.snapshot(); // always a fresh snapshot
      } catch (_) {}
      this._send(
        state
          ? { type: p.scan ? "op_scan" : "op_error", eid: p.eid, n: p.n, state }
          : { type: p.scan ? "op_scan" : "op_error" },
      );
    },

    // the OPPONENT crashed: tell them whether our game looks different
    onOpError(data, replyType = "op_error_state") {
      if (!data || typeof data.eid !== "string" || !data.state) return; // legacy bare op_error
      if (replyType === "op_scan_state" && !this.quiet()) {
        console.log("[OPSCAN] received, not answering", {
          secondsSinceBoardChange: (Date.now() - SoftLock.lastChange) / 1000,
          secondsSinceMoveStarted: SoftLock.moveStartedAt
            ? (Date.now() - SoftLock.moveStartedAt) / 1000
            : null,
        });
        return;
      }
      const mine = this.snapshot();
      const res = this.compare(mine, data.state);
      try {
        pushLog("warn", [
          "[OpSync] opponent crashed, diverged=" + res.diverged,
          res.hard.join(",") + "|" + res.soft.join(","),
        ]);
      } catch (_) {}
      this._send({
        type: replyType,
        eid: data.eid,
        n: Number.isInteger(data.n) ? data.n : 0,
        state: mine,
        diverged: res.diverged,
      });
    },

    // WE crashed and the opponent answered one check
    onOpErrorState(data) {
      const p = this.pending;
      if (!p || !data || data.eid !== p.eid || !data.state) return;
      if ((Number.isInteger(data.n) ? data.n : 0) !== p.n) return; // stale answer
      if (Date.now() - p.at > this.cfg.pendingMs) return;
      if (p.scan && !this.quiet()) {
        this.pending = null;
        return;
      }
      const res = this.compare(this.snapshot(), data.state);
      const both = res.diverged && data.diverged === true;
      try {
        pushLog("warn", [
          "[OpSync] check " +
            (p.n + 1) +
            "/" +
            this.cfg.checks +
            ": my view diverged=" +
            res.diverged +
            ", opponent's view diverged=" +
            (data.diverged === true),
          res.hard.join(",") + "|" + res.soft.join(","),
        ]);
      } catch (_) {}
      if (!both) {
        // one clean check is enough to drop the suspicion: it was a short glitch
        this.pending = null;
        return;
      }
      if (p.n + 1 < this.cfg.checks) {
        p.n++;
        clearTimeout(this.recheckTimer);
        this.recheckTimer = setTimeout(
          () => this._sendCheck(),
          this.cfg.recheckMs,
        );
        return;
      }
      this.pending = null;
      this.ask({ ...res, scan: p.scan });
    },

    cancel() {
      this.pending = null;
      clearTimeout(this.recheckTimer);
      if (this.dlg) this.dlg.close();
    },

    ask(res) {
      if (this.dlg || SoftLock.fired) return false;
      if (this.askedAt && Date.now() - this.askedAt < this.cfg.cooldownMs)
        return false;
      whenBodyReady(() => this._dialog(res || { hard: [], soft: [] }));
      return true;
    },

    _dialog(res) {
      if (this.dlg) return;
      injectStyle();
      const t = error_strings.opsync;
      const diff = res.hard.concat(res.soft).join(", ");
      const overlay = document.createElement("div");
      overlay.id = "__ec_ask";
      overlay.innerHTML = `
        <div id="__ec_askbox" tabindex="-1" role="alertdialog" aria-modal="true">
          <div id="__ec_asktitle">${esc(t.title)}</div>
          <div id="__ec_askbody">
            <div>${esc(res.scan ? t.text_scan || t.text : t.text)}</div>
            ${diff ? `<div class="__ec_small">${esc(String(t.diff).replace("%s", diff))}</div>` : ""}
            <div style="margin-top:12px"><b>${esc(t.ask)}</b></div>
          </div>
          <div id="__ec_askbtns">
            <button class="__ec_btn" id="__ec_ask_keep" disabled></button>
            <button class="__ec_btn" id="__ec_ask_lock" disabled></button>
          </div>
        </div>`;
      document.body.appendChild(overlay);
      const keep = $("__ec_ask_keep");
      const lock = $("__ec_ask_lock");
      const box = $("__ec_askbox");
      try {
        box.focus(); // never a button, so Enter / Space cannot activate one
      } catch (_) {}

      const startedAt = Date.now();
      let armedAt = 0; // when the buttons woke up
      let done = false;
      let tick = null;
      const label = (btn, text, left) => {
        btn.textContent =
          left > 0
            ? text + " (" + String(t.wait).replace("%s", left) + ")"
            : text;
      };
      const paint = () => {
        const left = Math.max(
          0,
          Math.ceil((this.cfg.activationMs - (Date.now() - startedAt)) / 1000),
        );
        label(keep, t.btn_keep, left);
        label(lock, t.btn_softlock, left);
        if (left === 0 && !armedAt) {
          armedAt = Date.now();
          keep.disabled = lock.disabled = false;
          clearInterval(tick);
        }
      };
      paint();
      tick = setInterval(paint, 250);
      setTimeout(paint, this.cfg.activationMs + 5); // wake up exactly on time
      const swallow = (ev) => {
        if (done) return;
        if (
          armedAt &&
          ["Enter", " ", "Spacebar", "Escape"].indexOf(ev.key) === -1
        )
          return;
        // before the buttons wake up every key is blocked; afterwards only the
        // ones that could trigger something by accident (never a hidden default)
        ev.preventDefault();
        ev.stopPropagation();
      };
      document.addEventListener("keydown", swallow, true);
      document.addEventListener("keyup", swallow, true);

      const close = () => {
        if (done) return;
        done = true;
        clearInterval(tick);
        document.removeEventListener("keydown", swallow, true);
        document.removeEventListener("keyup", swallow, true);
        overlay.remove();
        this.dlg = null;
      };
      this.dlg = { close, scan: !!res.scan };

      const click = (fn) => (ev) => {
        if (done || !armedAt || keep.disabled) return;
        if (Date.now() - armedAt < this.cfg.guardMs) return; // click that was already on its way
        if (ev && ev.isTrusted === false && !OpSync._testing) return;
        this.askedAt = Date.now();
        close();
        fn();
      };
      keep.onclick = click(() => {
        if (res.scan) this.ignored = true;
        try {
          pushLog("warn", ["[OpSync] player chose to keep playing"]);
        } catch (_) {}
      });
      lock.onclick = click(() => {
        SoftLock.fired = true; // the automatic detector must not send a second one
        SoftLock.clearSuspicion();
        console.error(
          "[SoftLock] player confirmed soft lock after opponent sync",
        );
        try {
          Promise.resolve(gamesoftlock()).catch((e) =>
            orig.error("[OpSync] gamesoftlock failed", e),
          );
        } catch (e) {
          orig.error("[OpSync] gamesoftlock failed", e);
        }
      });
    },
  };

  function randomEid() {
    const a = "abcdefghjkmnpqrstuvwxyz23456789";
    let r = "";
    for (let i = 0; i < 10; i++) r += a[Math.floor(Math.random() * a.length)];
    return r;
  }

  ErrorCatcher.opSync = OpSync;
  OpSync.scheduleScan();
  window.OpSync = OpSync;

  // ---------------------------------------------------------------------------
  // REPORT
  // ---------------------------------------------------------------------------
  const blobToBase64 = (blob) =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(",")[1] || "");
      r.onerror = () => reject(r.error || new Error("FileReader failed"));
      r.readAsDataURL(blob);
    });

  const nextFrame = () =>
    new Promise((res) =>
      requestAnimationFrame(() => requestAnimationFrame(res)),
    );

  async function takeScreenshot() {
    const overlay = $("__ec_overlay");
    try {
      if (typeof GwentScreenshot === "undefined")
        throw new Error("GwentScreenshot is not available");
      // hide our own overlay so it is not part of the screenshot
      if (overlay) overlay.style.visibility = "hidden";
      await nextFrame();
      const result = await GwentScreenshot.capture();
      const blob =
        result instanceof Blob
          ? result
          : result?.blob instanceof Blob
            ? result.blob
            : null;
      if (!blob) throw new Error("capture() did not return a Blob");
      const content = await blobToBase64(blob);
      return { attached: true, mime: blob.type || "image/png", content };
    } catch (e) {
      return { attached: false, error: String(e?.message || e) };
    } finally {
      if (overlay) overlay.style.visibility = "";
    }
  }

  // Report layout:
  //   <copy of the logs from before the error>
  //   // error
  //   <logs that happened after it, if the client kept running>
  function buildReportLogs(error) {
    const meta = errorMeta.get(error);
    if (!meta) return [...logBuffer];

    const marker = {
      seq: meta.seq,
      level: "marker",
      text: "// error",
      time: error?.time || new Date().toISOString(),
    };
    return [...meta.before, marker, ...meta.after];
  }

  function readLogs(error) {
    try {
      const json = JSON.stringify(buildReportLogs(error));
      const bytes = new TextEncoder().encode(json);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000)
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { attached: true, content: btoa(bin) };
    } catch (e) {
      return { attached: false, error: String(e?.message || e) };
    }
  }

  // ---- one-time report url. Prefetched when the crash window opens so that
  // "Close" / "Reload" can still send the minimal report without waiting. ----
  let urlCache = null;
  async function fetchReportUrl() {
    const initRes = await fetch(REPORT_INIT_URL, { method: "POST" });
    if (!initRes.ok) throw new Error("HTTP " + initRes.status);
    const initText = await initRes.text();
    let url;
    try {
      const j = JSON.parse(initText);
      url = typeof j === "string" ? j : j.url;
    } catch (_) {
      url = initText.trim();
    }
    if (!url) throw new Error("Server did not return a URL");
    return url;
  }
  function prefetchReportUrl() {
    if (urlCache && Date.now() - urlCache.at < 80000) return;
    urlCache = { at: Date.now(), p: fetchReportUrl() };
    urlCache.p.catch(() => {});
  }
  function takeReportUrl() {
    // tokens are one-time, the cache is emptied on use (server ttl is 2 min)
    if (!urlCache || Date.now() - urlCache.at >= 80000) prefetchReportUrl();
    const p = urlCache.p;
    urlCache = null;
    return p;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const prettyId = (id) =>
    String(id).replace(/^(.{4})(.{4})(.{4})$/, "$1-$2-$3");

  // ---- minimal report: error message + source + browser capabilities only ----
  const minimalDone = new WeakSet();
  let fullSent = false;
  async function sendMinimal(error) {
    if (fullSent || minimalDone.has(error)) return;
    minimalDone.add(error);
    try {
      const url = await takeReportUrl();
      const env = typeof BREnv !== "undefined" ? BREnv.collectSync() : {};
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive: true, // survives location.reload()
        body: JSON.stringify({
          mode: "minimal",
          error: {
            type: error.type,
            message: error.message,
            source: error.source,
            line: error.line,
            column: error.column,
            time: error.time,
          },
          browser: env.browser
            ? { browser: env.browser, features: env.features }
            : null,
        }),
      }).catch(() => {});
    } catch (e) {
      orig.warn("[ErrorCatcher] minimal report failed", e);
    }
  }

  // ---- message + optional contact form ----
  // opts.custom: opened by submitCustomBugReport() (no crash), the message is required
  function showContactForm(error, opts = {}) {
    const custom = !!opts.custom;
    $("__ec_title").textContent = custom
      ? error_strings.custom_title
      : error_strings.contact_title;
    $("__ec_body").innerHTML = `
      ${custom ? `<div>${esc(error_strings.custom_intro)}</div>` : ""}
      <label class="__ec_l">${esc(custom ? error_strings.message_label_required : error_strings.message_label)}
        <textarea id="__ec_msg" class="__ec_in" rows="5" maxlength="${MAX_PLAYER_MESSAGE}" spellcheck="true" placeholder="${esc(error_strings.message_placeholder).replace(/"/g, "&quot;")}"></textarea></label>
      <div class="__ec_small" id="__ec_msgerr" style="color:#a33" hidden></div>
      <div style="margin-top:12px">${esc(error_strings.contact_intro)}</div>
      <label class="__ec_l">${esc(error_strings.contact_label)}
        <input id="__ec_contact" class="__ec_in" type="text" maxlength="150" autocomplete="off" spellcheck="false"></label>
      <label class="__ec_l"><input id="__ec_inc_browser" type="checkbox" checked> ${esc(error_strings.include_browser)}</label>
      <div class="__ec_small">${esc(error_strings.contact_hint)}</div>`;
    $("__ec_btns").innerHTML = `
      <button class="__ec_btn" id="__ec_go">${esc(error_strings.btn_continue)}</button>
      <button class="__ec_btn" id="__ec_close3">${esc(error_strings.btn_close)}</button>`;
    $("__ec_close3").onclick = () => {
      if (!custom) sendMinimal(error);
      $("__ec_overlay")?.remove();
    };
    $("__ec_go").onclick = () => {
      const msgEl = $("__ec_msg");
      const message = msgEl.value.trim().slice(0, MAX_PLAYER_MESSAGE);
      if (custom && !message) {
        msgEl.classList.add("bad");
        const er = $("__ec_msgerr");
        er.textContent = error_strings.invalid_field;
        er.hidden = false;
        msgEl.focus();
        return;
      }
      sendReport(error, {
        contact: $("__ec_contact").value.trim(),
        message,
        includeBrowser: $("__ec_inc_browser").checked,
        custom,
      });
    };
  }

  // Popup for a player-written report, no error needed:   submitCustomBugReport()
  // Returns false if another error/report window is already open.
  function submitCustomBugReport() {
    if ($("__ec_overlay")) return false;
    const error = {
      type: "Custom",
      message: "Player submitted a custom bug report",
      source: "manual",
      line: 0,
      column: 0,
      time: new Date().toISOString(),
    };
    whenBodyReady(() => {
      if ($("__ec_overlay")) return;
      injectStyle();
      const overlay = document.createElement("div");
      overlay.id = "__ec_overlay";
      overlay.innerHTML = `<div id="__ec_box"><div id="__ec_title"></div><div id="__ec_body"></div><div id="__ec_btns"></div></div>`;
      document.body.appendChild(overlay);
      prefetchReportUrl();
      showContactForm(error, { custom: true });
      $("__ec_msg")?.focus();
    });
    return true;
  }

  // ---- full report ----
  async function sendReport(error, opts = {}) {
    showProgress();
    if (!opts.custom) fullSent = true; // custom reports must not block the automatic minimal reports
    let failed = null;
    const result = {};
    const contact = opts.contact || ""; // one string, the server works out what it is
    try {
      // 1. screenshot
      setStep("screenshot", "active");
      const screenshot = await takeScreenshot();
      setStep("screenshot", screenshot.attached ? "done" : "fail");

      // 2. browser capabilities + essential game variables
      setStep("browser", "active");
      let env = null;
      if (opts.includeBrowser !== false && typeof BREnv !== "undefined")
        env = await BREnv.collect().catch(() => null);
      setStep("browser", "done");

      // 3. logs (give the post-error lines a moment to arrive)
      setStep("logs", "active");
      const meta = errorMeta.get(error);
      if (meta && Date.now() < meta.until) await sleep(900);
      const logs = readLogs(error);
      setStep("logs", logs.attached ? "done" : "fail");

      // replay is optional: it must never block or fail the report
      let replay = null;
      try {
        const html = await Promise.race([
          window.GwentReplay?.reportFile?.(),
          sleep(8000),
        ]);
        if (html && html.length <= 6 * 1048576) replay = { content: html };
      } catch (e) {
        orig.warn("[ErrorCatcher] replay not attached", e);
      }

      // 4. ask the server where to send the report
      setStep("connect", "active");
      let url;
      try {
        url = await takeReportUrl();
      } catch (_) {
        url = await fetchReportUrl(); // prefetched token was missing / expired
      }
      setStep("connect", "done");

      // 5. send
      setStep("send", "active");
      let player_data = null;
      try {
        player_data = {
          op_player: { me_id: playerId ?? null, me_flag: country ?? null },
          names: players ?? null,
          lang: lang_hash ?? lang ?? null,
        };
      } catch (_) {}
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "full",
          custom: !!opts.custom,
          player_message: String(opts.message || "").slice(
            0,
            MAX_PLAYER_MESSAGE,
          ), // -> playersays.txt on discord
          logs,
          screenshot,
          replay,
          error,
          player_data,
          browser: env
            ? {
                browser: env.browser,
                features: env.features,
                extras: env.extras,
              }
            : null,
          game_vars: env ? env.game : null,
          contact,
        }),
      });
      if (!res.ok || !res.body) throw new Error("HTTP " + res.status);
      setStep("send", "done");

      // 6. read the streamed response until STOP ("@@key=value" lines are data, not text)
      setStep("response", "active");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let stopped = false;
      const handle = (line) => {
        if (line === "STOP") return (stopped = true);
        const m = /^@@(\w+)=(.*)$/.exec(line);
        if (m) result[m[1]] = m[2];
        else streamLine(line);
      };
      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const raw of lines) {
          const line = raw.trim();
          if (!line) continue;
          handle(line);
          if (stopped) break;
        }
      }
      if (!stopped && buf.trim()) handle(buf.trim());
      try {
        reader.cancel();
      } catch (_) {}
      setStep("response", "done");
      streamLine(error_strings.done);
    } catch (e) {
      failed = e;
      const active = document.querySelector("#__ec_steps li.active");
      if (active) active.className = "fail";
      streamLine(error_strings.failed + String(e?.message || e));
      orig.error("[ErrorCatcher] report failed", e);
    } finally {
      const b = $("__ec_close2");
      if (b) b.disabled = false;
    }
    if (!failed && result.id) showResult(result, contact.length > 0);
    return !failed;
  }

  // ---- result screen + downloadable report file ----
  function showResult(result, hasContact) {
    $("__ec_title").textContent = error_strings.result_title;
    $("__ec_body").innerHTML = `
      <div class="__ec_kv"><b>${esc(error_strings.result_id)}</b><code>${esc(prettyId(result.id))}</code></div>
      <div class="__ec_kv"><b>${esc(error_strings.result_password)}</b><code>${esc(result.pw || "")}</code></div>
      <div class="__ec_small">${esc(error_strings.result_keep)}</div>
      <div class="__ec_kv">${esc(error_strings.result_where)}</div>
      ${hasContact ? `<div class="__ec_warn">${esc(error_strings.contact_warning.replace("%s", prettyId(result.id)))}</div>` : ""}`;
    $("__ec_btns").innerHTML = `
      <button class="__ec_btn" id="__ec_dl">${esc(error_strings.btn_download)}</button>
      <button class="__ec_btn" id="__ec_close4">${esc(error_strings.btn_close)}</button>`;
    $("__ec_dl").onclick = () => downloadReportFile(result);
    $("__ec_close4").onclick = () => $("__ec_overlay")?.remove();
    saveReport(result); // for the in-game report menu
    downloadReportFile(result); // once automatically, the button is there if the browser blocked it
  }

  function _reportFilePage(D) {
    const $ = (i) => document.getElementById(i);
    const enc = new TextEncoder(),
      dec = new TextDecoder();
    const get = (base, rel) =>
      fetch(base.replace(/\/+$/, "") + "/" + rel + "?_=" + Date.now(), {
        cache: "no-store",
      });
    async function decrypt(txt) {
      const bytes = decodeToBytes(txt);
      const base = await crypto.subtle.importKey(
        "raw",
        enc.encode(D.pw),
        "PBKDF2",
        false,
        ["deriveKey"],
      );
      const key = await crypto.subtle.deriveKey(
        {
          name: "PBKDF2",
          salt: bytes.slice(1, 17),
          iterations: 200000,
          hash: "SHA-256",
        },
        base,
        { name: "AES-GCM", length: 256 },
        false,
        ["decrypt"],
      );
      return dec.decode(
        await crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv: bytes.slice(17, 29),
            additionalData: enc.encode(D.id),
          },
          key,
          bytes.slice(29),
        ),
      );
    }
    async function check() {
      const out = $("out"),
        msg = $("msg");
      out.textContent = D.s.checking;
      msg.textContent = "";
      let nothing = false;
      for (const m of D.mirrors) {
        try {
          const r = await get(m, "responses/" + D.id + ".json");
          if (r.status === 404) {
            nothing = true;
            continue;
          }
          if (!r.ok) continue;
          const st = await r.json();
          let text = "";
          if (
            typeof st.message === "string" &&
            /^messages\/[0-9A-F]{12}\.txt$/.test(st.message)
          ) {
            const mr = await get(m, st.message);
            if (!mr.ok) continue; // message not on this mirror yet, try the next one
            try {
              text = D.s.message + ":\n" + (await decrypt(await mr.text()));
            } catch (e) {
              text = D.s.wrong;
            }
          }
          out.textContent = [
            D.s.state + ": " + st.state,
            D.s.accepted +
              ": " +
              (st.accepted === null ? "?" : st.accepted ? "yes" : "no"),
            D.s.tags + ": " + ((st.tags || []).join(", ") || "-"),
          ].join("\n");
          msg.textContent = text;
          return;
        } catch (e) {
          /* network error: next mirror */
        }
      }
      out.textContent = nothing ? D.s.nothing : D.s.unreachable;
    }
    D.mirrors.forEach((m) => {
      const row = document.createElement("div");
      const code = document.createElement("code");
      code.textContent = m;
      row.append(code);
      if (/\.invalid(\/|$)/.test(m)) {
        const n = document.createElement("small");
        n.textContent = D.s.placeholder;
        row.append(n);
      }
      $("mirrors").append(row);
    });
    $("check").onclick = check;
  }

  function buildReportFileHtml(result) {
    const s = error_strings.dl;
    const D = {
      id: result.id,
      pw: result.pw,
      created: result.created,
      mirrors: [result.mirror1, result.mirror2].filter(Boolean),
      s,
    };
    const data = JSON.stringify(D).replace(/</g, "\\u003c");
    const dlWarn = s.warning.replace("%s", prettyId(result.id));
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(s.title)} ${esc(prettyId(result.id))}</title>
<style>body{font:15px Georgia,serif;max-width:640px;margin:2em auto;padding:0 1em;background:#1d1a14;color:#ece3cc}
code{display:block;background:#0006;padding:6px 8px;border-radius:4px;margin:4px 0;word-break:break-all;user-select:all}
button{font:inherit;margin:4px 0;padding:6px 10px;background:#7a5c2e;color:#f3e8cd;border:1px solid #5a4220;border-radius:5px;cursor:pointer}
.m{margin:8px 0}.w{margin-top:1.2em;padding:8px;border:1px solid #a33;border-radius:5px}pre{white-space:pre-wrap}</style></head><body>
<h1>${esc(s.title)}</h1><p>${esc(s.intro)}</p>
<b>${esc(s.id)}</b><code>${esc(prettyId(result.id))}</code>
<b>${esc(s.password)}</b><code>${esc(result.pw || "")}</code>
<h3>${esc(s.mirrors)}</h3><div id="mirrors"></div><button id="check">${esc(s.check)}</button><pre id="out"></pre><pre id="msg"></pre>
<div class="w">${esc(dlWarn)}</div>
<script>${BRCodec.decoderSource()}
(${_reportFilePage.toString()})(${data});</script></body></html>`;
  }

  function downloadReportFile(result) {
    try {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([buildReportFileHtml(result)], { type: "text/html" }),
      );
      a.download = `gwent-bugreport-${result.id}.html`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) {
      orig.error("[ErrorCatcher] could not build the report file", e);
    }
  }

  // ---- saved reports: lets an in-game menu list "my reports" and check for answers ----
  const SAVED_KEY = "gwent_bug_reports";
  function savedReports() {
    try {
      const l = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]");
      return Array.isArray(l) ? l : [];
    } catch (_) {
      return [];
    }
  }
  function saveReport(result) {
    try {
      const entry = {
        id: result.id,
        pw: result.pw,
        created: result.created,
        mirrors:
          result.mirrors || [result.mirror1, result.mirror2].filter(Boolean),
      };
      const l = savedReports().filter((x) => x.id !== entry.id);
      l.unshift(entry);
      localStorage.setItem(SAVED_KEY, JSON.stringify(l.slice(0, 20)));
    } catch (_) {}
  }
  async function decryptMessage(txt, id, pw) {
    const enc = new TextEncoder();
    const bytes = BRCodec.decodeToBytes(txt);
    const base = await crypto.subtle.importKey(
      "raw",
      enc.encode(pw),
      "PBKDF2",
      false,
      ["deriveKey"],
    );
    const key = await crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: bytes.slice(1, 17),
        iterations: 200000,
        hash: "SHA-256",
      },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );
    const pt = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: bytes.slice(17, 29),
        additionalData: enc.encode(id),
      },
      key,
      bytes.slice(29),
    );
    return new TextDecoder().decode(pt);
  }
  // checkReport("606C-7BCA-0ABC")  or  checkReport(entry)
  //  -> { found:true, status, message, mirror } | { found:false, nothing:true (no answer yet) | false (mirrors unreachable) }
  async function checkReport(which) {
    const e =
      typeof which === "string"
        ? savedReports().find(
            (x) => x.id === which.replace(/-/g, "").toUpperCase(),
          )
        : which;
    if (!e) throw new Error("unknown report");
    let nothing = false;
    for (const m of e.mirrors) {
      try {
        const base = m.replace(/\/+$/, "");
        const r = await fetch(
          `${base}/responses/${e.id}.json?_=${Date.now()}`,
          { cache: "no-store" },
        );
        if (r.status === 404) {
          nothing = true;
          continue;
        }
        if (!r.ok) continue;
        const status = await r.json();
        let message = null;
        if (
          typeof status.message === "string" &&
          /^messages\/[0-9A-F]{12}\.txt$/.test(status.message)
        ) {
          const mr = await fetch(`${base}/${status.message}?_=${Date.now()}`, {
            cache: "no-store",
          });
          if (!mr.ok) continue;
          try {
            message = await decryptMessage(await mr.text(), e.id, e.pw);
          } catch (_) {
            status.decryptFailed = true;
          }
        }
        return { found: true, status, message, mirror: m };
      } catch (_) {
        /* next mirror */
      }
    }
    return { found: false, nothing };
  }
  // where answers live: the server tells us (/api/bug-report/version), else reuse a saved report's mirrors
  async function bugMirrors() {
    try {
      const init = String(REPORT_INIT_URL);
      const u = /\/init\/?$/.test(init)
        ? init.replace(/\/init\/?$/, "/version")
        : new URL(init, location.href).origin + "/api/bug-report/version";
      const r = await fetch(u, { cache: "no-store" });
      if (r.ok) {
        const j = await r.json();
        const m = (Array.isArray(j.mirrors) ? j.mirrors : []).filter(
          (x) => typeof x === "string" && /^https:\/\//.test(x),
        );
        if (m.length) return m;
      }
    } catch (_) {}
    const s = savedReports().find((x) => x.mirrors && x.mirrors.length);
    return s ? s.mirrors.slice() : [];
  }
  // addReport("697E-3D81-5B55", "MF3F-5D05-8N37-P8FW-BQ5V") -> saved entry. Throws Error with .code:
  // "bad_id" | "bad_pw" | "no_mirrors"
  async function addReport(id, pw) {
    const fail = (code) => Object.assign(new Error(code), { code });
    id = String(id || "")
      .replace(/[\s-]/g, "")
      .toUpperCase();
    if (!/^[0-9A-F]{12}$/.test(id)) throw fail("bad_id");
    let p = String(pw || "")
      .replace(/[\s-]/g, "")
      .toUpperCase();
    if (!p) throw fail("bad_pw");
    if (p.length === 20) p = p.replace(/(.{4})(?=.)/g, "$1-"); // same shape as generated passwords
    const old = savedReports().find((x) => x.id === id);
    const mirrors =
      old && old.mirrors && old.mirrors.length
        ? old.mirrors
        : await bugMirrors();
    if (!mirrors.length) throw fail("no_mirrors");
    saveReport({ id, pw: p, created: (old && old.created) || null, mirrors });
    return savedReports().find((x) => x.id === id);
  }
  ErrorCatcher.addReport = addReport;
  ErrorCatcher.savedReports = savedReports; // [{id, pw, created, mirrors}] newest first
  ErrorCatcher.checkReport = checkReport;
  ErrorCatcher.forgetReport = (id) => {
    try {
      localStorage.setItem(
        SAVED_KEY,
        JSON.stringify(savedReports().filter((x) => x.id !== id)),
      );
    } catch (_) {}
  };
  ErrorCatcher.sendReport = sendReport;
  ErrorCatcher.submitCustomBugReport = submitCustomBugReport;
  window.submitCustomBugReport = submitCustomBugReport; // global: submitCustomBugReport()

  console.log("[ErrorCatcher] Global error monitoring enabled.");
})();

async function errorcatchsayhi() {
  return "HELLO";
}
function this_makes_error() {
  return error();
}
function showopponenterrored() {
  warn_screen(
    getTranslation("ui_error_strings.xx.cnt"),
    "alert",
    getTranslation("ui_error_strings.xx.tits"),
  );
}

async function gamesoftlock() {
  try {
    comp_and_send(
      socket,
      JSON.stringify({
        type: "headlesschicken__softlock",
      }),
    );
  } catch (e) {}
}
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BRCodec = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const DEFAULT_SEED = "gwent-br-v1";

  function _tables(seed) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const rnd = () => {
      h = (h + 0x6d2b79f5) >>> 0;
      let t = h;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const perm = new Uint16Array(16384);
    for (let i = 0; i < 16384; i++) perm[i] = i;
    for (let i = 16383; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = perm[i];
      perm[i] = perm[j];
      perm[j] = t;
    }
    const inv = new Uint16Array(16384);
    for (let i = 0; i < 16384; i++) inv[perm[i]] = i;
    const ks = (n) => {
      const o = new Uint8Array(n);
      for (let i = 0; i < n; i++) o[i] = Math.floor(rnd() * 256);
      return o;
    };
    return { perm, inv, ks };
  }

  function decodeToBytes(str, seed) {
    str = String(str).replace(/\s+/g, "");
    if (str.length < 2) throw new Error("codec: too short");
    const pad = str.charCodeAt(0) - 0x3041;
    const sum0 = str.charCodeAt(1) - 0x30a1;
    if (pad < 0 || pad > 13 || sum0 < 0 || sum0 > 85)
      throw new Error("codec: bad header");
    const t = _tables(seed || DEFAULT_SEED);
    const totalBits = (str.length - 2) * 14 - pad;
    if (totalBits < 0 || totalBits % 8) throw new Error("codec: bad length");
    const n = totalBits / 8;
    const raw = new Uint8Array(n);
    let acc = 0,
      nbits = 0,
      oi = 0,
      sum = 0;
    for (let i = 2; i < str.length; i++) {
      const c = str.charCodeAt(i) - 0x4e00;
      if (c < 0 || c >= 16384) throw new Error("codec: bad symbol");
      acc = (acc << 14) | t.inv[c];
      nbits += 14;
      while (nbits >= 8 && oi < n) {
        nbits -= 8;
        const b = (acc >>> nbits) & 255;
        acc &= (1 << nbits) - 1;
        raw[oi++] = b;
        sum = (sum * 31 + b) % 86;
      }
    }
    if (sum !== sum0) throw new Error("codec: checksum mismatch");
    const ks = t.ks(n);
    for (let i = 0; i < n; i++) raw[i] ^= ks[i];
    return raw;
  }

  function encodeBytes(bytes, seed) {
    const t = _tables(seed || DEFAULT_SEED);
    const ks = t.ks(bytes.length);
    const out = [];
    let acc = 0,
      nbits = 0,
      sum = 0;
    for (let i = 0; i < bytes.length; i++) {
      const b = (bytes[i] ^ ks[i]) & 255;
      sum = (sum * 31 + b) % 86;
      acc = (acc << 8) | b;
      nbits += 8;
      while (nbits >= 14) {
        nbits -= 14;
        out.push(0x4e00 + t.perm[(acc >>> nbits) & 16383]);
        acc &= (1 << nbits) - 1;
      }
    }
    let pad = 0;
    if (nbits > 0) {
      pad = 14 - nbits;
      out.push(0x4e00 + t.perm[(acc << pad) & 16383]);
    }
    let s = String.fromCharCode(0x3041 + pad, 0x30a1 + sum);
    for (let i = 0; i < out.length; i += 8192)
      s += String.fromCharCode.apply(null, out.slice(i, i + 8192));
    return s;
  }

  const encodeText = (text, seed) =>
    encodeBytes(new TextEncoder().encode(String(text)), seed);
  const decodeText = (str, seed) =>
    new TextDecoder().decode(decodeToBytes(str, seed));

  // JS source of the decoder, for embedding in standalone HTML
  const decoderSource = () =>
    "const DEFAULT_SEED=" +
    JSON.stringify(DEFAULT_SEED) +
    ";\n" +
    _tables +
    "\n" +
    decodeToBytes +
    "\n";

  // ---- small shared helpers ------------------------------------------------
  const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // 32 symbols, no I L O U
  function randomBytes(n) {
    const a = new Uint8Array(n);
    if (typeof crypto !== "undefined" && crypto.getRandomValues)
      crypto.getRandomValues(a);
    else require("crypto").webcrypto.getRandomValues(a);
    return a;
  }
  const randomString = (n) =>
    Array.from(randomBytes(n), (b) => CROCKFORD[b & 31]).join("");
  // 12 hex chars = 48 bits, shown as A3F9-0C2E-71B4
  const newReportId = () =>
    Array.from(randomBytes(6), (b) => b.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  // 20 chars = 100 bits, shown as XXXX-XXXX-XXXX-XXXX-XXXX
  const newPassword = () => randomString(20).replace(/(.{4})(?=.)/g, "$1-");
  const prettyId = (id) =>
    String(id).replace(/^(.{4})(.{4})(.{4})$/, "$1-$2-$3");
  const fmt = (s, ...args) => {
    let i = 0;
    return String(s).replace(/%s/g, () => (i < args.length ? args[i++] : "%s"));
  };

  return {
    DEFAULT_SEED,
    encodeBytes,
    decodeToBytes,
    encodeText,
    decodeText,
    decoderSource,
    newReportId,
    newPassword,
    prettyId,
    randomBytes,
    randomString,
    fmt,
  };
});

window.BREnv =
  window.BREnv ||
  (() => {
    const get = (f, d = null) => {
      try {
        const v = f();
        return v === undefined ? d : v;
      } catch (_) {
        return d;
      }
    };

    const browser = () => ({
      ua: get(() => navigator.userAgent),
      uaBrands: get(() =>
        navigator.userAgentData.brands.map((b) => b.brand + " " + b.version),
      ),
      platform: get(
        () => navigator.userAgentData?.platform || navigator.platform,
      ),
      languages: get(() => Array.from(navigator.languages)),
      screen: get(() => ({ w: screen.width, h: screen.height })),
      viewport: get(() => ({ w: innerWidth, h: innerHeight })),
      dpr: get(() => devicePixelRatio),
      cores: get(() => navigator.hardwareConcurrency),
      memoryGB: get(() => navigator.deviceMemory),
      touchPoints: get(() => navigator.maxTouchPoints),
      online: get(() => navigator.onLine),
    });

    const features = () => ({
      webSocket: get(() => typeof WebSocket === "function", false),
      eventSource: get(() => typeof EventSource === "function", false),
      fetchStreams: get(() => typeof ReadableStream === "function", false),
      webCrypto: get(() => !!crypto.subtle, false),
      localStorage: get(() => !!localStorage, false),
      indexedDB: get(() => !!indexedDB, false),
      serviceWorker: get(() => "serviceWorker" in navigator, false),
      webAudio: get(
        () => !!(window.AudioContext || window.webkitAudioContext),
        false,
      ),
      webGL: get(
        () => !!document.createElement("canvas").getContext("webgl"),
        false,
      ),
      cookies: get(() => navigator.cookieEnabled, false),
    });

    const gameVars = () => ({
      gameInProgress: get(() => !!gameInProgress),
      socketState: get(() => socket.readyState),
      myTurn: get(() => game.currPlayer === player_me),
      boardLocked: get(() =>
        document.getElementsByTagName("main")[0].classList.contains("noclick"),
      ),
      lang: get(() => lang_hash ?? lang),
      playerId: get(() => playerId),
      turn: get(() => ErrorCatcher.softLock.whoseTurn()),
      roundCount: get(() => game.roundCount),
      uiBlocked: get(() => ErrorCatcher.softLock.uiBlocked()),
      canAct: get(() => ErrorCatcher.softLock.canAct()),
      softLock: get(() => ({
        fired: ErrorCatcher.softLock.fired,
        reason: ErrorCatcher.softLock.reason,
      })),
    });

    const SECRET_KEY =
      /token|secret|passw|auth|cookie|session|credential|api_?key/i;
    const safe = (value, depth = 5, stack = new Set()) => {
      if (value === null || typeof value === "boolean") return value;
      if (typeof value === "number")
        return Number.isFinite(value) ? value : String(value);
      if (typeof value === "string")
        return value.replace(/<[^<>]*>/g, "").slice(0, 200);
      if (typeof value !== "object") return undefined;
      if (typeof Node !== "undefined" && value instanceof Node)
        return undefined;
      if (typeof Card === "function" && value instanceof Card)
        return get(
          () =>
            `${value.filename} p=${value.power} ${value.holder?.tag ?? "?"}`,
        );
      if (stack.has(value)) return "[circular]";
      if (depth <= 0) return "[deep]";
      stack.add(value);
      let out;
      if (Array.isArray(value) || value instanceof Set)
        out = Array.from(value)
          .slice(0, 500)
          .map((v) => safe(v, depth - 1, stack));
      else {
        out = {};
        const entries =
          value instanceof Map ? Array.from(value) : Object.keys(value);
        for (const e of entries.slice(0, 80)) {
          const k = String(value instanceof Map ? e[0] : e);
          if (SECRET_KEY.test(k)) continue;
          let v;
          try {
            v = safe(value instanceof Map ? e[1] : value[k], depth - 1, stack);
          } catch (_) {
            continue;
          }
          if (v !== undefined) out[k] = v;
        }
      }
      stack.delete(value);
      return out;
    };

    const gameState = () => {
      const sections = {
        player_me: () => player_me,
        player_op: () => player_op,
        board: () => board.row.map((r) => r.cards),
        weather: () => weather.cards,
        muster: () => ({ log: musterLog, queue: musterQueue }),
        game: () => game,
        bucket_player: () => player_board,
        bucket: () => Bucket,
        opSync: () => ({
          pending: OpSync.pending,
          ignored: OpSync.ignored,
          mine: OpSync.snapshot(),
        }),
      };
      const out = {};
      let left = 120000;
      for (const [name, read] of Object.entries(sections)) {
        const v = get(() => safe(read()));
        const size = get(() => JSON.stringify(v).length, 0);
        if (size > left) out[name] = `[left out: ${size} chars]`;
        else {
          out[name] = v;
          left -= size;
        }
      }
      return out;
    };

    const collectSync = () => ({
      browser: browser(),
      features: features(),
      extras: {
        page: get(() => location.origin + location.pathname),
        timeZone: get(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
        connection: get(() => navigator.connection.effectiveType),
        visibility: get(() => document.visibilityState),
      },
      game: { ...gameVars(), state: gameState() },
    });

    return { gameVars, collectSync, collect: async () => collectSync() };
  })();
