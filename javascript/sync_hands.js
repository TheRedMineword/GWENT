"use strict";

function serializeCards(cards) {
  return cards.map((card) => ({
    filename: card.filename,
  }));
}

function deckHash(cards) {
  return fasthash(cards.map((c) => c.filename).join("|"));
}

function packDeck(cards) {
  const index = new Map();
  const o = cards.map((c) => {
    if (!index.has(c.filename)) index.set(c.filename, index.size);
    return index.get(c.filename);
  });
  return { f: [...index.keys()], o, h: deckHash(cards) };
}

function setOpDeck(packed) {
  if (!packed) return;
  try {
    const deck = player_op.deck;
    if (deckHash(deck.cards) === packed.h) return;
    console.warn("[DECKSYNC] opponent deck mirror differed, rebuilding");
    const cards = deserializeCards(
      packed.o.map((i) => ({ filename: packed.f[i] })),
      player_op,
    );
    deck.elem.querySelectorAll(".deck-card").forEach((e) => e.remove());
    deck.cards = [];
    for (const card of cards) {
      deck.cards.push(card);
      deck.addCardElement();
    }
    deck.resize();
  } catch (e) {
    console.error("[DECKSYNC] failed", e);
  }
}

async function toSafeJSON(obj) {
  const seen = new WeakSet();

  return JSON.stringify(obj, (key, value) => {
    // skip functions
    if (typeof value === "function") return undefined;

    // skip DOM elements
    if (value instanceof Element) return undefined;

    // handle circular references
    if (typeof value === "object" && value !== null) {
      if (seen.has(value)) return undefined;
      seen.add(value);
    }

    return value;
  });
}
async function sha256(str) {
  const encoder = new TextEncoder();
  const data = encoder.encode(str);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);

  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fasthash(str) {
  let hash = 0;

  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0; // Convert to 32bit integer
  }

  return Math.abs(hash);
}

// usage seralize
//const handData = serializeCards(player_me.hand.cards);
//
//comp_and_send(
//   socket,
//   JSON.stringify({
//       type: "initial_reDraw",
//        isMeHand: handData
//   })
//);

function deserializeCards(rawCards, player) {
  return rawCards.map((raw) => {
    const card = cardFromFilename(raw.filename, player);

    if (!card) {
      throw new Error(
        `Unknown card ${raw.filename} (base: ${filenameBase(raw.filename)})`,
      );
    }

    return card;
  });
}

// usage
//
//player_op.hand.cards = deserializeCards(
//   data.hand,
//    player_op
//);

async function resync_hands() {
  console.log("[RESYNC]", player_me.hand.cards, "myhand");
  var handData_tosend = serializeCards(player_me.hand.cards);
  var pl = {
    type: "resync_hands()",
    data: handData_tosend,
    deck: serializeCards(player_me.deck.cards),
    player: playerId,
  };
  console.log("[RESYNC]", " Cards to send", handData_tosend, "payload:", pl);

  comp_and_send(socket, JSON.stringify(pl));
}

async function init_sync_hands() {
  console.log("[RESYNC]", "On hold for:", resync_wait / 1000, "seconds");
  await sleep(resync_wait);
  await resync_hands();
  return true;
}

async function resycn_recive(payload) {
  try {
    console.log("[RESYNC]", "recived", payload);
    var rebuild = await deserializeCards(payload.data, player_op);
    var rebuild2 = await deserializeCards(payload.deck, player_op);
    console.log("[RESYNC]", "REBUILD", rebuild, rebuild2);
    player_op.hand.cards = rebuild;
    player_op.deck.cards = rebuild2;
    console.log("[RESYNC]", "op is", player_op.hand.cards);
    try {
      console.log(
        "[RESYNC]",
        "sync cards counter op",
        player_op.hand.cards.length,
      );
      var op_counter = document.getElementById("hand-count-op");
      op_counter.innerHTML = player_op.hand.cards.length;
    } catch (e) {
      console.log("[RESYNC]", "sync cards counter op", e);
    }
  } catch (e) {
    console.log("[RESYNC]", " FAILED", " OUT", e);
  }
}

(() => {
  console.log("[WAKE] init");
  // Run only when NOT on localhost / local development

  const isLocalhost =
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    location.hostname === "::1";

  const isElectron = isLocalhost && location.port === "1111";

  console.log("[WAKE] 8080:", isLocalhost);

  // ONLY disable wake ping in true local dev
  if (isLocalhost && !isElectron) {
    console.log("[WAKE] Wake ping disabled on localhost (dev mode)");

    return;
  }

  const WAKE_URL = `${domain}wake`;
  const INTERVAL_MS = 75 * 1000; // 90 seconds
  console.log("[WAKE] 8080:", WAKE_URL, INTERVAL_MS / 1000);
  const pingWakeEndpoint = () => {
    console.log("[WAKE] PING");
    // fire-and-forget request
    fetch(WAKE_URL, {
      method: "GET",
      mode: "no-cors",
      keepalive: true,
    }).catch(() => {
      console.log("[WAKE] RES RECIVED, IGNORE");
      // ignore errors completely
    });

    try {
      comp_and_send(
        socket,
        JSON.stringify({
          type: "ping",
          userid: playerId || "N/A User ID",
          d: utf8ToBase64(random_string_gen()),
        }),
      );
    } catch (e) {
      // do nothing
    }
  };

  // Initial ping
  pingWakeEndpoint();

  // Continue while page is open
  const intervalId = setInterval(() => {
    // only ping if tab/page is still visible/open
    if (!document.hidden) {
      pingWakeEndpoint();
      console.log("[WAKE] PINGING");
    } else {
      pingWakeEndpoint();
      console.log("[WAKE] PINGING BUT PAGO NOT VIISBLE/ACTIVE/");
    }
  }, INTERVAL_MS);

  console.log("[WAKE] INTERNAL", intervalId);
  // Optional cleanup
  // window.addEventListener("beforeunload", () => {
  //    clearInterval(intervalId);
  //  });
})();
loadingscreenupdate("Ping interval set");
