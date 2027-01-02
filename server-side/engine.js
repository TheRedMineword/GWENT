console.log("ITS ME AN ENGINE!");
let intervals = [];
let listeners = [];
let mountedRouter = null;
let eventStreamCloseAll = null;
let processHandlersAttached = false;
let onUncaughtException = null;
let onUnhandledRejection = null;
let upgradeHandler = null;
const upgradedSockets = new WeakSet(); // sockets already handed to wss.handleUpgrade
const ghostSockets = new Set();        // sockets that failed auth: kept open, told why, otherwise ignored
const authFailByIp = new Map();        // ip -> { count, first } (repeat-failure tracking)
let authFailSweep = null;

const sock = require("./socket");
const comp_and_send = sock.send;      // same call signature as before
const decodeIncoming = sock.read;
const compressString = sock.compressString;
// delete your old compress/decompress/send/heartbeat helpers

let SERVER_FIREWORKS_CHECK_MS = 60 * 1000;
let SERVER_FIREWORKS_CHANCE = 0.35;

function unmountRouter(app, router) {
    if (!router || !app?._router?.stack) return;
    app._router.stack = app._router.stack.filter(
        (layer) => layer.handle !== router,
    );
}

exports.stop = ({ app, server, wss }) => {
    console.log("KILL SERVER");
    try {
        require("./dcapi").stop();
    } catch (e) {}
    for (const id of intervals)
        clearInterval(id);

    intervals.length = 0;

    try { require("./handshakeGen.js").clearTokens(); } catch (e) {}
    try { sock.stop(); } catch (e) {}   // [FIX] clear ping timer / peers before terminating sockets
    // remove the HTTP "upgrade" listener, otherwise every restart/hot-reload stacks another one
    try { if (upgradeHandler) server.off("upgrade", upgradeHandler); } catch (e) {}
    upgradeHandler = null;

    for (const g of ghostSockets) { try { g.terminate(); } catch (e) {} }
    ghostSockets.clear();
    authFailByIp.clear();
    if (authFailSweep) { clearInterval(authFailSweep); authFailSweep = null; }

    for (const fn of listeners)
        wss.off("connection", fn);

    listeners.length = 0;
    for (const client of wss.clients) {
        try {
            clearInterval(client.heartbeatInterval);
            client.terminate();
        } catch (e) {
            console.log("Error terminating client on stop", e);
        }
    }

    try {
        if (eventStreamCloseAll) eventStreamCloseAll();
    } catch (e) {}
    eventStreamCloseAll = null;
    unmountRouter(app, mountedRouter);
    mountedRouter = null;

    if (processHandlersAttached) {
        if (onUncaughtException) process.off("uncaughtException", onUncaughtException);
        if (onUnhandledRejection) process.off("unhandledRejection", onUnhandledRejection);
        onUncaughtException = null;
        onUnhandledRejection = null;
        processHandlersAttached = false;
    }
};

exports.start = ({ app, server, wss }) => {
const { forceUpdate } = require("./updater");
const express = require("express");
const vm = require("vm");
const http = require("http");
const WebSocket = require("ws");
const path = require("path");
const cors = require("cors");
const crypto = require("crypto");
const zlib = require("zlib");
const { json } = require("stream/consumers");
const fs = require("fs");
const analyseBot = require("./botDetector.js");
const handshake = require("./handshakeGen.js");

require("dotenv").config();

// Discord bot / betting integration (optional, gated by env)
const dcBotEnabled =
  String(process.env.dc_bot_integration_use).toLowerCase() === "true";
const dcapi = dcBotEnabled ? require("./dcapi") : null;
const dcduel = require("./dcduel");

// All routes/middleware for this run live on their own Router so stop()
// can unmount the whole batch in one shot instead of leaking onto `app`.
const router = express.Router();
app.use(router);
mountedRouter = router;

// Diagnostic safety net: without this, ANY unhandled synchronous throw in an
// event handler (e.g. the 'upgrade' listener below, or a ws 'message'
// handler) crashes the entire Node process with no trace of what happened,
// which is indistinguishable from a "silent crash". This logs the full
// stack instead. It does NOT attempt to keep the process healthy after a
// truly corrupt state — it's for diagnosis, not a substitute for fixing the
// underlying bug once you see the stack trace.
if (!processHandlersAttached) {
  onUncaughtException = (err) => {
    console.error("[FATAL] Uncaught exception:", err && err.stack ? err.stack : err);
  };
  onUnhandledRejection = (reason) => {
    console.error("[FATAL] Unhandled rejection:", reason && reason.stack ? reason.stack : reason);
  };
  process.on("uncaughtException", onUncaughtException);
  process.on("unhandledRejection", onUnhandledRejection);
  processHandlersAttached = true;
}

let auth_needed = true;

const blockedRelayTypes = new Set([
  "new_css",
  "new_visual",
  "show_patchnotes",
  "server_notif",
  "NewPlayTheme",
  "authRequired",
  "discordinventory",
  "discordintegration",
  "welcome",
  "discordintegration__screenshot",
  // server-only notices: a client must never be able to forge these to its opponent
  "update_stalemate_restart",
  "lobby_locked",
  "auth_failed",
  "moderation",
  "server_fireworks"
]);

const CLIENT_RELAY_TYPES = new Set([
  "MyName", "MyPfp", "YourNamePls",
  "ready", "unReady", "opChangeFaction", "initial_reDraw",
  "secret_santa_gifts",
  "play", "pass", "useLeader",
  "surrenderRequest", "surrenderResponse",
  "medicDraw", "medicrevivedata", "weatherDraw",
  "addCardHand", "removeCardHand", "containerClosed",
  "SpecialAbility", "bucket_this", "scoiataelStart", "infinite_end",
  "leaveSession", "op_error", "op_error_state", "op_scan", "op_scan_state"
]);
// types that carry identity; in a duel the identity comes from the server only
const DUEL_IDENTITY_TYPES = new Set(["MyName", "MyPfp", "YourNamePls"]);
const RELAY_MAX_BYTES = 256 * 1024;
const RELAY_MAX_NAME = 32;
const RELAY_MAX_PFP_ID = 64;

const OPSTATE_INT_FIELDS = [
  "round", "rounds", "myPassed", "opPassed", "myHand", "opHand",
  "board", "myHealth", "opHealth", "myTotal", "opTotal", "myDeck", "opDeck",
];
const OPERR_MIN_GAP_MS = 3000;
const OPERR_RECHECK_GAP_MS = 1000; // follow-up checks (n > 0) of the same crash

// crash snapshot sent by a client: only known numeric fields survive, values are clamped
function sanitizeOpState(st) {
  if (!st || typeof st !== "object" || Array.isArray(st)) return null;
  const out = {};
  for (const k of OPSTATE_INT_FIELDS) {
    out[k] = Number.isInteger(st[k]) ? Math.max(-1, Math.min(999, st[k])) : -1;
  }
  out.turn = st.turn === "me" || st.turn === "op" ? st.turn : "?";
  return out;
}

// returns the packet to forward or null. A bare op_error (old clients) stays a bare warning.
function sanitizeOpError(ws, data) {
  const now = Date.now();
  const n = Number.isInteger(data.n) ? Math.max(0, Math.min(9, data.n)) : 0;
  const key = "_" + data.type + (n > 0 ? "Re" : "");
  const gap = n > 0 ? OPERR_RECHECK_GAP_MS : OPERR_MIN_GAP_MS;
  const drop = (why) => {
    if (data.type.startsWith("op_scan"))
      console.log(`[OPSCAN] dropped ${data.type} from ${ws.playerId} n=${n}: ${why}`);
    return null;
  };
  if (ws[key] && now - ws[key] < gap) return drop(`sent again within ${gap}ms`);
  const eid = typeof data.eid === "string" && /^[A-Za-z0-9]{4,16}$/.test(data.eid) ? data.eid : null;
  const state = sanitizeOpState(data.state);
  if (!eid || !state)
    return data.type === "op_error" ? { type: "op_error" } : drop(!eid ? "bad eid" : "no state");
  // only a packet that gets forwarded starts the cooldown
  ws[key] = now;
  if (data.type === "op_error" || data.type === "op_scan") return { type: data.type, eid, n, state };
  return { type: data.type, eid, n, state, diverged: data.diverged === true };
}

// returns the (possibly sanitised) packet to forward, or null to drop it
function sanitizeRelay(ws, data, session) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  if (typeof data.type !== "string") return null;
  if (blockedRelayTypes.has(data.type) || !CLIENT_RELAY_TYPES.has(data.type)) {
    console.warn(`[relay] dropped type=${String(data.type).slice(0, 40)} from ${ws.playerId}`);
    return null;
  }
  let size = 0;
  try { size = Buffer.byteLength(JSON.stringify(data)); } catch (e) { return null; }
  if (size > RELAY_MAX_BYTES) {
    console.warn(`[relay] dropped oversize ${data.type} (${size}B) from ${ws.playerId}`);
    return null;
  }
  // duel lobby: names / pictures are set by the server (duelInfo) and must not be spoofed
  if (session && session.duelId && DUEL_IDENTITY_TYPES.has(data.type)) return null;

  if (data.type === "secret_santa_gifts") {
    if (!Array.isArray(data.gifts)) return null;
    const gifts = data.gifts
      .filter((g) => typeof g === "string" && g.length <= 80)
      .slice(0, 10);
    return { type: data.type, gifts };
  }

  if (data.type === "MyName") {
    if (typeof data.is !== "string") return null;
    return { ...data, is: data.is.replace(/[\u0000-\u001f\u007f<>]/g, "").slice(0, RELAY_MAX_NAME) };
  }
  if (data.type === "MyPfp") {
    // only an id from the shared pfp list, never a discord icon url / arbitrary string
    if (data.id !== null && (typeof data.id !== "string" || data.id.length > RELAY_MAX_PFP_ID ||
        data.id.startsWith("discord_icon!"))) return { type: "MyPfp", id: null };
    return { type: "MyPfp", id: data.id };
  }
  if (["op_error", "op_error_state", "op_scan", "op_scan_state"].includes(data.type)) return sanitizeOpError(ws, data);
  return data;
}

const lossStreaks = new Map();
const LOSS_STREAK_TTL = 24 * 60 * 60 * 1000;
intervals.push(setInterval(() => {
  const cutoff = Date.now() - LOSS_STREAK_TTL;
  for (const [id, entry] of lossStreaks) {
    if (entry.timestamp < cutoff) lossStreaks.delete(id);
  }
}, 10 * 60 * 1000));

function recordLossStreak(session, winnerId) {
  if (!isMatchSession(session) || session.pityRecorded) return;
  const ids = session.players.map((p) => p.playerId);
  session.pityRecorded = true;
  if (!ids.includes(winnerId)) return;
  for (const id of ids) {
    const losses = id === winnerId ? 0 : (lossStreaks.get(id)?.losses || 0) + 1;
    lossStreaks.set(id, { losses, timestamp: Date.now() });
  }
}

