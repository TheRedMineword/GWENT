'use strict';
const crypto = require('crypto');
const express = require('express');

let dcstate = null;
try { dcstate = require('./dcstate'); } catch (e) { /* optional */ }

const router = express.Router();

const duels = new Map();            // duelId  -> duel
const tickets = new Map();          // ticket  -> { duelId, slot }
const activeByDiscord = new Map();  // discordId -> duelId (one live duel per user)

const DEFAULT_DURATION_S = 300;
const MIN_DURATION_S = 30;
const MAX_DURATION_S = Number(process.env.DUEL_MAX_DURATION_S) || 24 * 3600;
const DURATION_UNIT_S = String(process.env.DUEL_DURATION_UNIT).toLowerCase() === 'm' ? 60 : 1;
const RESULT_GRACE_MS = 20000;
function dmEnabled() {
  return !!dcstate &&
    String(process.env.dc_bot_integration_use).toLowerCase() === 'true' &&
    String(process.env.DUEL_DM_STALEMATE).toLowerCase() !== 'false';
}
const KEEP_FINISHED_MS = 60 * 60 * 1000;
const MATCHED_STALE_MS = 3 * 60 * 60 * 1000;
const SWEEP_EVERY_MS = 60 * 1000;

let deps = {
  getSessions: () => ({}),
  getJoinIndex: () => ({}),
  getPlayerSockets: () => ({}),
  send: () => false,
  joinSession: () => {},
  dropSession: () => {},
};

function init(d) { deps = { ...deps, ...(d || {}) }; }

// ------------------------------- helpers -----------------------------------

function keyOk(req) {
  const expected = process.env.DUEL_API_KEY;
  if (!expected) return false;
  const given = String(req.get('x-api-key') || req.query.key || (req.body && req.body.key) || '');
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function cleanName(n) {
  const s = String(n == null ? '' : n).replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 32);
  return s || 'Player';
}

const ICON_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
function cleanIcon(u) {
  if (!u) return null;
  try {
    const url = new URL(String(u));
    if (url.protocol !== 'https:' || !ICON_HOSTS.has(url.hostname)) return null;
    const s = url.toString();
    if (s.length > 300 || /["'()\\\s]/.test(s)) return null;
    return s;
  } catch (e) { return null; }
}

function toBool(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'boolean') return v;
  const t = String(v).toLowerCase();
  if (t === 'true' || t === '1' || t === 'yes') return true;
  if (t === 'false' || t === '0' || t === 'no') return false;
  return null;
}

const INFINITE_NUMBERS = [
  'min_hand', 'bonus_every_rounds', 'bonus_every_turns', 'bonus_amount',
  'grave_clear_rounds', 'turns_per_round', 'max_rounds', 'leader_cooldown_turns',
];

function parseJson(v) {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch (e) { return undefined; }
}

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function parseInfinite(raw) {
  if (raw == null || raw === '') return { value: null };
  const flag = toBool(raw);
  if (flag !== null) return { value: flag ? { enabled: true } : null };
  const conf = parseJson(raw);
  if (!isObject(conf)) return { error: 'infinite must be true, false or a JSON object' };

  const out = {};
  for (const [key, value] of Object.entries(conf)) {
    const ok = INFINITE_NUMBERS.includes(key)
      ? Number.isInteger(value) && value >= 0 && value <= 1000
      : key === 'bonus_mode'
        ? value === 'add' || value === 'fill'
        : key === 'count_last_round' && typeof value === 'boolean';
    if (!ok) return { error: 'bad infinite value: ' + key.slice(0, 40) };
    out[key] = value;
  }
  return { value: { ...out, enabled: true } };
}

// ---------------------------------------------------------------------------
// Auto-registration (client <-> discord) is decided PER USER.
//
// Step 1 - "wanted?" (first match wins):
//   a) the API flag for that user:  autoregister1 / autoregister2
//   b) env DUEL_AUTO_REGISTER_IDS=id1,id2,...  -> only these discord ids
//   c) the API default `autoregister`, else env DUEL_AUTO_REGISTER
// Step 2 - CONDITIONS, checked when the client actually connects. All of them
// must pass. Add your own to the array below; each gets (player, duel, ws).
// ---------------------------------------------------------------------------
const AUTO_REGISTER_IDS = new Set(
  String(process.env.DUEL_AUTO_REGISTER_IDS || '').split(',').map((x) => x.trim()).filter(Boolean),
);

const AUTO_REGISTER_CONDITIONS = [
  // optional (DUEL_AUTO_REGISTER_KEEP_EXISTING=true): never replace a link this
  // discord user already has with a DIFFERENT, still-connected client
  (p, d, ws) => {
    if (String(process.env.DUEL_AUTO_REGISTER_KEEP_EXISTING).toLowerCase() !== 'true') return true;
    const existing = dcstate.getPlayerIdForDiscord(p.discordId);
    return !existing || existing === ws.playerId || !deps.getPlayerSockets()[existing];
  },
  // add more, e.g.  (p, d, ws) => d.players[0].discordId === '123...'
];

function wantsAutoRegister(src, slot, discordId) {
  const own = toBool(src['autoregister' + (slot + 1)]);
  if (own !== null) return own;
  if (AUTO_REGISTER_IDS.size) return AUTO_REGISTER_IDS.has(discordId);
  const dflt = toBool(src.autoregister);
  if (dflt !== null) return dflt;
  return String(process.env.DUEL_AUTO_REGISTER).toLowerCase() === 'true';
}

function shouldAutoRegister(p, d, ws) {
  if (!dcstate || !p.autoRegister) return false;
  try {
    return AUTO_REGISTER_CONDITIONS.every((c) => c(p, d, ws));
  } catch (e) {
    console.error('[duel] auto-register condition', e);
    return false;
  }
}


// Accepts 300, "300", "300s", "5m", "1h", "1h30m", "1 hour", "90 minutes", "01:00:00", "05:00".
// Returns seconds, or null when it can't be understood (so we never silently fall back).
function parseDuration(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v * DURATION_UNIT_S : null;
  const t = String(v).trim().toLowerCase();
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t) * DURATION_UNIT_S;
  let m = t.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/); // hh:mm:ss or mm:ss
  if (m) return m[1] != null ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : (+m[2]) * 60 + (+m[3]);
  const re = /(\d+(?:\.\d+)?)\s*(d(?:ays?)?|h(?:ours?|rs?)?|m(?:ins?|inutes?)?|s(?:ecs?|econds?)?)/g;
  const mult = { d: 86400, h: 3600, m: 60, s: 1 };
  let total = 0, used = 0, x;
  while ((x = re.exec(t))) { total += Number(x[1]) * mult[x[2][0]]; used += x[0].length; }
  return used ? total : null;
}

function isDiscordId(s) { return /^\d{15,25}$/.test(s); }

function send(ws, payload) {
  if (!ws) return false;
  try { return deps.send(ws, payload); } catch (e) { return false; }
}

function wsOf(p) {
  return (p.playerId && deps.getPlayerSockets()[p.playerId]) || p.ws || null;
}

// ---- status pushed to the clients' waiting popup ----
function statusSnapshot(d) {
  return {
    type: 'duelStatus',
    totalMs: d.expiresAt - d.createdAt,
    msLeft: Math.max(0, d.expiresAt - Date.now()),
    host: { claimed: d.players[d.hostSlot].claimed, inLobby: !!d.sessionId },
    guest: { claimed: d.players[1 - d.hostSlot].claimed, inLobby: d.matched },
    lobbyCode: d.joinCode || null,
    log: d.log.slice(-20), // [{ n, ev }]
  };
}
function pushStatus(d) {
  for (const p of d.players) if (p.claimed) send(wsOf(p), statusSnapshot(d));
}
function logEv(d, ev) {
  d.log.push({ n: d.log.length + 1, ev });
  pushStatus(d);
}

function publicView(d) {
  return {
    id: d.id,
    state: d.result ? 'finished' : d.state,
    expiresAt: d.expiresAt,
    result: d.result,
    infinite: d.infinite,
    sessionId: undefined, // never leak
    players: d.players.map((p, i) => ({
      slot: i + 1, discordId: p.discordId, host: i === d.hostSlot, claimed: p.claimed, autoRegister: p.autoRegister,
    })),
  };
}

// ------------------------------ lifecycle ----------------------------------

function release(d) {
  for (const p of d.players) {
    if (activeByDiscord.get(p.discordId) === d.id) activeByDiscord.delete(p.discordId);
  }
}