// cards: [{ f: filename, s: strength, h: hero, a: [abilities] }]
// Returns the new deck order as indexes into that list.
function shuffleOrder(cards, { handsize, shuffle, pity, losses }) {
  const order = cards.map((_, i) => i);
  if (shuffle) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
  }

  const after = Number(pity?.after) || 0;
  let boost = 0;
  if (pity?.use && losses >= after) {
    boost = Math.min(1, Number(pity.max) || 0, (losses - after + 1) * (Number(pity.step) || 0));
  }

  const value = (i) =>
    (Number(cards[i]?.s) || 0) + (cards[i]?.h ? 8 : 0) + (cards[i]?.a?.length ? 3 : 0);
  const hand = Math.max(0, Math.min(order.length, Math.floor(Number(handsize)) || 0));
  const rest = order.length - hand;
  for (let i = 0; i < hand && rest > 0; i++) {
    if (crypto.randomInt(0, 1000000) / 1000000 >= boost) continue;
    const j = hand + crypto.randomInt(0, rest);
    if (value(order[j]) > value(order[i])) [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function shuffleInfo(ws, data = {}) {
  const session = ws.sessionId && sessions[ws.sessionId];
  if (session) session.pityRecorded = false;
  const losses = lossStreaks.get(ws.playerId)?.losses || 0;
  const reply = { type: "shuffleInfo", req: data.req, losses };
  const { cards } = data;
  if (Array.isArray(cards) && cards.length <= 500) {
    reply.order = shuffleOrder(cards, { ...data, losses });
  } else {
    // older clients send no cards and shuffle from a seed
    reply.seed = crypto.randomInt(1, 2 ** 31);
  }
  return reply;
}

const ADMIN_ENDPOINT_LOGIN = process.env.ADMIN_ENDPOINT_LOGIN;

let sessions = {};
const joinIndex = {};
let players = [];
let nextPlayerId = 1;

let database = {
  users: [],
};

let databaseOriginal = "";
let playerSockets = {};

const coinTossHistory = new Map();
const COIN_TOSS_HISTORY_TTL = 60 * 60 * 1000;
const COIN_TOSS_MAX_STREAK = 2;

function coinTossHistoryCleanup() {
  const cutoff = Date.now() - COIN_TOSS_HISTORY_TTL;
  for (const [key, entry] of coinTossHistory) {
    if (entry.timestamp < cutoff) coinTossHistory.delete(key);
  }
}
intervals.push(setInterval(coinTossHistoryCleanup, 10 * 60 * 1000));

const CLOCK_CONFIG_PATH = "javascript/clock_config.bin";
const CLOCK_CONFIG_SOURCES = [
  `http://localhost:8080/${CLOCK_CONFIG_PATH}`,
  `${process.env.GWENT_URL_COIN || "https://theredmineword.github.io/GWENT/"}${CLOCK_CONFIG_PATH}`,
];
let themeSchedule = null;
let clockConfigSource = null;

// one summary line for all remote configs, printed only when something changes
let configLogTimer = null;
let lastConfigLog = "";
function logConfig() {
  clearTimeout(configLogTimer);
  configLogTimer = setTimeout(() => {
    const t = trafficMonitor || {};
    const line =
      `[config] fireworks: now=${isFireworksTime()} every=${SERVER_FIREWORKS_CHECK_MS}ms chance=${SERVER_FIREWORKS_CHANCE} clock=${clockConfigSource || "unavailable"}` +
      ` | traffic: auth=${auth_needed} ping=${t.askForPing} window=${t.recive_window} close=${t.firewsclose} ws=${t.wsversion}` +
      ` blocked=${JSON.stringify(t.blockedDomains || [])} ignorefork=${JSON.stringify(t.ignorefork || [])}` +
      ` | coin: ${JSON.stringify(random_coin)}`;
    if (line !== lastConfigLog) console.log((lastConfigLog = line));
  }, 2000);
}

async function updateThemeSchedule() {
  const errors = [];
  for (const url of CLOCK_CONFIG_SOURCES) {
    try {
      const res = await fetch(`${url}?d=${Date.now()}`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = Buffer.from(await res.arrayBuffer());
      const text = raw[0] === 0x7b ? raw.toString() : zlib.inflateRawSync(raw).toString();
      themeSchedule = JSON.parse(text).graphic;
      clockConfigSource = url;
      logConfig();
      return;
    } catch (e) {
      errors.push(`${url}: ${e.message}`);
    }
  }
  console.warn(`[fireworks] clock config unavailable (${errors.join("; ")})`);
  logConfig();
}

function isFireworksTime(now = Date.now()) {
  if (!themeSchedule) return false;
  const active = (themeSchedule.timed || []).findLast(
    (t) => now >= Date.parse(t.start) && now < Date.parse(t.end),
  );
  const theme = active ? themeSchedule.images?.[active.content] : themeSchedule.fallback;
  return theme?.fireworksshownewyear === true;
}

updateThemeSchedule();

function fireworksTick() {
  if (!isFireworksTime()) return;
  for (const session of Object.values(sessions)) {
    if (!session.inGame || !isMatchSession(session)) continue;
    if (Math.random() >= SERVER_FIREWORKS_CHANCE) continue;
    const packet = { type: "server_fireworks", count: 3 + Math.floor(Math.random() * 4) };
    console.log(`[fireworks] sending ${packet.count} to ${session.players.length} players`);
    session.players.forEach((player) => comp_and_send(player, { ...packet }));
  }
}

let fireworksTimer = null;
function startFireworksTimer() {
  clearInterval(fireworksTimer);
  intervals = intervals.filter((id) => id !== fireworksTimer);
  fireworksTimer = setInterval(fireworksTick, SERVER_FIREWORKS_CHECK_MS);
  intervals.push(fireworksTimer);
}
startFireworksTimer();

function pickFirstPlayer(session) {
  const ids = session.players.map((p) => p.playerId);
  const pairKey = ids.slice().sort().join("|");
  const prev = coinTossHistory.get(pairKey);
  const prevFresh = prev && Date.now() - prev.timestamp < COIN_TOSS_HISTORY_TTL;

  let winnerId;
  if (prevFresh && prev.streak >= COIN_TOSS_MAX_STREAK && ids.includes(prev.winner)) {
    // Same player has won the toss too many times in a row against this
    // exact opponent recently -> force it to go the other way this time.
    const otherIds = ids.filter((id) => id !== prev.winner);
    winnerId = otherIds[crypto.randomInt(0, otherIds.length)];
  } else {
    winnerId = ids[crypto.randomInt(0, ids.length)];
  }

  const streak = prevFresh && prev.winner === winnerId ? prev.streak + 1 : 1;
  coinTossHistory.set(pairKey, { winner: winnerId, streak, timestamp: Date.now() });

  return winnerId;
}

const CONFIG_URL = `${process.env.GWENT_URL_COIN || "https://theredmineword.github.io/GWENT/"}server-side/coin_config.json`;
let random_coin = [
  {
    chance: 9,
    val: "_lambert",
  },
];
const TRAFFIC_CONFIG_URL = `${process.env.GWENT_URL_COIN || "https://theredmineword.github.io/GWENT/"}server-side/TraficMonitor.json`;

const TRAFIC_BASE_URL = `${process.env.GWENT_URL_COIN2 || "https://drmineword-gwent.onrender.com/"}`;

let trafficMonitor = {
  askForPing: 30,
  recive_window: 20,
  firewsclose: true,
};

console.warn("PROCCESS ENV", process.env, process.env.VERIF || false);

// ---------------------------------------------------------------------------
// Log forwarding (env: forward_logs)
//
// forward_logs={"use": true, "put_api": "<url>", "maxatonce": 50, "limitsbeetwencalls": 7}
//   use                 - enable/disable forwarding
//   put_api             - stream API. Receives a JSON array of Discord-formatted
//                         messages, loops over it and forwards each to Discord,
//                         and finally responds with the text "done".
//   maxatonce           - max messages per call (slice of the log array)
//   limitsbeetwencalls  - seconds to wait between calls
// ---------------------------------------------------------------------------
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseForwardLogsEnv() {
  const fallback = { use: false, put_api: "", maxatonce: 50, limitsbeetwencalls: 7 };
  const raw = process.env.forward_logs;
  if (!raw) return fallback;
  try {
    const cfg = { ...fallback, ...JSON.parse(raw) };
    cfg.maxatonce = Math.max(1, parseInt(cfg.maxatonce, 10) || fallback.maxatonce);
    cfg.limitsbeetwencalls = Math.max(0, Number(cfg.limitsbeetwencalls) || 0);
    return cfg;
  } catch (e) {
    process.stderr.write("forward_logs env is not valid JSON: " + e.message + "\n");
    return fallback;
  }
}

const forwardLogs = parseForwardLogsEnv();
const forwardLogsActive = !!(forwardLogs.use && forwardLogs.put_api);

// Array of Discord-formatted messages waiting to be sent.
const logBuffer = [];
let logForwarderRunning = false;

function pushLog(message) {
  logBuffer.push({
    embeds: [
      {
        description: String(message).slice(0, 4096),
        footer: {
          text: "Lng: " + logBuffer.length,
          icon_url: "https://theredmineword.github.io/GWENT/img/web/logo_round.png",
        },
        timestamp: new Date().toISOString(),
      },
    ],
  });
  runLogForwarder();
}

async function runLogForwarder() {
  if (logForwarderRunning || !forwardLogsActive) return;
  logForwarderRunning = true;

  try {
    while (logBuffer.length > 0) {
      const batch = logBuffer.slice(0, forwardLogs.maxatonce);
      let ok = false;

      try {
        const response = await fetch(forwardLogs.put_api, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(batch),
        });

        // Stream API: wait for the whole stream, it ends with "done".
        const body = await response.text();
        ok = response.ok && body.trim().toLowerCase().endsWith("done");

        if (!ok) {
          process.stderr.write(
            "forward_logs: bad response (" + response.status + "): " + body.slice(0, 300) + "\n",
          );
        }
      } catch (error) {
        process.stderr.write("forward_logs: request failed: " + error.message + "\n");
      }

      if (ok) {
        logBuffer.splice(0, batch.length); // drop only what was confirmed sent
      }

      // wait between calls (also acts as retry delay on failure)
      await sleep(Math.max(forwardLogs.limitsbeetwencalls, 1) * 1000);
    }
  } finally {
    logForwarderRunning = false;
    if (logBuffer.length > 0) runLogForwarder();
  }
}

console.log = (message) => {
  process.stdout.write(String(message) + "\n");
  if (forwardLogsActive) pushLog(message);
};

const heartbeatWaiting = new Map();

const recentPushes = new Map(); // key: sha -> { sha, before, files, commits, repo, ref, time }

// ---- update lock ----
// A NEW commit (push webhook) or a deployment waiting for review blocks NEW lobbies.
// Existing lobbies are left untouched. The lock is released when the deployment
// webhook reports a result (success / failure / error / inactive), and in any case
// automatically after UPDATE_LOCK_MAX_MS (3 min) so a lost webhook can never lock forever.
const UPDATE_LOCK_MAX_MS = 3 * 60 * 1000;
let updateReviewPendingSince = 0;
let updateLockSha = null;
const UPDATE_LOCK_MESSAGE =
  "A new update was just published, so creating new lobbies is temporarily disabled. Please try again in a minute or two.";
function isUpdateReviewPending() {
  if (!updateReviewPendingSince) return false;
  if (Date.now() - updateReviewPendingSince > UPDATE_LOCK_MAX_MS) {
    console.warn("[UPDATE] lobby lock expired after 3 min (no resolving webhook received), unlocking");
    updateReviewPendingSince = 0;
    updateLockSha = null;
    return false;
  }
  return true;
}
function lockLobbiesForUpdate(sha) {
  // (re)start the 3 min window only when a different commit arrives or no lock is active
  if (!isUpdateReviewPending() || (sha && sha !== updateLockSha)) {
    updateReviewPendingSince = Date.now();
    updateLockSha = sha || null;
    console.log(`[UPDATE] lobby creation locked (max 3 min) sha=${sha ? String(sha).slice(0, 7) : "?"}`);
  }
}
function unlockLobbiesForUpdate(why) {
  if (updateReviewPendingSince) console.log(`[UPDATE] ${why} -> new lobbies allowed again`);
  updateReviewPendingSince = 0;
  updateLockSha = null;
}
// ---- manual (admin) temporary lobby lock ----
let manualLockUntil = 0;
let manualLockMessage = "";
const MANUAL_LOCK_MAX_MS = 24 * 60 * 60 * 1000;
function getLobbyLock() {
  if (manualLockUntil && Date.now() >= manualLockUntil) {
    console.log("[ADMIN] manual lobby lock expired");
    manualLockUntil = 0;
    manualLockMessage = "";
  }
  if (manualLockUntil) {
    return {
      locked: true,
      reason: "admin_lock",
      message: manualLockMessage || "Creating new lobbies is temporarily disabled. Please try again shortly.",
      until: manualLockUntil,
    };
  }
  if (isUpdateReviewPending()) {
    return {
      locked: true,
      reason: "update_review_pending",
      message: UPDATE_LOCK_MESSAGE,
      until: updateReviewPendingSince + UPDATE_LOCK_MAX_MS,
    };
  }
  return { locked: false, reason: null, message: "", until: 0 };
}
// Sessions that currently have 2+ players (a match is, or is about to be, running).
function isMatchSession(session) {
  return !!session && Array.isArray(session.players) && session.players.length >= 2;
}
function isKnownIssuePath(filename = "") {
  return (
    /^web-only\/isissue\.txt$/i.test(filename) ||
    /^web-only\/knownissues\.json$/i.test(filename) ||
    /^web-only\/\d{4}\/\d{2}\/\d{2}\/[^/]+\.json\.txt$/i.test(filename) ||
    /^web-only\/change\/web-only\/ping_news\.txt$/i.test(filename) ||
    /^buttons\.json$/i.test(filename) ||
    /(^|\/)change\/.+$/i.test(filename)
  );
}

function isSilentKnownIssueUpdate(files = []) {
  return files.length > 0 && files.every((f) => isKnownIssuePath(f.filename));
}

function generateHeartbeatId() {
  return crypto.randomUUID();
}
async function updateTrafficMonitor() {
  try {
    const response = await fetch(TRAFFIC_CONFIG_URL, {
      cache: "no-store",
    });

    if (!response.ok) {
      console.log(`[TrafficMonitor] Failed: ${response.status}`);
      return;
    }

    trafficMonitor = await response.json();
    auth_needed = trafficMonitor.needauth;
    const checkMs = Number(trafficMonitor.SERVER_FIREWORKS_CHECK_MS);
    const chance = Number(trafficMonitor.SERVER_FIREWORKS_CHANCE ?? NaN);
    if (chance >= 0 && chance <= 1) SERVER_FIREWORKS_CHANCE = chance;
    if (checkMs >= 100 && checkMs !== SERVER_FIREWORKS_CHECK_MS) {
      SERVER_FIREWORKS_CHECK_MS = checkMs;
      startFireworksTimer();
    }
    logConfig();
  } catch (err) {
    console.error("[TrafficMonitor]", err);
  }
}

updateTrafficMonitor();

function sendHeartbeat(ws, req) {
  const id = generateHeartbeatId();

  heartbeatWaiting.set(id, {
    ws,
    received: false,
    created: Date.now(),
  });

  const serverUrl = `${TRAFIC_BASE_URL}`;

  comp_and_send(ws, {
    type: "hearthbeat",
    data: `${serverUrl}api/recive-hearthbeat?db=${id}`,
  });

  setTimeout(
    () => {
      const hb = heartbeatWaiting.get(id);

      if (!hb) return;

      if (!hb.received) {
        console.log(`[Heartbeat] Player ${ws.playerId} failed heartbeat`);

        if (trafficMonitor.firewsclose) {
          ws.terminate();
        }
      } else {
        //      comp_and_send(ws, {
        //      type: "hearthbeat_recived",
        //      data: `${id}---BUMP`,
        //   });
      }

      heartbeatWaiting.delete(id);
    },
    Number(trafficMonitor.recive_window) * 1000,
  );
}

async function updateRandomCoin() {
  try {
    const response = await fetch(CONFIG_URL, {
      cache: "no-store",
    });

    if (!response.ok) {
      console.log(`[CoinWatcher] Failed to fetch config: ${response.status}`);
      return;
    }

    const config = await response.json();

    // Update the global variable
    random_coin = config;

    logConfig();
  } catch (err) {
    console.error("[CoinWatcher]", err);
  }
}

intervals.push(setInterval(reloadConfigs, 15 * 60 * 1000));
// db work
function encryptPassword(password) {
  const salt = process.env.AUTH_HEX;

  const hash = crypto
    .pbkdf2Sync(password, salt, 100000, 64, "sha512")
    .toString("hex");

  return `${salt}:${hash}`;
}

function decryptPassword(stored) {
  console.log(`stored ${stored}`);
  return stored;
}

async function loadDatabase() {
  const response = await fetch(
    `${process.env.XANO_URL}/database?id=${process.env.DB_ID}`,
  );

  const json = await response.json();

  if (!json.ok) {
    throw new Error("Failed loading database");
  }

  database = json.db || {
    users: [],
  };

  databaseOriginal = JSON.stringify(database);

  console.log(`Loaded ${database.users.length} users`);
}

async function saveDatabase() {
  const current = JSON.stringify(database);

  if (current === databaseOriginal) {
    return false;
  }

  const response = await fetch(`${process.env.XANO_URL}/database`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      id: process.env.DB_ID,
      overwrite: database,
    }),
  });

  const json = await response.json();

  if (json.ok) {
    database = json.db || database;

    databaseOriginal = JSON.stringify(database);

    console.log("Database synced");
  }

  return json;
}