function finish(d, status, winnerSlot, reason, opts) {
  if (d.result) return;
  clearTimeout(d.timer);
  clearTimeout(d.graceTimer);
  d.state = 'finished';
  if (!['win', 'draw', 'disputed'].includes(status)) d.infinite = null;
  d.result = {
    status,
    reason: reason || null,
    winner: winnerSlot == null ? null : d.players[winnerSlot].discordId,
    at: Date.now(),
  };
  release(d);

  const quiet = !!(opts && opts.quiet); // late clean-up: don't DM about a duel that ended long ago
  if (status === 'expired' && !quiet && dmEnabled()) {
    for (let i = 0; i < 2; i++) {
      const me = d.players[i], op = d.players[1 - i];
      let why;
      if (!me.claimed) why = 'You did not join in time.';
      else if (!op.claimed) why = `${op.name} did not show up in time.`;
      else why = 'The lobby could not be set up in time.';
      try {
        dcstate.enqueueEvent({
          a: 'dm', dc: me.discordId,
          msg: process.env.DUEL_DM_EXPIRED ||
            `Your Gwent duel${op.name ? ' with ' + op.name : ''} ended in a stalemate - ${why} Nobody wins.`,
        });
      } catch (e) { console.error('[duel] dm enqueue', e); }
    }
  }

  if (dcstate) {
    try {
      dcstate.enqueueEvent({
        a: 'duel', id: d.id, status, reason: d.result.reason,
        winner: d.result.winner, users: d.players.map((p) => p.discordId),
      });
    } catch (e) { console.error('[duel] enqueueEvent', e); }
  }

  // Tell clients that are still sitting in the lobby. For pre-game endings the
  // client resets its menu; for finished games it only unlocks name/pfp.
  const resetMenu = status === 'expired' || status === 'cancelled';
  // A finished GAME (win / draw / disputed) leaves both players connected in the same
  // lobby: their discord names + pictures must stay until one of them leaves.
  const keep = status === 'win' || status === 'draw' || status === 'disputed';
  for (const p of d.players) {
    const ws = wsOf(p);
    // [DUELS PATCH] never notify / reset a socket that has already moved on to a NEWER duel
    if (ws && ws.duelId && ws.duelId !== d.id) continue;
    send(ws, { type: 'duelEnd', id: d.id, status, reason: d.result.reason, reset: resetMenu, keep });
  }
  if (resetMenu && d.sessionId) {
    try { deps.dropSession(d.sessionId); } catch (e) { /* ignore */ }
  }
  for (const p of d.players) {
    const ws = wsOf(p);
    // [DUELS PATCH] only clear the link if it still points at THIS duel (a late finish of an
    // old duel used to wipe ws.duelId of the new one -> no pfp / results ignored in game 2+)
    if (ws && ws.duelId === d.id && !keep) { ws.duelId = null; ws.duelSlot = null; }
    tickets.delete(p.ticket);
  }
  setTimeout(() => duels.delete(d.id), KEEP_FINISHED_MS).unref?.();
}

function expire(d, opts) {
  if (d.result) return;
  if (d.matched) return; // both are in the lobby, the deadline no longer applies
  finish(d, 'expired', null, 'not_everyone_arrived_in_time', opts);
}

// Safety net for duels whose timer never ended them (lost timer, or a matched
// lobby that never reported). Returns true if the duel was closed.
function reapStale(d, now = Date.now()) {
  if (!d || d.result) return false;
  if (!d.matched && now > d.expiresAt) {
    expire(d, { quiet: now - d.expiresAt > 5000 });
  } else if (d.matched && now - (d.matchedAt || d.createdAt) > MATCHED_STALE_MS) {
    finish(d, 'abandoned', null, 'stale', { quiet: true });
  }
  return !!d.result;
}

function sweep() {
  const now = Date.now();
  for (const d of duels.values()) reapStale(d, now);
  // drop active-user entries that point at a duel that no longer exists / is over
  for (const [uid, id] of activeByDiscord) {
    const d = duels.get(id);
    if (!d || d.result) activeByDiscord.delete(uid);
  }
}
setInterval(sweep, SWEEP_EVERY_MS).unref?.();

// ------------------------------ HTTP API -----------------------------------