// await loadDatabase();

// ---------- helpers ----------
function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function percentSaved(before, after) {
  return ((1 - after / before) * 100).toFixed(3);
}

function compressPayload(jsonString) {
  const input = Buffer.from(jsonString, "utf8");
  const compressed = zlib.deflateRawSync(input, { level: 9 });
  console.log(
    `Bytes before ${input.length}\nBytes after ${compressed.length}\nCompressed% ${percentSaved(input.length, compressed.length)}%\nPayload sha ${sha256(compressed)}`,
  );
  console.log(jsonString);
  return compressed;
}

function compressString(inputString) {
  console.log(`Input for session id ${JSON.stringify(inputString)}`);
  const input = Buffer.from(inputString, "utf8");

  const compressed = zlib.deflateRawSync(input, {
    level: 9,
  });

  console.log(
    `Bytes before ${input.length}\n` +
      `Bytes after ${compressed.length}\n` +
      `Compressed% ${percentSaved(input.length, compressed.length)}%\n` +
      `Payload sha ${sha256(compressed)}`,
  );

  console.log(`String compressed: ${inputString}`);

  return compressed;
}

function decompressPayload(buffer) {
  console.log(zlib.inflateRawSync(buffer).toString("utf8"));
  return zlib.inflateRawSync(buffer).toString("utf8");
}

// ---------- compress ----------
//function compressPayload(jsonString) {
// const input = Buffer.from(jsonString, "utf8");

// const compressed = zlib.brotliCompressSync(input, {
//     params: {
//         [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
//         [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT
//     }
//  });

//
//   return compressed;
//}

// ---------- decompress ----------
//function decompressPayload(buffer) {
// const raw = zlib.brotliDecompressSync(buffer);
//  return raw.toString("utf8");
//}

// [FIX] old comp_and_send()/decodeIncoming() removed: they shadowed the sock.send / sock.read
// aliases at the top of the file, so messages bypassed the sequence/ack/replay layer.

let genlng = 2;
// Helper function to generate a random 4-character code
function generateCode() {
  const characters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let code = "";
  for (let i = 0; i < genlng; i++) {
    code += characters.charAt(Math.floor(Math.random() * characters.length));
  }
  return code;
}
let country_code = "JC";
let ip_is = "null";
function generatePlayerId(req) {
  ip_is = getClientIp(req);
  const ipHash = crypto
    .createHash("sha256")
    .update(ip_is)
    .digest("hex")
    .slice(0, 4);

  const part = () => crypto.randomBytes(2).toString("hex");
  const num = () => Math.floor(1000 + Math.random() * 9000);
  const num2 = () => Math.floor(1000 + Math.random() * 9000);
  return `${ipHash}-${num()}-${part()}-${num2()}`;
}

function getClientIp(req) {
  return (
    req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    req.socket?.remoteAddress ||
    req.connection?.remoteAddress ||
    "unknown"
  );
}

async function loadAddon() {
  try {
    const code = Buffer.from(process.env.SECRET_ADDON, "base64").toString(
      "utf8",
    );
    console.log(`-# Code addon: ${code}`);
    const sandbox = {
      module: { exports: {} },
      exports: {},
      require,
      process,
      console,
      Buffer,
    };

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);

    return sandbox.module.exports;
  } catch (e) {
    console.error("err YT", e);
  }
}
async function init_addon() {
  console.log("addon script");

  const addon = await loadAddon();

  console.log("addon =", addon);
  console.log("addon.init =", addon?.init);
  console.log("addon script", addon);
  await addon.init();
}
const lastMessageTime = {};
// Serve all client files (index.html, JS, CSS, etc.)
const allowedOrigins = [
  "https://drmineword-gwent.onrender.com",
  "http://theredmineword.github.io",
  "https://theredmineword.github.io",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

function checkCors(req, res) {
  const origin = req.headers.origin;

  if (!origin) {
    return true;
  }

  if (allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    return true;
  }

  return false;
}
function isBlockedDomain(hostOrUrl) {
  if (!hostOrUrl) return false;

  // Accepts either a plain "host:port" (from the Host header) or a full
  // URL (from Origin/Referer headers, e.g. "https://evil.com/path").
  let hostname;
  try {
    hostname = hostOrUrl.includes("://")
      ? new URL(hostOrUrl).hostname
      : hostOrUrl.split(":")[0];
  } catch (e) {
    return false;
  }
  hostname = hostname.toLowerCase().trim();

  const blockedDomains = Array.isArray(trafficMonitor.blockedDomains)
    ? trafficMonitor.blockedDomains
    : [];

  return blockedDomains.some((domain) => {
    domain = String(domain).toLowerCase().trim();

    // Exact domain OR any subdomain
    return (
      hostname === domain ||
      hostname.endsWith("." + domain)
    );
  });
}
router.use(cors({ origin: "*" }));
router.use((req, res, next) => {
  try {
    const host = req.headers.host;
    const origin = req.headers.origin;
    const referer = req.headers.referer;

    if (isBlockedDomain(host) || isBlockedDomain(origin) || isBlockedDomain(referer)) {
      console.log(
        `[TrafficMonitor] Blocked domain: host=${host} origin=${origin} referer=${referer}`,
      );

      return res.status(502).json({
      //  ok: false,
      //  error: "Domain blocked",
      });
    }

    next();
  } catch (err) {
    console.error("[TrafficMonitor] Error in domain-block middleware:", err && err.stack ? err.stack : err);
    next();
  }
});
require("./bugreport_server").mount({ router, express, getClientIp, originMatches, intervals });
////////
router.get("/api/recive-hearthbeat", (req, res) => {
  const id = req.query.db;

  if (!id || !heartbeatWaiting.has(id)) {
    return res.sendStatus(404);
  }

  heartbeatWaiting.get(id).received = true;

  res.sendStatus(204);
});
router.get(process.env.A, (req, res) => {
  if (!checkCors(req, res)) {
    return res.status(403).json({
      error: "CORS denied",
    });
  }

  const relPath = req.params[0];

  const storageRoot = path.resolve("./storage");

  const filePath = path.resolve(storageRoot, relPath);

  if (!filePath.startsWith(storageRoot)) {
    return res.status(403).end();
  }

  if (!fs.existsSync(filePath)) {
    return res.status(404).end();
  }

  res.sendFile(filePath);
});
// ---------------------------------------------------------------------------
// GET /api-js/handshake.js?v=<expected ws version>
// Returns freshly obfuscated JS that defines window.authtokensocket.
// Every ws connection must then use  wss://host/?auth=<window.authtokensocket>
// ---------------------------------------------------------------------------
const SERVER_WS_VERSION = () =>
  Number(trafficMonitor.wsversion ?? process.env.WS_VERSION ?? 1) || 1;

router.get("/api-js/handshake.js", (req, res) => {
  const clientVersion = parseInt(req.query.v, 10) || 0;
  const js = handshake.build({
    token: handshake.issueToken(getClientIp(req)),
    clientVersion,
    serverVersion: SERVER_WS_VERSION(),
    ignorefork: Array.isArray(trafficMonitor.ignorefork) ? trafficMonitor.ignorefork : [],
  });
  res.set({
    "Content-Type": "application/javascript; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
  });
  res.send(js);
});
// router.use(cors({ origin: "*" }));
router.use(express.static(path.resolve(__dirname, "..")));
router.use(
  express.json({
    limit: "700mb",
  }),
);
router.get("/wake", (req, res) => {
  res.json({ ok: "ok" });
});
const STREAM_HEARTBEAT_MS = 20000;
const STREAM_STATE_GRACE_MS = 60000;

const streamAllowedOrigins = [
  ...allowedOrigins,
  "http://localhost:8080",
  "http://localhost:8081",
  "http://localhost:1111",
];

const eventstream = new Map();

function getStreamState(id) {
  let s = eventstream.get(id);
  if (!s) {
    s = {
      js_ready: false,
      game_ready: false,
      playerid: id,
      res: null,
      pending: new Map(), // sent or waiting, not yet acknowledged
      closeTimer: null,
    };
    eventstream.set(id, s);
  }
  return s;
}

const ALLOWED_LOCAL_PORTS = new Set(["8080", "8081", "1111"]);
const ALLOWED_DOMAINS = [
  "gwent.localplayer.dev",
  "theredmineword.github.io",
];

function originMatches(origin) {
  let u;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (u.origin !== origin) return false;

  if (u.hostname === "localhost" || u.hostname === "127.0.0.1") {
    return ALLOWED_LOCAL_PORTS.has(u.port);
  }
  if (u.protocol !== "https:") return false;
  return ALLOWED_DOMAINS.some(
    (d) => u.hostname === d || u.hostname.endsWith("." + d)
  );
}

function streamOriginAllowed(req) {
  // A request that identifies the player with a userid field may come from any origin
  // (the userid must still belong to a connected player, checked in /stream).
  if (String(req.query.userid || "").trim()) return true;

  const claimed = String(req.query.orygin || "");
  const header = req.headers.origin;

  let reason = null;
  if (!claimed) reason = "no orygin param";
  else if (!originMatches(claimed)) reason = "claimed origin not in allowlist";
  else if (header && header !== claimed) reason = "Origin header != claimed";

  if (reason) slog("origin rejected:", { reason, claimed, header });
  return !reason;
}

function streamWrite(s, msg) {
  if (!s.res) return false;
  try {
    s.res.write(`id: ${msg.mid}\ndata: ${JSON.stringify(msg)}\n\n`);
    return true;
  } catch (e) {
    return false;
  }
}

// Send everything unacknowledged, but only once the client JS reported ready.
function flushStream(s) {
  if (!s.res || !s.js_ready) return;
  for (const msg of s.pending.values()) streamWrite(s, msg);
}

function pushStreamMessage(playerId, message) {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    throw new Error("Each stream payload must be a JSON object");
  }

  // Preserve the complete entry payload used by patchnotes.js (source, title,
  // advanced options, scheduling fields, arbitrary JSON content, etc.).
  const msg = { ...message, mid: crypto.randomUUID() };
  if (msg.id != null) msg.id = String(msg.id);
  if (msg.expire) {
    const expire = new Date(msg.expire);
    if (isNaN(expire)) throw new Error("expire must be a valid date");
    msg.expire = expire.toISOString();
  } else if (msg.expire === undefined) {
    msg.expire = null;
  }
  if (msg.showcountdown === undefined && msg.showCountdown !== undefined) {
    msg.showcountdown = msg.showCountdown;
  }

  const s = getStreamState(String(playerId));
  s.pending.set(msg.mid, msg);
  flushStream(s);
  return msg.mid;
}

function broadcastStreamMessage(message) {
  return Object.keys(playerSockets).map((id) => pushStreamMessage(id, message));
}
// Flip to false to silence all stream logs (or use STREAM_DEBUG=true in env)
const STREAM_DEBUG = process.env.STREAM_DEBUG
  ? process.env.STREAM_DEBUG === "true"
  : true;

const slog = (...args) => {
  if (STREAM_DEBUG) console.log(`[stream ${new Date().toISOString()}]`, ...args);
};

router.get("/stream", (req, res) => {
  const id = String(req.query.userid || req.query.id || "");

  slog("connect attempt", {
    id,
    hasSocket: !!playerSockets[id],
    originHeader: req.get("origin"),
    referer: req.get("referer"),
    queryOrigin: req.query.origin,
    queryOrygin: req.query.orygin, // typo detector, remove once client is fixed
    ip: req.ip,
  });

  if (!id || !playerSockets[id]) {
    slog("404 reject: unknown id or no player socket", { id });
    return res.sendStatus(404);
  }
  if (!streamOriginAllowed(req)) {
    slog("403 reject: origin not allowed", { id });
    return res.sendStatus(403);
  }

  const s = getStreamState(id);
  if (s.closeTimer) clearTimeout(s.closeTimer);
  if (s.res) {
    slog("replacing existing stream", { id });
    try {
      s.res.end();
    } catch (e) {}
  }

  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  res.write("retry: 3000\n\n");

  s.res = res;

  // Readiness is no longer reported by the page (/stream/ready is legacy),
  // so a connected stream counts as ready and queued events are delivered now.
  s.js_ready = true;
  s.game_ready = true;
  flushStream(s);

  slog("connected", { id, pending: s.pending?.size ?? 0 });

  req.on("close", () => {
    slog("closed", { id });
    if (s.res === res) s.res = null;
    s.closeTimer = setTimeout(() => {
      if (!s.res && !playerSockets[id]) {
        slog("state evicted", { id });
        eventstream.delete(id);
      }
    }, STREAM_STATE_GRACE_MS);
  });
});

// LEGACY: kept so old clients don't get errors. Does nothing.
router.post("/stream/ready", (req, res) => {
  slog("legacy /stream/ready ignored", { id: req.body?.id });
  res.sendStatus(204);
});

router.post("/stream/ack", (req, res) => {
  const { id, mid } = req.body || {};
  const s = eventstream.get(String(id));
  if (!s) {
    slog("ack 404: no stream state", { id, mid });
    return res.sendStatus(404);
  }

  const removed = s.pending.delete(String(mid));
  slog(removed ? "ack ok" : "ack 404: mid not pending", { id, mid });
  res.sendStatus(removed ? 204 : 404);
});

function adminKeyIsValid(value) {
  const a = Buffer.from(String(value || ""));
  const b = Buffer.from(String(ADMIN_ENDPOINT_LOGIN || ""));
  return !!ADMIN_ENDPOINT_LOGIN && a.length === b.length && crypto.timingSafeEqual(a, b);
}

function safeSocketSnapshot(ws) {
  const blocked = new Set([
    "_socket", "_sender", "_receiver", "socket", "req", "upgradeReq",
    "_events", "_eventsCount", "_maxListeners", "heartbeatInterval",
  ]);
  const raw = {};
  for (const [key, value] of Object.entries(ws)) {
    if (blocked.has(key) || typeof value === "function") continue;
    if (key === "user" && value && typeof value === "object") {
      raw.user = { ...value };
    } else if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
      raw[key] = value;
    } else if (Array.isArray(value) || (value && typeof value === "object")) {
      try { raw[key] = JSON.parse(JSON.stringify(value)); } catch (e) {}
    }
  }
  return raw;
}

// Admin read endpoint:
//   GET /api/admin/sessions?key=...             -> active sessions and players
//   GET /api/admin/sessions?key=...&fullraw=true -> include safe raw session/socket fields
//   GET /api/admin/sessions?key=...&justcount=true -> connected-player count (integer JSON)
router.get("/api/admin/sessions", (req, res) => {
  if (!adminKeyIsValid(req.query.key)) return res.sendStatus(401);

  const connected = Object.values(playerSockets).filter(
    (ws) => ws && ws.readyState === WebSocket.OPEN,
  );
  if (String(req.query.justcount).toLowerCase() === "true") {
    return res.json(connected.length);
  }

  const fullRaw = String(req.query.fullraw).toLowerCase() === "true";
  const now = Date.now();
  const seenPlayerIds = new Set();
  const toPlayer = (ws) => {
    const connectedAt = Number(ws.connectedAt || ws.connected_at || now);
    const player = {
      playerId: String(ws.playerId || ""),
      connectedSeconds: Math.max(0, Math.floor((now - connectedAt) / 1000)),
      readyState: ws.readyState,
    };
    if (fullRaw) player.raw = safeSocketSnapshot(ws);
    return player;
  };

  // Return actual game sessions, counting only currently open sockets.
  const result = Object.entries(sessions).map(([sessionId, session]) => {
    const sessionPlayers = (session?.players || [])
      .filter((ws) => ws && ws.readyState === WebSocket.OPEN)
      .map((ws) => {
        if (ws.playerId != null) seenPlayerIds.add(String(ws.playerId));
        return toPlayer(ws);
      });
    const item = {
      sessionId,
      playerCount: sessionPlayers.length,
      players: sessionPlayers,
    };
    if (fullRaw) {
      try { item.raw = JSON.parse(JSON.stringify({ ...session, players: undefined })); }
      catch (e) { item.raw = {}; }
    }
    return item;
  }).filter((session) => session.playerCount > 0);

  // A WebSocket can be connected without having created/joined a game session.
  // Include those players instead of returning [] while clients are connected.
  const unassigned = connected.filter((ws) => !seenPlayerIds.has(String(ws.playerId)));
  if (unassigned.length) {
    const item = {
      sessionId: null,
      status: "connected-not-in-session",
      playerCount: unassigned.length,
      players: unassigned.map(toPlayer),
    };
    if (fullRaw) item.raw = { note: "Connected players that have not joined a game session" };
    result.push(item);
  }

  res.json(result);
});