router.post('/create', (req, res) => {
  if (!keyOk(req)) return res.status(403).json({ ok: false, error: 'bad key' });
  const src = { ...req.query, ...(req.body || {}) };

  const ids = [String(src.userid1 || ''), String(src.userid2 || '')];
  if (!ids.every(isDiscordId) || ids[0] === ids[1]) {
    return res.status(400).json({ ok: false, error: 'userid1/userid2 must be two different discord ids' });
  }

  let hostSlot = -1;
  const h = String(src.host == null ? '' : src.host);
  if (h === '1' || h === ids[0]) hostSlot = 0;
  else if (h === '2' || h === ids[1]) hostSlot = 1;
  if (hostSlot < 0) return res.status(400).json({ ok: false, error: 'host must be 1, 2 or one of the discord ids' });

  for (const id of ids) {
    const activeId = activeByDiscord.get(id);
    if (!activeId) continue;
    const old = duels.get(activeId);
    // an overdue / dead duel must never block a new one
    if (!old || old.result || reapStale(old)) { activeByDiscord.delete(id); continue; }
    return res.status(409).json({
      ok: false, error: 'user already has an active duel', user: id,
      duel: old.id, expiresAt: old.expiresAt,
    });
  }

  let dur = DEFAULT_DURATION_S;
  const rawDur = src.duration;
  if (rawDur != null && String(rawDur).trim() !== '') {
    const parsed = parseDuration(rawDur);
    if (parsed == null || !(parsed > 0)) {
      return res.status(400).json({ ok: false, error: 'bad duration', got: String(rawDur).slice(0, 40),
        hint: 'use seconds (300) or units like 5m, 1h, 1h30m, 01:00:00' });
    }
    dur = parsed;
  }
  dur = Math.min(MAX_DURATION_S, Math.max(MIN_DURATION_S, Math.floor(dur)));

  const infinite = parseInfinite(src.infinite);
  if (infinite.error) return res.status(400).json({ ok: false, error: infinite.error });

  const now = Date.now();
  const d = {
    infinite: infinite.value,
    id: crypto.randomBytes(6).toString('hex'),
    state: 'pending',
    hostSlot,
    createdAt: now,
    expiresAt: now + dur * 1000,
    sessionId: null,
    joinCode: null,
    matched: false,
    result: null,
    reports: {},
    log: [],
    timer: null,
    graceTimer: null,
    players: [0, 1].map((i) => ({
      discordId: ids[i],
      name: cleanName(src['name' + (i + 1)]),
      icon: cleanIcon(src['icon' + (i + 1)]),
      ticket: crypto.randomBytes(18).toString('base64url'),
      autoRegister: wantsAutoRegister(src, i, ids[i]),
      claimed: false,
      ws: null,
      playerId: null,
    })),
  };

  d.players.forEach((p, i) => tickets.set(p.ticket, { duelId: d.id, slot: i }));
  d.players.forEach((p) => activeByDiscord.set(p.discordId, d.id));
  duels.set(d.id, d);
  d.timer = setTimeout(() => expire(d), dur * 1000);
  d.timer.unref?.();

  const out = { ok: true, duel: d.id, expiresAt: d.expiresAt, durationS: dur, infinite: d.infinite };
  d.players.forEach((p, i) => {
    const o = d.players[1 - i];
    const payload = {
      v: 1, t: p.ticket, r: i === hostSlot ? 'host' : 'guest', e: d.expiresAt, ms: dur * 1000, d: d.id,
      n: p.name, o: o.name, i: p.icon, oi: o.icon,
    };
    const hash = Buffer.from(JSON.stringify(payload)).toString('base64url');
    out['hash' + (i + 1)] = hash;
    if (process.env.GAME_URL) out['url' + (i + 1)] = `${process.env.GAME_URL.replace(/#.*$/, '')}#dc=${hash}`;
  });
  res.json(out);
});

router.get('/status', (req, res) => {
  if (!keyOk(req)) return res.status(403).json({ ok: false, error: 'bad key' });
  const d = duels.get(String(req.query.id || ''));
  if (!d) return res.status(404).json({ ok: false, error: 'unknown duel' });
  res.json({ ok: true, ...publicView(d) });
});