router.post("/api/stream-push", (req, res) => {
  const { key, target, message, payloads } = req.body || {};
  if (!adminKeyIsValid(key)) return res.sendStatus(401);

  // New shape: { key, target: "all" | ["playerId", ...], payloads: [...] }
  // Backwards compatible shape: { key, target: "all" | "playerId", message: {...} }
  const destinations = target === "all"
    ? Object.keys(playerSockets)
    : Array.isArray(target)
      ? [...new Set(target.map(String))]
      : target == null ? [] : [String(target)];
  const batch = payloads !== undefined ? payloads : (message !== undefined ? [message] : null);
  if (!Array.isArray(batch) || batch.length === 0 ||
      batch.some((item) => !item || typeof item !== "object" || Array.isArray(item))) {
    return res.status(400).json({
      ok: false,
      error: "Provide payloads: [JSON objects] (or legacy message: JSON object)",
    });
  }
  if (!destinations.length) {
    return res.status(400).json({ ok: false, error: "target must be 'all', a player ID, or an array of player IDs" });
  }

  try {
    const results = [];
    for (const playerId of destinations) {
      if (!playerSockets[playerId]) {
        results.push({ playerId, ok: false, error: "player is not connected" });
        continue;
      }
      for (const payload of batch) {
        results.push({ playerId, mid: pushStreamMessage(playerId, payload), ok: true });
      }
    }
    res.json({ ok: true, sent: results.filter((x) => x.ok).length, results });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

intervals.push(
  setInterval(() => {
    for (const s of eventstream.values()) {
      try {
        if (s.res) s.res.write(": ping\n\n");
      } catch (e) {}
    }
  }, STREAM_HEARTBEAT_MS),
);

eventStreamCloseAll = () => {
  for (const s of eventstream.values()) {
    try {
      if (s.res) s.res.end();
    } catch (e) {}
  }
  eventstream.clear();
};
// ============================================================================

router.post("/api/verdict", (req, res) => {
  const { value } = req.body;

  console.log(`Client verdict: ${JSON.stringify(value)}`);

  res.json({
    ok: true,
  });
});
const botCheckHandler = async (req, res) => {
  const ip = getClientIp(req);

  const {
    finger = {},
    canvasFingerprint,
    audioFingerprint,
    webglFingerprint,
    native = {},
  } = req.body || {};

  let geo = {};
  let proxy = {};

  try {
    const geoReq = await fetch(`http://ip-api.com/json/${ip}`);
    geo = await geoReq.json();

    const proxyReq = await fetch(
      `https://proxycheck.io/v2/${ip}?key=111111-222222-333333-44444&vpn=3&risk=2&asn=1`,
    );

    const proxyJson = await proxyReq.json();
    proxy = proxyJson[ip] || {};
  } catch {}

  const result = analyseBot({
    ip,
    headers: req.headers,
    geo,
    proxy,
    finger,
    canvasFingerprint,
    audioFingerprint,
    webglFingerprint,
    native,
  });

  res.json({
    ok: true,
    timestamp: Date.now(),
    ip,
    result,
  });
};
router.post("/api/bot-check", botCheckHandler);
router.get("/api/get-health", (req, res) => {
    const { key } = req.query;
    let checkdchealth = false;
    try {
        checkdchealth = (dcapi?.getHealth()) ?? "func_err";
    } catch (e) {
    }
    if (key !== process.env.ADMIN_ENDPOINT_LOGIN){
        checkdchealth = "401";
    }
    
  const mem = process.memoryUsage();

  res.json({
    status: "ok",

    service: "GWENT Server",

    uptime: {
      seconds: Math.floor(process.uptime()),
      started: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    },

    server: {
      node: process.version,
      environment: process.env.NODE_ENV || "production",
      platform: process.platform,
    },
      checkdchealth: checkdchealth ?? null,
    time: new Date().toISOString(),
  });
});
router.get("/api/custom_sync", (req, res) => {
  res.setHeader("Access-Control-Expose-Headers", "C-L, Content-Length");

  res.setHeader("DrMinewordGwentServer", "yes");

  const sessionId = req.query.session;

  if (!sessionId) {
    return res.status(400).json({ error: "Missing session" });
  }

  const session = sessions[sessionId];

  if (!session) {
    return res.status(404).json({ error: "Session not found" });
  }

  const payload = JSON.stringify(session.custom.conf ?? null);
  const length = Buffer.byteLength(payload);

  console.log(`Req download custom-server config Content-Length: ${length}`);

  res.setHeader("Content-Type", "application/json");
  res.setHeader("C-L", length);

  // optional
  res.setHeader("Content-Length", length);

  return res.end(payload);
});
// Temporary admin lock on creating NEW lobbies (existing lobbies are untouched).
//   status : GET  /api/admin/lobby_lock?key=KEY
//   lock   : POST /api/admin/lobby_lock?key=KEY&state=on&minutes=30&message=Maintenance   (JSON body works too)
//   unlock : POST /api/admin/lobby_lock?key=KEY&state=off
// Key may also be sent as header X-Admin-Key. Default 30 min, max 24 h, always expires on its own.
router.all("/api/admin/lobby_lock", express.json({ limit: "8kb" }), (req, res) => {
  const given = String(req.get("X-Admin-Key") || req.query.key || req.body?.key || "");
  const expected = String(process.env.ADMIN_ENDPOINT_LOGIN || "");
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({ success: false, error: "Invalid key." });
  }
  const src = { ...(req.body || {}), ...req.query };
  const state = src.state === undefined ? null : String(src.state).toLowerCase();

  if (state === "on" || state === "true" || state === "1") {
    let minutes = Number(src.minutes ?? 30);
    if (!Number.isFinite(minutes) || minutes <= 0) minutes = 30;
    minutes = Math.min(minutes, MANUAL_LOCK_MAX_MS / 60000);
    manualLockUntil = Date.now() + minutes * 60000;
    manualLockMessage = String(src.message || "").slice(0, 300);
    console.log(`[ADMIN] lobby creation locked for ${minutes} min`);
  } else if (state === "off" || state === "false" || state === "0") {
    manualLockUntil = 0;
    manualLockMessage = "";
    console.log("[ADMIN] lobby creation unlocked");
  } else if (state !== null) {
    return res.status(400).json({ success: false, error: "state must be on or off" });
  }

  const lock = getLobbyLock();
  return res.json({
    success: true,
    locked: lock.locked,
    reason: lock.reason,
    until: lock.until ? new Date(lock.until).toISOString() : null,
    secondsLeft: lock.until ? Math.ceil((lock.until - Date.now()) / 1000) : null,
    updateReviewPending: isUpdateReviewPending(),
  });
});
async function reloadConfigs() {
  await Promise.all([updateThemeSchedule(), updateTrafficMonitor(), updateRandomCoin()]);
}

// reloads the remote configs only: no code update, no restart
router.get("/api/reload_config", async (req, res) => {
  if (!ADMIN_ENDPOINT_LOGIN || req.query.key !== ADMIN_ENDPOINT_LOGIN) {
    return res.status(403).json({ success: false, error: "Invalid key." });
  }
  await reloadConfigs();
  return res.json({
    success: true,
    fireworksNow: isFireworksTime(),
    checkMs: SERVER_FIREWORKS_CHECK_MS,
    chance: SERVER_FIREWORKS_CHANCE,
  });
});

router.get("/api/force_update_server", async (req, res) => {
  const { key } = req.query;

  if (key === process.env.ADMIN_ENDPOINT_LOGIN) {
    console.log("[ADMIN] Force update requested.");
    await updateRandomCoin();
    await updateTrafficMonitor();
    await forceUpdate();
    return res.json({
      success: true,
    });
  }

  return res.status(403).json({
    success: false,
    error: "Invalid key.",
  });
});
if (dcapi) {
  // Mount dcapi's own /api/dc router (register/bet/status/scan/push/health -
  // see the HTTP surface comment at the top of dcapi.js) on this run's
  // router, so unmountRouter() in stop() takes it down along with
  // everything else.
  router.use("/api/dc", dcapi.router);

  // Discord verification page backend (bot check + quiz + IP check) - see dcverify.js
  const dcverify = require("./dcverify");
  dcverify.init({ botCheck: botCheckHandler, getClientIp });
  router.use("/api/dcverify", dcverify.router);

  dcapi
    .init({ sessions, playerSockets, sendToClient: comp_and_send })
    .then(() => console.log("[dcapi] Discord bet integration ready"))
    .catch((e) => console.error("[dcapi] init failed", e));
}
dcduel.init({
  getSessions: () => sessions,
  getJoinIndex: () => joinIndex,
  getPlayerSockets: () => playerSockets,
  send: comp_and_send,
  // reuse the normal join code path for the guest
  joinSession: (ws, code) => handleMessage(ws, { type: "joinSession", sessionId: code }),
  dropSession: (sessionId) => {
    const s = sessions[sessionId];
    if (!s) return;
    s.players.forEach((p) => { p.sessionId = null; });
    try { delete joinIndex[s.joinCode]; } catch (e) {}
    delete sessions[sessionId];
  },
});
router.use("/api/duel", express.json({ limit: "8kb" }), dcduel.router);
router.get("*", (_, res) => {
  res.sendFile(path.join(__dirname, "../index.html"));
});
router.post(
  "/api/admin/broadcast",
  express.json({ limit: "900mb" }),
  async (req, res) => {
    const login = req.get("X-Admin-Key");
    const { payload } = req.body;

    //   console.log(`${login} !== ${ADMIN_ENDPOINT_LOGIN} (${login !== ADMIN_ENDPOINT_LOGIN})`)
    if (login !== ADMIN_ENDPOINT_LOGIN) {
      return res.status(401).json({
        ok: false,
        error: "Unauthorized",
      });
    }

    if (!Array.isArray(payload)) {
      return res.status(400).json({
        ok: false,
        error: "Payload must be an array",
      });
    }

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    let totalSent = 0;

    for (const packet of payload) {
      let sent = 0;

      for (const ws of players) {
        if (comp_and_send(ws, packet)) {
          sent++;
        }
      }

      totalSent += sent;

      console.log(`[ADMIN] Broadcasted packet to ${sent} clients`);

      await sleep(250);
    }

    res.json({
      ok: true,
      packets: payload.length,
      totalSent,
    });
  },
);
router.post("/api/register", async (req, res) => {
  try {
    const { playerId, login, password } = req.body;

    if (!playerId || !login || !password) {
      return res.status(400).json({
        ok: false,
        error: "missingFields",
      });
    }

    const userAgent = req.get("User-Agent") || "unknown";
    const ws = playerSockets[playerId];

    console.log(`REGISTER ATTEMPT login=${req.body.login} ua=${userAgent}`);

    if (!ws) {
      return res.status(404).json({
        ok: false,
        error: "playerNotConnected (Please refresh website)",
      });
    }

    const exists = database.users.find(
      (u) => u.login.toLowerCase() === login.toLowerCase(),
    );

    if (exists) {
      return res.status(409).json({
        ok: false,
        error: "loginTaken",
      });
    }

    const user = {
      id: crypto.randomUUID(),

      login,

      password: encryptPassword(password),
    };

    database.users.push(user);

    await saveDatabase();

    ws.authenticated = true;
    ws.user = user;

    comp_and_send(ws, {
      type: "welcome",
      playerId: ws.playerId,
      login: user.login,
    });

    return res.json({
      ok: true,
      user: {
        id: user.id,
        login: user.login,
      },
    });
  } catch (err) {
    console.log(err);

    return res.status(500).json({
      ok: false,
      error: "serverError",
    });
  }
});
router.post("/api/login", async (req, res) => {
  try {
    const { playerId, login, password } = req.body;

    if (!playerId || !login || !password) {
      return res.status(400).json({
        ok: false,
        error: "missingFields",
      });
    }
    const userAgent = req.get("User-Agent") || "unknown";
    const ws = playerSockets[playerId];

    if (!ws) {
      return res.status(404).json({
        ok: false,
        error: "playerNotConnected",
      });
    }

    const user = database.users.find(
      (u) => u.login.toLowerCase() === login.toLowerCase(),
    );

    if (!user) {
      return res.status(401).json({
        ok: false,
        error: "invalidCredentials",
      });
    }

    console.log(
      `LOGGIN ATTEMPT FOR: ${JSON.stringify(user)} wich password input\n-# ${encryptPassword(password)}} ua=${userAgent}`,
    );

    var pass_check = user.password;
    const realPassword = pass_check;

    if (realPassword !== encryptPassword(password)) {
      return res.status(401).json({
        ok: false,
        error: "invalidCredentials",
      });
    }

    ws.authenticated = true;
    ws.user = user;

    comp_and_send(ws, {
      type: "welcome",
      playerId: ws.playerId,
      login: user.login,
    });

    return res.json({
      ok: true,
      user: {
        id: user.id,
        login: user.login,
      },
    });
  } catch (err) {
    console.log(err);

    return res.status(500).json({
      ok: false,
      error: "serverError",
    });
  }
});
// ---------------------------------------------------------------------------
// Chat word filter (env: bad_words)
//
// bad_words={"warn":["regex","badword"],"block":[],"mute":[]}
//   warn  - message IS still sent; the sender gets a warning in the same HTTP reply
//   block - message is NOT sent (403), plus a stream event (popup) for the sender
//   mute  - like block, plus the sender cannot chat for bad_words_mute_minutes
//           (env, default 10, max 1440). Mutes are tracked per playerId.
//
// Entries are case-insensitive. A plain word (letters / digits / spaces only) matches
// WHOLE words only; anything else is used as a regex as-is. If several lists match,
// the strictest wins (mute > block > warn). Read once on start (restart to change it).
// ---------------------------------------------------------------------------
const BAD_WORD_LEVELS = ["mute", "block", "warn"]; // strictest first

// POST /api/message delivers the chat line to `player_id` (see targetPlayer below), so by
// default that id is the RECIPIENT and the sender is the other player in the session.
// If your client sends its OWN id as player_id, set this to false.
const CHAT_PLAYER_ID_IS_RECIPIENT = true;

function compileBadWord(entry) {
  const srcText = String(entry ?? "").trim();
  if (!srcText) return null;
  const isPlain = /^[\p{L}\p{N}\s'_-]+$/u.test(srcText);
  const body = isPlain
    ? "(?<![\\p{L}\\p{N}])" +
      srcText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+") +
      "(?![\\p{L}\\p{N}])"
    : srcText;
  for (const flags of ["iu", "i"]) {
    try {
      return { source: srcText, re: new RegExp(body, flags) };
    } catch (e) {}
  }
  process.stderr.write("bad_words: invalid pattern skipped: " + srcText + "\n");
  return null;
}

function parseBadWordsEnv() {
  const out = { warn: [], block: [], mute: [] };
  const raw = process.env.bad_words;
  if (!raw) return out;
  let cfg;
  try {
    cfg = JSON.parse(raw);
  } catch (e) {
    process.stderr.write("bad_words env is not valid JSON: " + e.message + "\n");
    return out;
  }
  for (const level of BAD_WORD_LEVELS) {
    out[level] = (Array.isArray(cfg?.[level]) ? cfg[level] : [])
      .map(compileBadWord)
      .filter(Boolean);
  }
  return out;
}

const badWords = parseBadWordsEnv();
const BAD_WORDS_MUTE_MS =
  Math.min(Math.max(Number(process.env.bad_words_mute_minutes) || 10, 1), 1440) * 60 * 1000;
console.log(
  `[ChatFilter] loaded warn=${badWords.warn.length} block=${badWords.block.length} mute=${badWords.mute.length}, mute length ${BAD_WORDS_MUTE_MS / 60000} min`,
);

// remove invisible characters / compatibility forms people use to dodge filters
function normalizeForFilter(s) {
  return String(s).normalize("NFKC").replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, "");
}

function checkBadWords(text) {
  const variants = [text, normalizeForFilter(text)];
  for (const level of BAD_WORD_LEVELS) {
    for (const entry of badWords[level]) {
      if (variants.some((v) => entry.re.test(v))) return { level, pattern: entry.source };
    }
  }
  return null;
}

// Mutes are remembered per playerId ("p:<id>") AND per ip sha ("i:<sha256(ip)>"), so a page
// refresh (= new playerId) does not clear a mute. Memory only, expired entries are swept.
// Note: everybody behind the same public IP (NAT, school, VPN) shares the "i:" mute.
const chatMutes = new Map(); // key -> mute end (ms)
function muteEnd(key) {
  const until = chatMutes.get(key);
  if (!until) return 0;
  if (until <= Date.now()) {
    chatMutes.delete(key);
    return 0;
  }
  return until;
}
// returns { until, seconds } or null
function getChatMute(playerId, ipHash) {
  const until = Math.max(muteEnd(`p:${playerId}`), ipHash ? muteEnd(`i:${ipHash}`) : 0);
  return until ? { until, seconds: Math.ceil((until - Date.now()) / 1000) } : null;
}
function setChatMute(playerId, ipHash, until) {
  chatMutes.set(`p:${playerId}`, until);
  if (ipHash) chatMutes.set(`i:${ipHash}`, until);
}
intervals.push(
  setInterval(() => {
    const now = Date.now();
    for (const [id, until] of chatMutes) if (until <= now) chatMutes.delete(id);
    for (const [id, until] of chatMuteNoticed) if (until <= now) chatMuteNoticed.delete(id);
  }, 60 * 1000),
);

// The HTTP request comes from whoever typed the message, so when exactly ONE player of the
// session has that ip sha, that player is the sender (no guessing needed). Otherwise (same ip
// for both players, e.g. local testing) fall back to the player_id convention below.
function resolveChatSender(session, targetPlayer, reqIpHash) {
  const mine = session.players.filter((p) => p.ip_hash && p.ip_hash === reqIpHash);
  if (mine.length === 1) return mine[0];
  if (!CHAT_PLAYER_ID_IS_RECIPIENT) return targetPlayer;
  return session.players.find((p) => p !== targetPlayer) || targetPlayer;
}

// Same tag structure as the patchnotes template (ping_news.txt), just without update-specific parts.
function buildModerationTemplate({ title, text, color = "#FF6666" }) {
  return [
    "<small_text.text>",
    "GWENT / MODERATION",
    "</small_text.text>",
    "",
    "<images.banner>",
    "img/web/bar_red.png",
    "</images.banner>",
    "",
    "<box.lines_outline_hex>",
    color,
    "</box.lines_outline_hex>",
    "",
    "<box.title>",
    title,
    "</box.title>",
    "",
    "<box.text>",
    text,
    "</box.text>",
    "",
    "<button.name>",
    "OK",
    "</button.name>",
    "",
    "<restart>",
    "false",
    "</restart>",
  ].join("\n");
}

function formatMuteLength(seconds) {
  const m = Math.ceil(seconds / 60);
  return m <= 1 ? "1 minute" : `${m} minutes`;
}

// Stream entry look (fields read by patchnotes.js handleStreamMessage):
//   icon      -> img/patchnotes/<id>.svg (falls back to the "news" icon) or "custom!<url>"
//   advenced  -> optional big picture row, same shape as in index.json, e.g.
//                { bigpicture: "img/patchnotes/bigpicture/_mod.png", own_size: true,
//                  size: { width_px: 360, height_px: 50 }, color_loading: { box_outlines: "#FF6666" },
//                  color_post: { countdown: "#A1A1A1" }, ifcountown__cords: "2 left, 4 bottom" }
// "news" is not a shipped icon file; "bell" is always there (the bell button uses it).
// Override with env bad_words_icon=<icon id> or bad_words_icon=custom!<image url>.
const MOD_STREAM_ICON = process.env.bad_words_icon || "bell";
const MOD_STREAM_ADVENCED = null;
const MOD_BLOCK_NOTICE_MS = 60 * 1000; // a block notice stays in the inbox this long (no countdown)

// playerId -> mute end the player was already shown the popup for. A player who refreshed
// (new playerId) but is still muted by IP has not seen it yet, see the mute check below.
const chatMuteNoticed = new Map();

// Stream popup for block / mute. `until` = mute end (mute only).
function pushModerationStream(offender, level, until) {
  try {
    const title = level === "mute" ? "You have been muted" : "Message blocked";
    // mute: the notice lives exactly as long as the mute and shows a live countdown
    // (entry countdown + a countdown token inside the text). block: short notice, no countdown.
    const endIso = new Date(until || Date.now() + MOD_BLOCK_NOTICE_MS).toISOString();
    const text =
      level === "mute"
        ? `Your message contained language that is not allowed, so you are **muted from chat for ${formatMuteLength(Math.ceil((until - Date.now()) / 1000))}**.\n<fat1>\nYou can chat again in: !countdown_mm_ss_letzeros:true_"now":${endIso}!\n<fat1>\nPlease keep the chat civilized.`
        : "Your message was **not sent** because it contains language that is not allowed.\n<fat1>\nPlease keep the chat civilized.";
    pushStreamMessage(offender.playerId, {
      type: "moderation",
      action: level,
      reason: "bad_word",
      title,
      icon: MOD_STREAM_ICON,
      display: "modal",
      autodisplay: true, // pops up right away
      showCountdown: level === "mute",
      ...(MOD_STREAM_ADVENCED ? { advenced: MOD_STREAM_ADVENCED } : {}),
      content: buildModerationTemplate({ title, text }),
      until: endIso,
      expire: endIso,
    });
    if (level === "mute") chatMuteNoticed.set(String(offender.playerId), until);
  } catch (e) {
    console.error("[ChatFilter] stream event failed", e);
  }
}

// Applies warn / block / mute to the sender. The caller must not send the chat message.
function moderateChat(offender, sessionId, verdict, ipHash) {
  const { level, pattern } = verdict;
  let until = 0;
  let seconds = 0;
  if (level === "mute") {
    seconds = Math.round(BAD_WORDS_MUTE_MS / 1000);
    until = Date.now() + BAD_WORDS_MUTE_MS;
    setChatMute(offender.playerId, ipHash || offender.ip_hash, until);
  }

  // This text goes back in the HTTP 403 body only. The offender gets NO socket notice for it,
  // otherwise the chat shows every message twice (socket handler + HTTP handler).
  const noticeText =
    level === "mute"
      ? `Your message was not sent and you are muted for ${formatMuteLength(seconds)}: it contains language that is not allowed.`
      : level === "block"
        ? "Your message was blocked: it contains language that is not allowed."
        : "Warning: your message contains language that is not allowed. It was sent this time, please keep the chat civilized.";

  // When somebody gets muted the other player(s) in the session are told over the socket.
  if (level === "mute") {
    const session = sessions[sessionId];
    for (const p of session?.players || []) {
      if (p === offender) continue;
      try {
        comp_and_send(p, {
          type: "moderation",
          action: "opponent_muted",
          reason: "opponent_muted",
          message: `Your opponent was muted from chat for ${formatMuteLength(seconds)}.`,
          session_id: sessionId,
          player_id: p.playerId,
          until,
          seconds,
        });
      } catch (e) {
        console.error("[ChatFilter] opponent notice failed", e);
      }
    }
  }

  if (level !== "warn") pushModerationStream(offender, level, until);

  console.log(`[ChatFilter] ${level} player=${offender.playerId} pattern=${pattern}`);
  return { level, seconds, until, message: noticeText };
}

router.post("/api/message", (req, res) => {
  const { session_id, player_id, message, type } = req.body;

  // Basic validation
  if (!session_id || !player_id) {
    return res.status(400).json({
      error: "session_id and player_id required",
    });
  }

  // Only allow chat messages
  if (type !== "chat") {
    return res.status(403).json({
      error: "You are not allowed to use that type!!!",
    });
  }

  // Session validation
  const session = sessions[session_id];
  if (!session) {
    return res.status(404).json({
      error: "Session not found",
    });
  }

  // Player validation
  const targetPlayer = session.players.find((p) => p.playerId === player_id);

  if (!targetPlayer) {
    return res.status(404).json({
      error: "Player not found in session",
    });
  }

  // Message validation
  if (typeof message !== "string") {
    return res.status(400).json({
      error: "Message must be text",
    });
  }
  // ---- RATE LIMIT (1 second) ----
  const key = `${session_id}:${player_id}`;
  const now = Date.now();

  if (lastMessageTime[key] && now - lastMessageTime[key] < 1000) {
    return res.status(429).json({
      error: "You're sending messages too fast",
    });
  }

  lastMessageTime[key] = now;

  // ---- MUTE CHECK ----
  const reqIpHash = sha256(getClientIp(req));
  const offender = resolveChatSender(session, targetPlayer, reqIpHash);
  const mute = getChatMute(offender.playerId, reqIpHash);
  if (mute) {
    if (chatMuteNoticed.get(String(offender.playerId)) !== mute.until) {
      pushModerationStream(offender, "mute", mute.until);
    }
    return res.status(403).json({
      ok: false,
      moderated: true,
      error: "muted",
      action: "mute",
      message: `You are muted for another ${formatMuteLength(mute.seconds)}.`,
      secondsLeft: mute.seconds,
      until: mute.until,
    });
  }

  // Trim whitespace
  let cleanMessage = message.trim();

  // Remove control / weird invisible chars
  cleanMessage = cleanMessage.replace(/[\x00-\x1F\x7F-\x9F]/g, "");

  // Collapse excessive spaces
  cleanMessage = cleanMessage.replace(/\s{2,}/g, " ");

  // Limit message length
  const MAX_MESSAGE_LENGTH = 400;

  if (cleanMessage.length === 0) {
    return res.status(400).json({
      error: "Message cannot be empty",
    });
  }

  if (cleanMessage.length > MAX_MESSAGE_LENGTH) {
    return res.status(400).json({
      error: `Message too long (max ${MAX_MESSAGE_LENGTH} characters)`,
    });
  }

  // Optional: block suspicious unicode spam
  // Allows normal unicode text/emojis while filtering odd chars
  const suspiciousPattern = /[\u202E\u202D\u2066-\u2069]/g;

  cleanMessage = cleanMessage.replace(suspiciousPattern, "");

  // ---- WORD FILTER (env bad_words) ----
  const verdict = checkBadWords(cleanMessage);
  let warning = null;
  if (verdict) {
    const result = moderateChat(offender, session_id, verdict, reqIpHash);
    if (result.level === "warn") {
      // warn: the message still goes out, the warning travels back in the 200 reply
      warning = result.message;
    } else return res.status(403).json({
      ok: false,
      moderated: true,
      error: "messageModerated",
      action: result.level,
      message: result.message,
      secondsLeft: result.seconds || null,
      until: result.until || null,
    });
  }

  const payload = {
    type: "chat",
    message: cleanMessage,
    session_id,
    player_id,
  };
  const payload_out = {
    message: cleanMessage,
  };

  try {
    comp_and_send(targetPlayer, payload);

    // Return sent message too
    return res.json({
      ok: true,
      sent: payload_out,
      ...(warning ? { moderated: true, action: "warn", warning } : {}),
    });
  } catch (e) {
    console.error(e);

    return res.status(500).json({
      error: "Failed to send message",
    });
  }
});

// Clients call this when auth keeps failing (server told them persistent:true).
const bugReportLast = new Map(); // ip -> last report time
router.post("/api/bug-report", express.json({ limit: "8kb" }), (req, res) => {
  const ip = getClientIp(req);
  const now = Date.now();
  if (now - (bugReportLast.get(ip) || 0) < 60 * 1000) return res.sendStatus(429);
  bugReportLast.set(ip, now);
  if (bugReportLast.size > 5000) bugReportLast.clear();
  const b = req.body || {};
  const clean = (v, n) => String(v ?? "").slice(0, n);
  console.error(
    `[BUG REPORT] kind=${clean(b.kind, 40)} reason=${clean(b.reason, 40)} count=${Number(b.count) || 0} ip=${ip} ua=${clean(b.userAgent, 200)} page=${clean(b.page, 200)} lang=${clean(b.lang, 20)} hasToken=${!!b.hasToken} hsErr=${clean(b.hsErr, 300)}`,
  );
  res.sendStatus(204);
});

router.post("/api/github", async (req, res) => {
  const { key } = req.query;
  if (key !== process.env.ADMIN_ENDPOINT_LOGIN) return res.sendStatus(401);

  const payload = req.body;
  const repo = payload.repository;
  const repoFull = repo?.full_name;

  if (!repoFull) return res.sendStatus(200);

  // 1) Push webhook: store the push details
  if (payload.ref && payload.after && Array.isArray(payload.commits)) {
    const files = [];
    for (const c of payload.commits) {
      for (const f of [
        ...(c.added || []),
        ...(c.modified || []),
        ...(c.removed || []),
      ]) {
        files.push({ filename: f });
      }
    }

    recentPushes.set(payload.after, {
      sha: payload.after,
      before: payload.before,
      files,
      commits: payload.commits,
      repo: repoFull,
      ref: payload.ref,
      time: Date.now(),
    });

    console.log("[PUSH] saved:", payload.after, "files:", files.length);

    // New commit -> block NEW lobbies until the deployment reports back (or 3 min pass).
    // Skipped for branch deletions, empty pushes and known-issue-only pushes
    // (those never restart clients, so there is nothing to protect).
    if (!payload.deleted && payload.commits.length > 0 && !isSilentKnownIssueUpdate(files)) {
      lockLobbiesForUpdate(payload.after);
    }
    return res.sendStatus(200);
  }

  // 2) Deployment status webhook
  const depState = payload.deployment_status?.state;
  if (depState === "waiting") {
    // deployment is waiting for a reviewer to approve it -> block NEW lobbies
    // (keeps the timer of the push that already locked; only starts one if none is running)
    if (!isUpdateReviewPending()) lockLobbiesForUpdate(payload.deployment?.sha);
    return res.sendStatus(200);
  }
  if (["failure", "error", "inactive"].includes(depState)) {
    // rejected / failed / superseded -> nothing will be deployed, unlock
    unlockLobbiesForUpdate(`deployment ${depState}`);
    return res.sendStatus(200);
  }
  if (depState !== "success") {
    return res.sendStatus(200);
  }
  // approved and deployed: release the lock before the restart notices go out
  unlockLobbiesForUpdate("deployment success");

  const deployment = payload.deployment;
  const sha = deployment?.sha;
  if (!sha) return res.sendStatus(200);

  console.log("Pages deployed:", sha);

  // Try cached push first
  const cachedPush = recentPushes.get(sha);

  let files = cachedPush?.files || [];

  // If not cached, fall back to GitHub compare API or commit API
  if (!files.length) {
    const base = deployment?.payload?.before || null;

    if (base) {
      const compareResponse = await fetch(
        `https://api.github.com/repos/${repoFull}/compare/${base}...${sha}`,
        {
          headers: {
            Authorization: `Bearer ${process.env.PATCHES_GIT}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "GWENT-Server",
          },
        },
      );

      const compareBody = await compareResponse.json();
      files = (compareBody.files || []).map((f) => ({ filename: f.filename }));
    } else {
      const commitResponse = await fetch(
        `https://api.github.com/repos/${repoFull}/commits/${sha}`,
        {
          headers: {
            Authorization: `Bearer ${process.env.PATCHES_GIT}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "GWENT-Server",
          },
        },
      );

      const body = await commitResponse.json();
      files = (body.files || []).map((f) => ({ filename: f.filename }));
    }
  }

  const silentKnownIssueUpdate = isSilentKnownIssueUpdate(files);

  // Save latest deploy info either way
  console.log(
    "[DEPLOY] sha:",
    sha,
    "silentKnownIssueUpdate:",
    silentKnownIssueUpdate,
  );

  if (silentKnownIssueUpdate) {
    // Update any internal state you need here, but do NOT broadcast to clients.
    // This avoids pointless client restarts.
    return res.sendStatus(200);
  }

  // Normal patchnotes broadcast path below
  const commitResponse = await fetch(
    `https://api.github.com/repos/${repoFull}/commits/${sha}`,
    {
      headers: {
        Authorization: `Bearer ${process.env.PATCHES_GIT}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "GWENT-Server",
      },
    },
  );

  const commit = await commitResponse.json();
  const commiter = commit?.commit?.author?.name ?? "Unknown";
  const commiterIcon = commit?.author?.avatar_url ?? "";
  const commitMessage = commit?.commit?.message ?? "Message Failed";

  const ping = await fetch(
    `https://theredmineword.github.io/GWENT/change/web-only/ping_news.txt?random=${repoFull}_${sha}`,
  );

  if (!ping.ok) {
    console.log("No patchnote template");
    return res.sendStatus(200);
  }

  let message = await ping.text();

  const filesText = (files || [])
    .map((file) => `• ${file.filename}`)
    .join("\n");

  const vars = {
    commiter,
    "commiter.icon": commiterIcon,
    commit: sha.substring(0, 7),
    "commit.full": sha,
    commits: commitMessage,
    files: filesText,
    repo: repo.name,
    branch: deployment.ref ?? "main",
    compare: `https://github.com/${repoFull}/compare/${sha}^...${sha}`,
    time: new Date().toISOString(),
  };

  for (const [k, v] of Object.entries(vars)) {
    message = message.replaceAll(`{{${k}}}`, String(v));
  }

  const packet = JSON.stringify({
    type: "show_patchnotes",
    content: message,
  });

  // Players sitting in a 2+ player session get a DIFFERENT message type: the client
  // ends the running game as a stalemate (draw) and then restarts. Everybody else
  // (no session / lobby with a single player) keeps the normal patchnotes flow.
  const stalematePacket = JSON.stringify({
    type: "update_stalemate_restart",
    content: message,
    reason: "server_update",
    result: "stalemate",
  });

  let sent = 0;
  let sentStalemate = 0;
  for (const ws of players) {
    const sess = ws.sessionId && sessions[ws.sessionId];
    if (isMatchSession(sess)) {
      if (comp_and_send(ws, stalematePacket)) sentStalemate++;
    } else if (comp_and_send(ws, packet)) {
      sent++;
    }
  }

  console.log(`sent to: ${sent} players (+${sentStalemate} in 2-player sessions got stalemate-restart)`);
  res.sendStatus(200);
});
function broadcastToSession(sessionId, payload) {
  console.log(`broadcastToSession() ${sessionId}, ${payload}`);
  const session = sessions[sessionId];
  if (!session) return false;
  session.players.forEach((player) => {
    try {
      console.log(`Sending mod msg to ${JSON.stringify(player.playerId)}`);
      // [FIX] comp_and_send routes through the player's peer (queues during the grace period)
      comp_and_send(player, {
        type: "moderation",
        message: payload || null,
        session_id: sessionId,
        player_id: player.playerId,
      });
    } catch (e) {
      console.log(`Broadcast error: ${JSON.stringify(e)}`);
    }
  });

  return true;
}
riskinfo = "{}";

// ---- ghost sockets (failed auth) ----
const GHOST_MAX_PER_IP = 3;
const GHOST_TTL_MS = 2 * 60 * 1000;
const AUTH_FAIL_WINDOW_MS = 10 * 60 * 1000;
const AUTH_FAIL_BUG_THRESHOLD = 3;
const AUTH_MESSAGES = {
  missing_auth: "Authentication is missing. Please reload the page and try again.",
  invalid_auth: "Authentication failed or expired. Please reload the page and try again.",
};

// The socket is NOT dropped and never becomes a player: it is never added to players /
// sessions / sock peers. It receives one JSON explaining why, then is ignored (only the
// keep-alive ping is answered, so the client does not start reconnect storms).
function ghostConnection(ws, ip, reason) {
  const now = Date.now();
  let rec = authFailByIp.get(ip);
  if (!rec || now - rec.first > AUTH_FAIL_WINDOW_MS) rec = { count: 0, first: now };
  rec.count++;
  authFailByIp.set(ip, rec);
  const persistent = rec.count >= AUTH_FAIL_BUG_THRESHOLD;
  if (persistent) {
    console.error(
      `[BUG] Persistent auth handshake failure: ip=${ip} reason=${reason} count=${rec.count} in ${Math.round((now - rec.first) / 1000)}s`,
    );
  }

  ws.ghost = true;
  ws._ghostIp = ip;
  ghostSockets.add(ws);

  const ttl = setTimeout(() => { try { ws.terminate(); } catch (e) {} }, GHOST_TTL_MS);
  if (ttl.unref) ttl.unref();
  ws.on("message", (raw, isBinary) => {
    // answer keep-alive ("1" -> "2") only; everything else is ghosted
    if (!isBinary && String(raw) === "1") { try { ws.send("2"); } catch (e) {} }
  });
  ws.on("error", () => {});
  ws.on("close", () => { clearTimeout(ttl); ghostSockets.delete(ws); });

  // sock.send on an untracked ws = plain compressed JSON frame (same format as every other message)
  sock.send(ws, {
    type: "auth_failed",
    reason,
    message: AUTH_MESSAGES[reason],
    attempt: rec.count,
    persistent,       // true => client should report this as a bug
    report_bug: persistent,
  });
}
if (!authFailSweep) {
  authFailSweep = setInterval(() => {
    const now = Date.now();
    for (const [ip, rec] of authFailByIp) if (now - rec.first > AUTH_FAIL_WINDOW_MS) authFailByIp.delete(ip);
  }, 60 * 1000);
  if (authFailSweep.unref) authFailSweep.unref();
}

upgradeHandler = (req, socket, head) => {
  try {
    const host = req.headers.host;
    const origin = req.headers.origin;
    const referer = req.headers.referer;

    if (isBlockedDomain(host) || isBlockedDomain(origin) || isBlockedDomain(referer)) {
      console.log(
        `[TrafficMonitor] Blocked WebSocket upgrade host=${host} origin=${origin} referer=${referer}`
      );

      if (!socket.destroyed) {
        socket.write(
          "HTTP/1.1 403 Forbidden\r\n" +
          "Connection: close\r\n" +
          "\r\n"
        );
        socket.destroy();
      }
      return;
    }

    // auth token issued by /api-js/handshake.js must be in ?auth=
    let authOk = false;
    try {
      const authToken = new URL(req.url, "http://x").searchParams.get("auth");
      authOk = handshake.verifyToken(authToken, getClientIp(req));
      const why = handshake.checkToken(authToken, getClientIp(req));
      if (why !== "ok") {
        console.log(
          `[Handshake] ${why} ip=${getClientIp(req)} lang=${String(req.headers["accept-language"] || "?").slice(0, 40)} resume=${req.url.includes("resume=")} ua=${req.headers["user-agent"]}`,
        );
      }
    } catch (e) {
      console.log("[Handshake] check failed:", e && e.message);
    }
    if (!authOk) {
      const ip = getClientIp(req);
      console.log(`[Handshake] Bad/missing auth ip=${ip} -> ghosting socket`);
      let rawTok = null;
      try { rawTok = new URL(req.url, "http://x").searchParams.get("auth"); } catch (e) {}
      const reason = !rawTok || rawTok === "N/A" ? "missing_auth" : "invalid_auth";

      // too many ghosts from one IP: now really drop (resource protection)
      let ipGhosts = 0;
      for (const g of ghostSockets) if (g._ghostIp === ip) ipGhosts++;
      if (ipGhosts >= GHOST_MAX_PER_IP) {
        if (!socket.destroyed) {
          socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
          socket.destroy();
        }
        return;
      }
      if (upgradedSockets.has(socket)) return;
      upgradedSockets.add(socket);
      wss.handleUpgrade(req, socket, head, (ws) => ghostConnection(ws, ip, reason));
      return;
    }

    // never hand the same socket to ws twice (that error also destroyed the good connection)
    if (upgradedSockets.has(socket)) return;
    upgradedSockets.add(socket);

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  } catch (err) {
    // If this throws unhandled, it takes down the whole process (no
    // uncaughtException handler exists), which looks like a silent crash
    // and can also abort in-flight upgrades for non-blocked hosts if this
    // listener races with another 'upgrade' listener on the same server
    // (e.g. the ws library's own internal listener, if `wss` was created
    // with `{ server }` instead of `{ noServer: true }`).
    console.error("[Upgrade] Unhandled error during upgrade:", err && err.stack ? err.stack : err);
    try {
      if (!socket.destroyed) socket.destroy();
    } catch (e) {}
  }
};
server.on("upgrade", upgradeHandler);
// [FIX] Runs ONLY for brand-new connections. ws.playerId is already set by sock.attach(),
// and the message/close/error handlers are no longer attached here (see handleMessage / cleanupPlayer).
const setupConnection = async (ws, req) => {
  ws.authenticated = false;
  ws.user = null;
  ws.connectedAt = Date.now();

  playerSockets[ws.playerId] = ws;

  // [FIX] HTTP heartbeat disabled: socket.js already does ping/pong + timeout, and with
  // trafficMonitor.firewsclose=true this killed any client that could not reach /api/recive-hearthbeat.

  const ip = getClientIp(req);
  const ip2 = crypto.createHash("sha256").update(ip).digest("hex");
  const ip_censor = ip.replace(
    /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/,
    (_, a, b, c, d) => `${a}.###.###.###`,
  );
  ws.ip_censor = ip_censor; // [FIX] used by handleMessage (no more closure variable)
  ws.ip_hash = ip2; // sha256 of the ip: used to match / remember chat mutes (the raw ip is never stored)
  console.log(`-# Ip connected: ${ip_censor} hash ${ip2}`);
  players.push(ws);

  // optional geo lookup
  let geo = {};

  try {
    const res = await fetch(`http://ip-api.com/json/${ip}`, { signal: AbortSignal.timeout(3000) });
    geo = await res.json();
    geo.query = ip_censor;
    //ws.bot = bot;
    const res2 = await fetch(
      `https://proxycheck.io/v2/${ip}?key=111111-222222-333333-444444&vpn=3&asn=1&risk=2`,
      { signal: AbortSignal.timeout(3000) },
    );
    geo2 = await res2.json();
    geo.risk = {
      vpn: geo2[ip].vpn,
      risk: geo2[ip].risk,
      type: geo2[ip].type,
      proxy: geo2[ip].proxy,
    };
    riskinfo = JSON.stringify({
      vpn: geo2[ip].vpn,
      risk: geo2[ip].risk,
      type: geo2[ip].type,
      proxy: geo2[ip].proxy,
    });
    // geo.geo2 = geo2
  } catch (e) {}

  const country = geo.country || "Unknown";
  country_code = geo.countryCode || "JC";
  const region = geo.regionName || "Unknown";
  const city = geo.city || "Unknown";
  const isp = geo.isp || "Unknown";
  geo.ThatRealIp = ip2;
  const userAgent = req.headers["user-agent"] || "unknown";
  // Send welcome
  //comp_and_send(ws, JSON.stringify({
  // type: 'welcome',
  // playerId: ws.playerId,
  // "_ip": geo
  //}));
  console.log(
    `AUTH REQ\n-# ${JSON.stringify({
      type: "authRequired",
      playerId: ws.playerId,
      _ip: geo,
      _useragent: userAgent,
      needed: auth_needed,
    })}`,
  );
  ws.userAgent = userAgent;
  comp_and_send(
    ws,
    JSON.stringify({
      type: "authRequired",
      playerId: ws.playerId,
      _ip: geo,
      _useragent: userAgent,
      needed: auth_needed,
    }),
  );

  if (!auth_needed) {
    ws.authenticated = true;
    comp_and_send(
      ws,
      JSON.stringify({ type: "welcome", playerId: ws.playerId }),
    );
  }

  console.log(
    `|| Player ${ws.playerId} connected from ${ip_censor} (${country}) | ${region}, ${city} | ISP: ${isp} | Risk: ${JSON.stringify(geo.risk)}\nAuth needed? ${auth_needed}`,
  );

  // Send a welcome message with the player's ID
  // comp_and_send(ws, JSON.stringify({ type: 'welcome', playerId: ws.playerId }));
  console.log(`|| Player ${ws.playerId} connected`);
  console.log(
    JSON.stringify(
      {
        player: ws.playerId,
        ip_censor,
        country: geo.country,
        region: geo.regionName,
        city: geo.city,
        isp: geo.isp,
        org: geo.org,
        timezone: geo.timezone,
        proxy: geo.proxy,
        hosting: geo.hosting,
      },
      null,
      2,
    ),
  );
};

// [FIX] hoisted out of connectionHandler so handleMessage() can use them
let sessiondigitLength = 5;
let custom_server_prefix = "!CUSTOM%s!";
console.warn(`Session digits code ${sessiondigitLength}`);
function sessionIdToJoinCode(sessionId, digitLength = sessiondigitLength) {
// Hash session ID
const hash = crypto.createHash("sha256").update(sessionId).digest();

// Convert first 4 bytes into number
const num = hash.readUInt32BE(0);

// Range for requested digit length
const min = 10 ** (digitLength - 1);
const max = 10 ** digitLength;

// Generate fixed-length code
return ((num % (max - min)) + min).toString();
}

// [FIX] was ws.on("message", ...) inside connectionHandler. Called by sock.onMessage with the
// already-decoded, de-duplicated object (no "_s"). Works for both new and resumed sockets.
function handleMessage(ws, data) {
    const ip_censor = ws.ip_censor || "unknown";
    const msg = JSON.stringify(data);
    const allowedBeforeAuth = ["ping"];

    if (!ws.authenticated && !allowedBeforeAuth.includes(data.type)) {
      if (!auth_needed) {
        ws.authenticated = true;
        comp_and_send(
          ws,
          JSON.stringify({ type: "welcome", playerId: ws.playerId }),
        );
      } else {
        comp_and_send(ws, {
          type: "authRequired",
          playerId: ws.playerId,
          needed: auth_needed,
        });
      }

      return;
    }
    console.log(`|| Message recived: \`\`\`\n${msg}\`\`\``);
    if (data.type === "ping") {
      console.log(`|| Sombody pinged server!!!`);
    }
    if (data.type === "duelClaim") { dcduel.onClaim(ws, data); return; }
    if (data.type === "createSession") {
      const lock = getLobbyLock();
      if (lock.locked) {
        // existing lobbies are kept, only NEW ones are refused
        comp_and_send(ws, {
          type: "lobby_locked",
          reason: lock.reason,
          message: lock.message,
          until: lock.until || null,
        });
        return;
      }
      let duelCtx = null;
      if (data.duel_ticket) {
        duelCtx = dcduel.canCreate(ws, data.duel_ticket);
        if (!duelCtx) {
          comp_and_send(ws, { type: "duelEnd", status: "invalid", reason: "cannot_create", reset: true });
          return;
        }
        if (duelCtx.sessionId && sessions[duelCtx.sessionId]) {
          comp_and_send(
            ws,
            JSON.stringify({
              type: "sessionCreated",
              id: duelCtx.sessionId,
              code: duelCtx.joinCode,
              custom: false,
            }),
          );
          return;
        }
      }
      const conf = !duelCtx && data.custom_server?.active ? data.custom_server.conf : null;

      const sessionId = compressString(
        `Ip:${ip_censor}-PlayerId:${ws.playerId}(${country_code})-Risk:${riskinfo}-IsCustom:${!!conf}\nRandomstring:${generateCode()}`,
      ).toString("base64");

      var a = sessionIdToJoinCode(sessionId, sessiondigitLength);
      const joinCode = `${!!conf ? custom_server_prefix.replace("%s", a) : a}`;

      sessions[sessionId] = {
        id: sessionId,
        joinCode,
        players: [ws],
        playersReady: 0,
        custom: {
          active: !!conf,
          conf: conf || null,
        },
      };

      joinIndex[joinCode] = sessionId;
      ws.sessionId = sessionId;
      if (duelCtx) sessions[sessionId].duelId = duelCtx.id;

      comp_and_send(
        ws,
        JSON.stringify({
          type: "sessionCreated",
          id: sessionId,
          code: joinCode,
          custom: !!sessions[sessionId].custom?.active,
        }),
      );
      if (duelCtx) dcduel.onHostCreated(ws, duelCtx, sessionId, joinCode);
    }

    if (data.type === "cancelSession") {
      const sessionId = data.code;
      if (!sessions[sessionId]) return;
      dcduel.onSessionGone(ws);

      console.log("Try notify all remaining players");
      sessions[ws.sessionId].players.forEach((player) => {
        try {
          if (player === sessions[ws.sessionId].players[0]) return;
          console.log(`${player.id} cancelled try`);
          console.log(`SEND unready session, silent: ${data?.silent || false}`);
          if (`${data?.silent || false}` === `${false}`) {
            comp_and_send(player, {
                  type: "sessionUnready",
                  reason: "sessionCancelled",
                });
          }
        } catch (e) {
          console.error("cancelSession notify error:", e);
        }
      });

      console.log(`|| Player ${ws.playerId} cancelled Session ${sessionId}`);
      if (dcapi) {
        dcapi
          .onPlayerLeftSession(ws, sessionId)
          .catch((e) => console.error("[dcapi] onPlayerLeftSession error", e));
      }
      try {
        delete joinIndex[sessions[ws.sessionId].joinCode];
      } catch (e) {}
      delete sessions[ws.sessionId];
    }

    if (data.type === "leaveSession") {
      const sessionId = data.code;
      if (!sessions[sessionId]) return;
      dcduel.onSessionGone(ws);

      console.log(`|| Player ${ws.playerId} left Session ${sessionId}`);
      if (dcapi) {
        dcapi
          .onPlayerLeftSession(ws, sessionId)
          .catch((e) => console.error("[dcapi] onPlayerLeftSession error", e));
      }
      sessions[sessionId].players = sessions[sessionId].players.filter(
        (player) => player !== ws,
      );
      broadcastToSession(
        ws.sessionId,
        `Player ${ws.playerId} left the session`,
      );
    }

    // manual hand sync dump to opponent

    if (data.type === "joinSession") {
      let joinCode = null;
      let sessionId = false;
      try {
        joinCode = data.sessionId;

        sessionId = joinIndex[joinCode];
      } catch (e) {
        console.log("err session id", e);
        comp_and_send(
          ws,
          JSON.stringify({
            type: "sessionInvalid",
          }),
        );
        return;
      }
      try {
        if (!sessionId) {
          comp_and_send(
            ws,
            JSON.stringify({
              type: "sessionInvalid",
            }),
          );
          return;
        }
      } catch (e) {
        console.log("err session id", e);
        comp_and_send(
          ws,
          JSON.stringify({
            type: "sessionInvalid",
          }),
        );
        return;
      }

      const session = sessions[sessionId];

      if (session.duelId && !dcduel.allowJoin(ws, session)) {
        comp_and_send(ws, JSON.stringify({ type: "sessionFull" }));
        return;
      }

      if (session.players.length >= 2) {
        comp_and_send(
          ws,
          JSON.stringify({
            type: "sessionFull",
          }),
        );
        return;
      }

      session.players.push(ws);

      ws.sessionId = sessionId;

      comp_and_send(
        ws,
        JSON.stringify({
          type: "sessionJoined",
          code: joinCode,
          id: sessionId,
          custom: !!session.custom?.active,
        }),
      );
      sessions[sessionId].players.forEach((player, index) => {
        comp_and_send(player, { type: "sessionReady", player: index + 1 });
      });

      console.log(`Player joined ${joinCode}`);
      broadcastToSession(
        ws.sessionId,
        `Session ${ws.sessionId} chat is now active. Please keep conversations civilized. Session IDs and player IDs may later be linked via logs!`,
      );
    }

    if (data.type === "gameStart") {
      if (ws.sessionId && sessions[ws.sessionId]) {
        const session = sessions[ws.sessionId];
        if (!sessions[ws.sessionId]?.firstPlayer) {
          //        broadcastToSession(
          //         ws.sessionId,
          //         `Game started! Good Luck Everyone!!`,
          //       );

          const firstPlayer = pickFirstPlayer(session);
          sessions[ws.sessionId].firstPlayer = firstPlayer;
          sessions[ws.sessionId].special = "";
          //console.log(`Random coing ${JSON.stringify(random_coin)}`)
          for (const special of random_coin) {
            var roll = Math.random() * 100;
            if (process.env?.deep_log_coin ?? false) {
              console.warn(
                "Roll/chance",
                roll,
                special.chance,
                "  ",
                roll < special.chance,
              );
            }
            if (roll < special.chance) {
              sessions[ws.sessionId].special = special.val;
              break; // Stop after the first matching special
            }
          }
          console.log(
            `First player (coinflip) ${JSON.stringify(firstPlayer)}${sessions[ws.sessionId].special || ""}`,
          );
        }
        console.log("firstPlayer = ", sessions[ws.sessionId].firstPlayer);
        session.players.forEach((player) => {
          comp_and_send(player, {
                type: "coinToss",
                player: sessions[ws.sessionId].firstPlayer,
                special: sessions[ws.sessionId].special,
              });
        });
      }
    }

    if (data.type === "initial_reDraw") {
      try {
        delete sessions[ws.sessionId].firstPlayer;
        delete sessions[ws.sessionId].special;
      } catch (e) {}
      if (ws.sessionId && sessions[ws.sessionId]) {
        const session = sessions[ws.sessionId];
        session.playersReady += 1;

        console.log(
          `|| Players ready in session ${ws.sessionId}: ${session.playersReady}`,
        );

        if (session.playersReady === 2) {
          session.players.forEach((player) => {
            comp_and_send(player, { type: "start" });
          });
          session.playersReady = 0;
          session.inGame = true;
        }
      }
    }
if (data.type === "headlesschicken__softlock") {
  const session = ws.sessionId && sessions[ws.sessionId];
  if (!isMatchSession(session)) return;

  const now = Date.now();
  if (session.softlockAt && now - session.softlockAt < 10000) return;
  session.softlockAt = now;

  console.log(
    `[SOFTLOCK] reported by ${ws.playerId} in session ${ws.sessionId}, sending stalemate restart`,
  );
  for (const player of session.players) {
    comp_and_send(player, {
      type: "update_stalemate_restart",
      hc: true,
      reason: "softlock",
      result: "stalemate",
    });
  }
  return;
}

if (data.type === "shuffleRequest") {
  comp_and_send(ws, shuffleInfo(ws, data));
  return;
}

if (data.type === "matchResult") recordLossStreak(sessions[ws.sessionId], data.winner_id);

if (data.type === "matchResult") dcduel.onMatchResult(ws, data);

if (data.type === "matchResult" && dcapi) {
  try {
    dcapi.onMatchResult(ws, data);
  } catch (e) {
    console.error("[dcapi] onMatchResult error", e);
  }
}

if (data.type === "discord_dm_me") {
  if (dcapi) {
    try {
      dcapi.onDmRequest(ws, data);
    } catch (e) {
      console.error("[dcapi] onDmRequest error", e);
    }
  }
  return;
}

    // Relay messages to the other player in the same session (allowlist, see CLIENT_RELAY_TYPES)
    if (String(data.type).startsWith("op_scan") && !sessions[ws.sessionId])
      console.log(`[OPSCAN] dropped ${data.type} from ${ws.playerId}: not in a session`);

    if (ws.sessionId && sessions[ws.sessionId]) {
      const relaySession = sessions[ws.sessionId];
      const packet = sanitizeRelay(ws, data, relaySession);
      if (!packet) return;
      (relaySession.players || []).forEach((player) => {
        if (player !== ws) {
          comp_and_send(player, packet);
        }
      });
    }
  }

// [FIX] was ws.on("close") / ws.on("error") inside connectionHandler. Now called from the
// onDisconnect hook, i.e. only after the reconnect grace period ended (or the client left with code 4000).
function cleanupPlayer(ws) {
    clearInterval(ws.heartbeatInterval);
    dcduel.onDisconnect(ws);
    if (dcapi) {
      dcapi
        .onDisconnect(ws)
        .catch((e) => console.error("[dcapi] onDisconnect error", e));
    }
    console.log(`|| Player ${ws.playerId} disconnected`);
    delete playerSockets[ws.playerId];
    // Check if the player has an active session
    if (ws.sessionId && sessions[ws.sessionId]) {
      const session = sessions[ws.sessionId];

      // Check if the player is the creator of the session
      if (session.players[0] === ws) {
        // If the creator disconnects, delete the session
        console.log(
          `|| Deleting session ${ws.sessionId} because the creator left`,
        );
        if (session.players.length > 1) {
          try {
            // session.players[1].send(compressPayload(JSON.stringify({ type: 'unReady' })));
            comp_and_send(session.players[1], { type: "sessionUnready" });
          } catch (e) {
            console.log("Err", e);
          }
        }
        try {
          delete joinIndex[sessions[ws.sessionId].joinCode];
        } catch (e) {}
        delete sessions[ws.sessionId];
      } else {
        try {
          // If a non-creator disconnects, remove them from the session and notify the creator
          session.players = session.players.filter((player) => player !== ws);
          comp_and_send(session.players[0], { type: "unReady" });
          comp_and_send(session.players[0], { type: "sessionUnready" });
          console.log(
            `|| Player ${ws.playerId} left the session ${ws.sessionId}`,
          );
          broadcastToSession(
            ws.sessionId,
            `Player ${ws.playerId} left the session`,
          );
        } catch (e) {
          console.log("Err", e);
        }
      }
    }

    // Remove the player from the players list
    players = players.filter((player) => player !== ws);
}

const onConnection = (ws, req) => {
  // [FIX] attach() assigns ws.playerId (synchronous generatePlayerId) - it used to receive a Promise
  const { resumed } = sock.attach(ws, req, () => generatePlayerId(req));

  if (!resumed) {
    setupConnection(ws, req).catch((e) => console.error("[setupConnection]", e));
  }
  // both new and resumed sockets must register the app-level handler
  sock.onMessage(ws, (data) => handleMessage(ws, data));
};
wss.on("connection", onConnection);
listeners.push(onConnection);

// [FIX] hooks live here (inside start()) so they can see sessions/players/playerSockets
sock.init({
  onLost: (ws, graceMs) => {
    console.log(`|| Player ${ws.playerId} lost connection, waiting ${graceMs}ms`);
  },
  onResume: (newWs, oldWs) => {
    newWs.ip_censor = oldWs.ip_censor;
    newWs.ip_hash = oldWs.ip_hash;
    // [DUELS PATCH] a resumed socket is still the same duel participant
    if (newWs.duelId == null && oldWs.duelId != null) newWs.duelId = oldWs.duelId;
    if (newWs.duelSlot == null && oldWs.duelSlot != null) newWs.duelSlot = oldWs.duelSlot;
    // everything that stored the old ws object must now point at the new one
    playerSockets[newWs.playerId] = newWs;
    players = players.map((p) => (p === oldWs ? newWs : p));
    const s = newWs.sessionId && sessions[newWs.sessionId];
    if (s) s.players = s.players.map((p) => (p === oldWs ? newWs : p));
    console.log(`|| Player ${newWs.playerId} is back`);
  },
  onDisconnect: (ws) => cleanupPlayer(ws),
});


console.log("start lesser log");
(async () => {
  console.log("start higher log");
  await loadDatabase();
  await updateRandomCoin();
  console.log(`## SERVER AWAKE\n-# Date: ${new Date()}`);
})();
};