router.post('/summon', (req, res) => {
  if (!keyOk(req)) return res.status(403).json({ ok: false, error: 'bad key' });
  const src = { ...req.query, ...(req.body || {}) };
  const uid = String(src.userid || '');
  if (!isDiscordId(uid)) return res.status(400).json({ ok: false, error: 'userid must be a discord id' });

  const d = duels.get(src.duel ? String(src.duel) : activeByDiscord.get(uid));
  if (d) reapStale(d);
  if (!d || d.result) return res.status(404).json({ ok: false, status: 'no_duel' });
  const slot = d.players.findIndex((p) => p.discordId === uid);
  if (slot < 0) return res.status(400).json({ ok: false, error: 'user is not part of this duel' });
  const p = d.players[slot];

  if (p.claimed) return res.json({ ok: true, status: 'already_joined', duel: d.id });
  if (!dcstate) return res.status(503).json({ ok: false, status: 'integration_off' });

  const pid = dcstate.getPlayerIdForDiscord(uid);
  const ws = pid ? deps.getPlayerSockets()[pid] : null;
  if (!ws || (ws.readyState != null && ws.readyState !== 1)) {
    return res.status(404).json({ ok: false, status: 'offline' });
  }
  if (ws.sessionId || ws.duelId) {
    return res.status(409).json({ ok: false, status: 'already_in_session' });
  }

  send(ws, {
    type: 'duelSummon',
    ticket: p.ticket,
    role: slot === d.hostSlot ? 'host' : 'guest',
    msLeft: Math.max(0, d.expiresAt - Date.now()),
    totalMs: d.expiresAt - d.createdAt,
  });
  res.json({ ok: true, status: 'summoned', duel: d.id });
});

router.post('/cancel', (req, res) => {
  if (!keyOk(req)) return res.status(403).json({ ok: false, error: 'bad key' });
  const id = String((req.body && req.body.id) || req.query.id || '');
  const d = duels.get(id);
  if (!d) return res.status(404).json({ ok: false, error: 'unknown duel' });
  if (d.result) return res.json({ ok: true, already: true, ...publicView(d) });
  finish(d, 'cancelled', null, 'cancelled_by_bot');
  res.json({ ok: true, ...publicView(d) });
});

// --------------------------- websocket hooks -------------------------------

// client -> { type:"duelClaim", ticket }
function onClaim(ws, data) {
  const t = tickets.get(String((data && data.ticket) || ''));
  if (!t) return send(ws, { type: 'duelEnd', status: 'invalid', reason: 'unknown_ticket', reset: true });
  const d = duels.get(t.duelId);
  if (!d) return send(ws, { type: 'duelEnd', status: 'invalid', reason: 'unknown_duel', reset: true });

  if (d.result) {
    return send(ws, { type: 'duelEnd', status: d.result.status, reason: 'too_late', reset: true });
  }
  if (!d.matched && Date.now() > d.expiresAt) {
    expire(d); // "arrived too late" -> nobody wins (notifies everyone already claimed)
    return send(ws, { type: 'duelEnd', status: 'expired', reason: 'too_late', reset: true });
  }

  const p = d.players[t.slot];
  // a ticket belongs to the first client that claims it (same player may re-claim after a reconnect)
  if (p.playerId && p.playerId !== ws.playerId && deps.getPlayerSockets()[p.playerId]) {
    return send(ws, { type: 'duelEnd', status: 'invalid', reason: 'ticket_taken', reset: true });
  }
  p.ws = ws; p.playerId = ws.playerId; p.claimed = true;
  ws.duelId = d.id; ws.duelSlot = t.slot; // overrides a kept link of a previous (finished) duel

  if (shouldAutoRegister(p, d, ws)) {
    try {
      // notify only when the link is new (a re-claim after reconnect stays quiet)
      const isNew = dcstate.getPlayerIdForDiscord(p.discordId) !== ws.playerId;
      if (dcstate.register(p.discordId, ws.playerId)) {
        dcstate.setUsername(p.discordId, p.name);
        if (isNew) {
          require('./dcapi').notifyRegistered(ws.playerId, p.discordId);
          // the bot owns the UnbelievaBoat token: ask it to sync the inventory
          const op = d.players[1 - t.slot];
          dcstate.enqueueEvent({
            a: 'gwent_duel_registered',
            dc: p.discordId,
            gwentid: ws.playerId,
            username: p.name,
            duel: d.id,
            role: t.slot === d.hostSlot ? 'host' : 'guest',
            opponent: { dc: op.discordId, username: op.name, autoRegister: op.autoRegister, joined: op.claimed },
            expiresAt: d.expiresAt,
            at: Date.now(),
          });
        }
        console.log(`[duel] linked client ${ws.playerId} <-> discord ${p.discordId}`);
      } else {
        console.warn(`[duel] NOT linked (is dc_bot_integration_use=true?) discord ${p.discordId}`);
      }
    } catch (e) { console.error('[duel] auto register', e); }
  }

  const o = d.players[1 - t.slot];
  send(ws, {
    type: 'duelInfo',
    id: d.id,
    role: t.slot === d.hostSlot ? 'host' : 'guest',
    msLeft: Math.max(0, d.expiresAt - Date.now()),
    me: { name: p.name, icon: p.icon },
    op: { name: o.name, icon: o.icon },
    infinite: d.infinite,
  });

  logEv(d, t.slot === d.hostSlot ? 'host_connected' : 'guest_connected');
  tryJoinGuest(d);
}

// host asked to create a session with a ticket. Returns the duel or null.
function canCreate(ws, ticket) {
  const t = tickets.get(String(ticket || ''));
  if (!t) return null;
  const d = duels.get(t.duelId);
  if (!d || d.result) return null;
  if (t.slot !== d.hostSlot) return null;
  const p = d.players[t.slot];
  if (!p.claimed || p.playerId !== ws.playerId) return null;
  if (d.sessionId) return d;
  if (Date.now() > d.expiresAt) { expire(d); return null; }
  return d;
}

function onHostCreated(ws, d, sessionId, joinCode) {
  d.sessionId = sessionId;
  d.joinCode = joinCode;
  logEv(d, 'lobby_created');
  tryJoinGuest(d);
}

function tryJoinGuest(d) {
  if (d.result || d.matched || !d.sessionId) return;
  const guest = d.players[1 - d.hostSlot];
  const gws = wsOf(guest);
  if (!guest.claimed || !gws) return;
  const s = deps.getSessions()[d.sessionId];
  if (!s) return;

  if (!s.players.includes(gws)) deps.joinSession(gws, d.joinCode);

  if (s.players.length === 2) {
    d.matched = true;
    d.matchedAt = Date.now();
    d.state = 'matched';
    clearTimeout(d.timer);
    logEv(d, 'guest_joined');
    logEv(d, 'matched');
    for (const p of d.players) send(wsOf(p), { type: 'duelMatched' });
  }
}

// engine's joinSession: only the duel's guest may enter a duel lobby
function allowJoin(ws, session) {
  const d = duels.get(session.duelId);
  if (!d || d.result) return false;
  return ws.duelId === d.id && ws.duelSlot !== d.hostSlot;
}

// client -> matchResult { winner_id }  (winner_id is a playerId, or "RANDOM#..." for a draw)
function onMatchResult(ws, data) {
  const d = ws.duelId && duels.get(ws.duelId);
  if (!d || d.result) return;
  const slot = ws.duelSlot;
  const w = String((data && data.winner_id) || '');
  let winnerSlot = null; // draw / unknown
  if (w && w === String(d.players[0].playerId)) winnerSlot = 0;
  else if (w && w === String(d.players[1].playerId)) winnerSlot = 1;
  d.reports[slot] = winnerSlot;

  if (0 in d.reports && 1 in d.reports) return resolveReports(d);
  if (!d.graceTimer) {
    d.graceTimer = setTimeout(() => resolveReports(d), RESULT_GRACE_MS);
    d.graceTimer.unref?.();
  }
}

function resolveReports(d) {
  if (d.result) return;
  const has0 = 0 in d.reports, has1 = 1 in d.reports;
  let w;
  if (has0 && has1) {
    if (d.reports[0] !== d.reports[1]) return finish(d, 'disputed', null, 'clients_disagree');
    w = d.reports[0];
  } else {
    w = has0 ? d.reports[0] : d.reports[1];
  }
  if (w == null) finish(d, 'draw', null, null);
  else finish(d, 'win', w, null);
}

// player cancelled / left / disconnected while in a duel
function onGone(ws) {
  const d = ws && ws.duelId && duels.get(ws.duelId);
  if (d) d.infinite = null; // a player left: the duel's infinite config is gone
  if (!d || d.result) { if (ws) { ws.duelId = null; ws.duelSlot = null; } return; } // drop a kept link
  if (Object.keys(d.reports).length) return resolveReports(d); // game already reported
  finish(d, 'abandoned', null, 'player_left');
}

module.exports = {
  router, init,
  onClaim, canCreate, onHostCreated, allowJoin, onMatchResult,
  onSessionGone: onGone, onDisconnect: onGone,
};