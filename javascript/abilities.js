"use strict";

function findAvengerTarget(cardName) {
  console.log('findAvengerTarget("', cardName, '");');
  var ret = card_dict.find((c) => c.avenger === cardName);
  if (!ret) {
    ret = card_dict.find((c) => c.avenger === "HiIamDopler");
  }
  return ret;
}
function iceshockCalcSteal(base, conf) {
  base = Number(base);
  const min = Number(conf.victim_min_power);
  if (!(base > min)) return { stolen: 0, out: base };
  const raw = base * (Number(conf.steal_percent) / 100);
  let stolen = conf.round === "floor" ? Math.floor(raw) : Math.ceil(raw);
  let out = base - stolen;
  if (out < min) out = min;
  stolen = Math.max(0, base - out);
  return { stolen, out };
}

function removeSpawnFromGrave(card) {
  const grave = card.holder.grave;
  if (grave.cards.includes(card)) grave.removeCard(card);
}
function createAvengerSpawn(card, kind) {
  const targetData = findAvengerTarget(
    kind === "dop" ? "card.filename" : filenameBase(card.filename),
  );
  if (!targetData) return null;
  let bdf = new Card(targetData, card.holder);
  bdf.removed.push(() => setTimeout(() => removeSpawnFromGrave(bdf), 1001));
  var row_is = deepClone(targetData.row);
  if (row_is === "agile") row_is = "close";
  else if (row_is === "all") row_is = "ranged";
  return { bdf, row_is, targetData };
}
function pickPercentage(cards, percentage) {
  const shuffled = [...cards];

  // Fisher-Yates shuffle
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  return shuffled.slice(0, Math.round(shuffled.length * percentage));
}
function findReinforceTargets(cardName) {
  console.log('findReinforceTargets("', cardName, '");');

  return card_dict.filter(
    (c) => c.reinforce && c.reinforce.owner_name === cardName,
  );
}
function time_now_utc_to_b64() {
  // Get UTC date parts only (day-level uniqueness)
  const now = new Date();

  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");

  // stable per-day string
  const dateStr = `${year}-${month}-${day}`;

  // base64 encode
  return utf8ToBase64(dateStr);
}
let magicthegathering_stable = null;
if (mtg_conf.unstable_mode === "random") {
  magicthegathering_stable =
    "This card is unstable, each turn it power will change in most of the time negative numbers (On averge power will be -3.27) ";
} else if (mtg_conf.unstable_mode === "unrandom") {
  magicthegathering_stable =
    "This card is unstable, after picking card it power will drop to -3 ";
}
const NotPickUpAbilities = [
  "axii2_desc",
  // "gryffinSchool",
  // "magicthegathering",
  // "tgc_portal",
  // "reinforce",
  // "wshield",
  "DontPickMeUp",
];

function waitForMedicRevive() {
  return new Promise((resolve) => {
    const check = () => {
      if (medicrevivethat.length > 0) {
        // Remove immediately so no other medic can take it
        const revive = medicrevivethat.shift();
        resolve(revive);
      } else {
        setTimeout(check, 10);
      }
    };

    check();
  });
}
function iceshockCandidates(card, conf) {
  const cands = [];
  for (const r of board.row) {
    r.cards.forEach((c, idx) => {
      if (c === card || c.isSpecial() || c.isDecoyMath) return;
      if (!(c.hero || c.isUnit())) return;
      if (c.hero) {
        if (!conf.hero_target) return;
      } else if (iceshockCalcSteal(c.basePower, conf).stolen <= 0) return;
      cands.push({
        c,
        r,
        idx,
        key: `${c.holder.ThatPlayerId}|${r.id}|${filenameBase(c.filename)}|${idx}`,
      });
    });
  }
  cands.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return cands;
}
function iceshockRandomFallback(card, cands) {
  const seed = utf8ToBase64(
    `iceshock${gameID}${turncount}${card.holder.ThatPlayerId}${card.filename}`,
  );
  const pick = shuffleSeeded(
    cands.map((x) => x.key),
    seed,
    "ICESHOCK TARGET",
  ).array[0];
  return cands.find((x) => x.key === pick) ?? cands[0];
}
loadingscreenupdate(`Preparing ability_dict`);

let fireworksLoading = null;
function loadFireworks() {
  fireworksLoading ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "javascript/fireworks.js";
    script.onload = () => resolve(window.FireworksFx);
    script.onerror = () => {
      fireworksLoading = null;
      script.remove();
      reject(new Error("fireworks.js failed to load"));
    };
    document.head.appendChild(script);
  });
  return fireworksLoading;
}

async function playFireworks(count, origin) {
  try {
    const fx = await loadFireworks();
    const bursts = fx.roll(count);
    if (!origin) window.GwentReplay?.fireworks(null, bursts);
    fx.launch(bursts, origin);
    fx.sound(bursts.length);
  } catch (e) {
    console.warn("[fireworks]", e);
  }
}

function currentScreen() {
  // the deck maker is already rendered behind the start screen, so check the Start button first
  if (document.getElementById("button_start")?.getClientRects().length)
    return "start";
  const deck = document.getElementById("deck-customization");
  if (!deck) return "start";
  if (deck.classList.contains("hide")) return "game";
  return getComputedStyle(deck).display === "none" ? "start" : "deck";
}

let themeFireworksScreen = "";
let themeFireworksNext = 0;
let themeFireworksLogged = 0;
let fireworkdebug = false; //I wont stop you, but dont modify that

setInterval(() => {
  const screen = currentScreen();
  const gap = THEME_FIREWORKS_GAP[screen];
  if (!window.themeFireworks || document.hidden || !gap) return;
  const wait = () => gap[0] + Math.random() * (gap[1] - gap[0]);
  if (screen !== themeFireworksScreen) {
    themeFireworksScreen = screen;
    themeFireworksNext = Date.now() + (screen === "start" ? 0 : wait());
  }
  if (Date.now() < themeFireworksNext) {
    const left = Math.ceil((themeFireworksNext - Date.now()) / 1000);
    if (left !== themeFireworksLogged && fireworkdebug)
      console.log(`[fireworks] next in ${left}s (${screen})`);
    themeFireworksLogged = left;
    return;
  }
  themeFireworksLogged = 0;
  themeFireworksNext = Date.now() + wait();
  const x = innerWidth * (0.2 + Math.random() * 0.6);
  playFireworks(undefined, {
    getBoundingClientRect: () => ({
      left: x,
      top: innerHeight * 0.85,
      width: 1,
      height: 1,
    }),
  });
}, 500);

window.debug__fireworksfx = async (count) => {
  const fx = await loadFireworks();
  const bursts = fx.roll(count);
  fx.launch(bursts);
  fx.sound(bursts.length);
  return bursts;
};

var ability_dict = {
  fireworks: {
    name: "",
    description: "",
    placed: async (card, row) => {
      try {
        const fx = await loadFireworks();
        const bursts = fx.roll();
        window.GwentReplay?.fireworks(card, bursts);
        fx.launch(bursts, card.elem);
        fx.sound(bursts.length);
      } catch (e) {
        console.warn("[fireworks]", e);
      }
      if (card.holder.deck.cards.length > 0)
        await card.holder.deck.draw(card.holder.hand);
      await sleep(1200);
      await board.toGrave(card, row);
    },
  },
  DontPickMeUp: {
    description: "",
  },
  clear: {
    name: "",
    description: "",
  },
  frost: {
    name: "",
    description: "",
  },
  fog: {
    name: "",
    description: "",
  },
  rain: {
    name: "",
    description: "",
  },
  storm: {
    name: "",
    description: "",
  },
  hero: {
    name: "",
    description: "",
  },
  decoy: {
    name: "",
    description: "",
  },
  decoy2: {
    name: "",
    description: "",
  },
  all_rows: {
    name: "",
    description: "",
  },
  discord: {
    name: "",
    description: "",
  },
  wshield: {
    name: "",
    description: "",
    placed: async (card) => await card.animate("wshield"),
  },
  quen_desc: {
    name: "",
    description: "",
  },
  yrden: {
    name: "",
    description: "",
    placed: async (card) => {
      card.holder = card.holder.opponent();
      await card.animate("debuff");
    },
  },
  horn: {
    name: "",
    description: "",
    placed: async (card) => await card.animate("horn"),
  },
  darkstormegen: {
    name: "",
    description: "",
    placed: async (card) => await card.animate("darkstrom"),
  },
  mardroeme: {
    name: "",
    description: "",
    placed: async (card, row) => {
      let berserkers = row.findCards((c) => c.abilities.includes("berserker"));
      await Promise.all(
        berserkers.map(
          async (c) => await ability_dict["berserker"].placed(c, row),
        ),
      );
    },
  },
  berserker: {
    name: "",
    description: "",
    placed: async (card, row) => {
      if (row.effects.mardroeme === 0) return;

      row.removeCard(card);

      const isYoung = card.name_muster.includes("Young");
      const transformedName = isYoung
        ? "Transformed Young Vildkaarl"
        : "Transformed Vildkaarl";

      const targetData = Object.values(card_dict).find(
        (c) => c.name_muster === transformedName,
      );

      if (!targetData) {
        console.warn("No transformed card found for:", card.name);
        return;
      }
      var Mutatant = new Card(targetData, card.holder);
      await addCardWithSpawnFlip(row, Mutatant);
      try {
        Mutatant.animate("avenger_spawn_creature");
      } catch (e) {
        console.error(targetData, Mutatant, e, "BERSERKS");
      }
    },
  },
  scorch: {
    name: "",
    description: "",

    activated: async (card) => {
      await ability_dict["scorch"].placed(card);
      await board.toGrave(card, card.holder.hand);
    },

    placed: async (card, row) => {
      if (
        (card.holder?.leader?.abilities?.[0] === "scorchstopper" ||
          card.holder?.leader?.abilities?.[0] === "scorch_stopper") &&
        scorch_stopper.break_shield_if_you_use
      ) {
        tocar("round_lose", false);
        ability_data[card.holder.tag].current = 0;
        console.log(
          "SCORCH REST VALUES!!",
          ability_data,
          ability_data[card.holder.tag],
        );
        ability_update(card.holder.tag);
      }
      // Temporarily remove the scorch card itself from consideration
      if (row !== undefined) {
        row.cards.splice(row.cards.indexOf(card), 1);
      }

      await ability_dict_resolveScorch(board.row, false);

      // Put it back
      if (row !== undefined) {
        row.cards.push(card);
      }
    },
  },
  scorch_c: {
    name: "",
    description: "",
    placed: async (card) => {
      if (
        (card.holder?.leader?.abilities?.[0] === "scorchstopper" ||
          card.holder?.leader?.abilities?.[0] === "scorch_stopper") &&
        scorch_stopper.break_shield_if_you_use
      ) {
        tocar("round_lose", false);
        ability_data[card.holder.tag].current = 0;
        console.log(
          "SCORCH REST VALUES!!",
          ability_data,
          ability_data[card.holder.tag],
        );
        ability_update(card.holder.tag);
      }
      await ability_dict_resolveScorch(
        [board.getRow(card, "close", card.holder.opponent())],
        true,
      );
    },
  },

  scorch_r: {
    name: "",
    description: "",
    placed: async (card) => {
      if (
        (card.holder?.leader?.abilities?.[0] === "scorchstopper" ||
          card.holder?.leader?.abilities?.[0] === "scorch_stopper") &&
        scorch_stopper.break_shield_if_you_use
      ) {
        tocar("round_lose", false);
        ability_data[card.holder.tag].current = 0;
        console.log(
          "SCORCH REST VALUES!!",
          ability_data,
          ability_data[card.holder.tag],
        );
        ability_update(card.holder.tag);
      }
      await ability_dict_resolveScorch(
        [board.getRow(card, "ranged", card.holder.opponent())],
        true,
      );
    },
  },

  scorch_s: {
    name: "",
    description: "",
    placed: async (card) => {
      if (
        (card.holder?.leader?.abilities?.[0] === "scorchstopper" ||
          card.holder?.leader?.abilities?.[0] === "scorch_stopper") &&
        scorch_stopper.break_shield_if_you_use
      ) {
        tocar("round_lose", false);
        ability_data[card.holder.tag].current = 0;
        console.log(
          "SCORCH REST VALUES!!",
          ability_data,
          ability_data[card.holder.tag],
        );
        ability_update(card.holder.tag);
      }
      await ability_dict_resolveScorch(
        [board.getRow(card, "siege", card.holder.opponent())],
        true,
      );
    },
  },
  scorch_a: {
    name: "",
    description: "",
    placed: async (card, row) => {
      if (
        (card.holder?.leader?.abilities?.[0] === "scorchstopper" ||
          card.holder?.leader?.abilities?.[0] === "scorch_stopper") &&
        scorch_stopper.break_shield_if_you_use
      ) {
        tocar("round_lose", false);
        ability_data[card.holder.tag].current = 0;
        console.log(
          "SCORCH REST VALUES!!",
          ability_data,
          ability_data[card.holder.tag],
        );
        ability_update(card.holder.tag);
      }
      var names_of_rows = {
        melee: "close",
        ranged: "ranged",
      };
      await ability_dict_resolveScorch(
        [
          board.getRow(
            card,
            names_of_rows[row._id.short],
            card.holder.opponent(),
          ),
        ],
        true,
      );
    },
  },
  scorchstopper: {
    description: ``,
  },
  agile: {
    name: "",
    description: "",
  },
  muster: {
    name: "",
    description: "",
    placed: async (card) => {
      let i = card.name_muster.indexOf("-");
      let cardName =
        i === -1 ? card.name_muster : card.name_muster.substring(0, i);
      let pred = (c) => c.name_muster.startsWith(cardName);
      let units = takeMusterCards(card, pred);
      if (units.length === 0) return;
      await card.animate("muster");
      await Promise.all(
        units.map(
          async (p) =>
            await board.addCardToRow(p[1], p[1].row, p[1].holder, p[0]),
        ),
      );
    },
  },
  spy: {
    name: "",
    description: ``,
    placed: async (card) => {
      await card.animate("spy");
      var tmp_draw = deepClone(spy.spy);
      if (await potions.isEffectActive(card.holder.ThatPlayerId, "spypotion")) {
        tmp_draw++;
      }
      for (let i = 0; i < tmp_draw; i++) {
        if (card.holder.deck.cards.length > 0)
          await card.holder.deck.draw(card.holder.hand);
      }
      card.holder = card.holder.opponent();
    },
  },
  sabotage: {
    name: "",
    description: ``,
    placed: async (card) => {
      await card.animate("sab");
      var tmp_draw = deepClone(spy.sabotage);
      if (await potions.isEffectActive(card.holder.ThatPlayerId, "spypotion")) {
        tmp_draw++;
      }
      for (let i = 0; i < tmp_draw; i++) {
        if (card.holder.deck.cards.length > 0)
          await card.holder.deck.draw(card.holder.hand);
      }
      card.holder = card.holder.opponent();
    },
  },
  resilience: {
    name: "",
    description: "",
    placed: async (card) => {
      game.roundEnd.push(async () => {
        card.noRemove = true;
        await card.animate("resilience");

        //		game.roundStart.push(async () => {
        //			delete card.noRemove;
        //			return true;
        //		});
      });
    },
  },
  resilience_igni: {
    name: "",
    description: "",
    placed: async (card) => {
      card.noRemove = "0";
      game.roundEnd.push(async () => {
        if (card.noRemove === "0") {
          await card.animate("resilience");
        }
        //		game.roundStart.push(async () => {
        //			delete card.noRemove;
        //			return true;
        //		}); it also dont work bruh
      });
    },
  },
  aard: {
    name: "",
    description: "",
    placed: async (card, row) => {
      // Row this card was played on
      //	console.log("AARD PLAY", card, row)
      const myRow = row;
      //	console.log("AARD PLAY", card, board.getRow(card, "close", card.holder), board.getRow(card, "ranged", card.holder))

      let enemyRow;
      let targetRow;

      if (myRow === board.getRow(card, "close", card.holder)) {
        enemyRow = board.getRow(card, "close", card.holder.opponent());
        targetRow = board.getRow(card, "ranged", card.holder.opponent());
      } else if (myRow === board.getRow(card, "ranged", card.holder)) {
        enemyRow = board.getRow(card, "ranged", card.holder.opponent());
        targetRow = board.getRow(card, "siege", card.holder.opponent());
      } else {
        await board.toGrave(card, card.holder.hand);
        return;
      }

      const units = enemyRow.findCards((c) => c.isUnit());
      const rowEffects = [
        "morale",
        "horn",
        "bond",
        "mardroeme",
        "berserker",
        "bondwitcher",
        "witcherschool",
        "powergain",
        "wshield",
      ].map((name) => ability_dict[name].placed);

      await Promise.all(
        units.map(async (c) => {
          await c.animate("aard");
          const { placed, removed } = c;
          c.placed = placed.filter((fn) => rowEffects.includes(fn));
          c.removed = [];
          try {
            await board.moveTo(c, targetRow, enemyRow);
          } finally {
            c.placed = placed;
            c.removed = removed;
          }

          try {
            c.animate("knockback");
          } catch (e) {}
        }),
      );

      //	await board.toGrave(card, card.holder.hand);
    },
    weight: (card) => {
      const opponent = card.holder.opponent();

      const closeUnits = board
        .getRow(card, "close", opponent)
        .cards.filter((c) => c.isUnit()).length;

      const rangedUnits = board
        .getRow(card, "ranged", opponent)
        .cards.filter((c) => c.isUnit()).length;

      return Math.max(closeUnits, rangedUnits);
    },
  },
  aid: {
    name: "",
    description: ``,
    placed: async (card) => {
      await card.animate("aid");
      console.log(
        "AID CARD PAYLOD",
        card,
        "by:",
        card.holder.id,
        "me id:",
        player_me.id,
      );
      // await player_me.deck.draw(player_me.hand);
      var tmp_draw = deepClone(spy.aid);
      if (await potions.isEffectActive(card.holder.ThatPlayerId, "spypotion")) {
        tmp_draw++;
      }
      if (card.holder.deck.cards.length)
        for (let i = 0; i < tmp_draw; i++) {
          console.log("me draw", tmp_draw);
          try {
            await card.holder.deck.draw(card.holder.hand);
          } catch (e) {
            console.log("Is empty deck? got error", e);
          }
        }
      var op = null;
      if (card.holder.ThatPlayerId === player_me.ThatPlayerId) {
        op = player_op;
      } else {
        op = player_me;
      }
      var tmp_draw_op = deepClone(spy.aid);
      if (await potions.isEffectActive(op.ThatPlayerId, "spypotion")) {
        tmp_draw_op++;
      }
      if (op.deck.cards.length)
        for (let i = 0; i < tmp_draw_op; i++) {
          console.log("enemy draw", tmp_draw_op);
          try {
            await op.deck.draw(op.hand);
          } catch (e) {
            console.log("Is empty deck? got error", e);
          }
        }
      if (card.holder.id === player_me.id) {
        console.log("is my card extra draw");
        try {
          await player_me.deck.draw(player_me.hand);
        } catch (e) {
          console.log("Is empty deck? got error", e);
        }
      }
      if (card.holder.id === player_op.id) {
        console.log("is not card extra draw");
        try {
          await player_op.deck.draw(player_op.hand);
        } catch (e) {
          console.log("Is empty deck? got error", e);
        }
      }
    },
  },
  axii: {
    name: "",
    description: ``,

    placed: async (card) => {
      try {
        console.log(
          "[AXII]",
          "card.holder =",
          card.holder.ThatPlayerId,
          "player_me =",
          player_me.ThatPlayerId,
          "controller =",
          card.holder.controller,
        );

        // IMPORTANT:
        // Only the player who owns the card executes the actual spawn.
        if (card.holder.id !== player_me.id) {
          await card.animate("axii");
          console.log("[AXII] Remote client - waiting for owner sync.");
          const targetData = Object.values(card_dict).find(
            (c) => c.filename === "axii",
          );

          if (!targetData) {
            console.warn("[AXII] Card data not found");
            return;
          }

          //await card.animate("axii");

          // At this point card.holder is the ORIGINAL owner.
          // Therefore the Axii spy must go to the opponent.
          const targetPlayer = player_op; //card.holder.opponent();

          console.log(
            "[AXII] OWNER SPAWN",
            "owner =",
            card.holder.ThatPlayerId,
            "target =",
            targetPlayer.ThatPlayerId,
          );

          const spawned = new Card(targetData, targetPlayer);

          await board.addCardToRow(spawned, "close", targetPlayer);
          return;
        }

        const targetData = Object.values(card_dict).find(
          (c) => c.filename === "axii",
        );

        if (!targetData) {
          console.warn("[AXII] Card data not found");
          return;
        }

        await card.animate("axii");

        // At this point card.holder is the ORIGINAL owner.
        // Therefore the Axii spy must go to the opponent.
        const targetPlayer = player_me; //card.holder.opponent();

        console.log(
          "[AXII] OWNER SPAWN",
          "owner =",
          card.holder.ThatPlayerId,
          "target =",
          targetPlayer.ThatPlayerId,
        );

        const spawned = new Card(targetData, targetPlayer);

        await board.addCardToRow(spawned, "close", targetPlayer);
      } catch (e) {
        console.log("[AXII ERROR]", e);
      }
    },
  },
  axii2_desc: {
    name: "",
    description: ``,
    placed: async (card) => {
      await card.animate("debuff");
      card.holder = card.holder.opponent();
    },
  },
  axii2_desc_playable: {
    name: "",
    description: ``,
    placed: async (card) => {
      await card.animate("debuff");
      //for (let i=0;i< spy.spy ;i++) {
      //	if (card.holder.deck.cards.length > 0)
      //		await card.holder.deck.draw(card.holder.hand);
      //}
      card.holder = card.holder.opponent();
    },
  },
  gryffinSchool: {
    name: "",
    description: "",
    placed: async (card) => {
      let wrapper = { card: null };

      // Don't simulate opponent
      if (player_me.id !== card.holder.id) {
        card.animate(gryffinschool_conf.anim);
        console.log("Opponent played Gryffin School, waiting for sync.");
        return;
      }
      ignore_usage_duration_of_card_if_pass = true;

      if (!witcher_signs || witcher_signs.length <= 0) return;

      // Create TEMP cards for preview carousel
      let previewCards = witcher_signs.map((sign) => {
        return new Card(sign, card.holder);
      });

      let container = {
        cards: previewCards,
      };

      await ui.queueCarousel(
        container,
        1,
        (c, i) => (wrapper.card = c.cards[i]),
        () => true,
        true,
        false,
        getUiStrng("queueCarousel_other.gryf"),
      );

      let picked = wrapper.card;

      if (!picked) return;

      // Create REAL spawned copy
      let cardData = Object.values(card_dict).find(
        (c) => c.filename === filenameBase(picked.filename),
      );

      if (!cardData) return;

      let created = new Card(cardData, card.holder);

      await addCardWithSpawnFlip(card.holder.hand, created);
      created.animate(gryffinschool_conf.anim_hand);
      card.animate(gryffinschool_conf.anim);
    },
  },
  viperSchool: {
    name: "",
    description: "",
    placed: async (card) => {
      let wrapper = { card: null };

      // Don't simulate opponent
      if (player_me.id !== card.holder.id) {
        card.animate(viperSchool_conf.anim);
        console.log("Opponent played Viper School, waiting for sync.");
        return;
      }
      ignore_usage_duration_of_card_if_pass = true;

      if (!viper_potions || viper_potions.length <= 0) return;

      // Create TEMP cards for preview carousel
      let previewCards = viper_potions.map((sign) => {
        return new Card(sign, card.holder);
      });

      let container = {
        cards: previewCards,
      };

      await ui.queueCarousel(
        container,
        1,
        (c, i) => (wrapper.card = c.cards[i]),
        () => true,
        true,
        false,
        getUiStrng("queueCarousel_other.viper"),
      );

      let picked = wrapper.card;

      if (!picked) return;

      // Create REAL spawned copy
      let cardData = Object.values(card_dict).find(
        (c) => c.filename === filenameBase(picked.filename),
      );

      if (!cardData) return;

      let created = new Card(cardData, card.holder);

      await addCardWithSpawnFlip(card.holder.hand, created);
      created.animate(viperSchool_conf.anim_hand);
      card.animate(viperSchool_conf.anim);
    },
  },
  potion_jaskolka: {
    name: "",
    description: "",
  },
  potion_soup: {
    name: "",
    description: "",
  },
  potion_grom: {
    name: "",
    description: "",
  },
  witcher_potion: {
    name: "",
    description: "",
    placed: async (card, row) => {
      var player = card.holder;
      var potion = viper_potions_defs[filenameBase(card.filename)];
      if (!potion) {
        console.error("NO POTION DEF", card.filename);
      } else {
        console.log("POTION", potion, player);
        if (potion.affects.me) {
          var tmp = deepClone(potion.json);
          tmp.turns_left = tmp.turns_left + 1;
          console.log("POTION ME", player.ThatPlayerId, potion.id, tmp);
          await potions.addPotion(player.ThatPlayerId, potion.id, tmp);
        }
        if (potion.affects.op) {
          var tmp2 = deepClone(potion.json);
          tmp2.turns_left = deepClone(potion.affects.op_lasts);
          console.log(
            "POTION OP",
            player.opponent().ThatPlayerId,
            potion.id,
            tmp2,
          );
          await potions.addPotion(
            player.opponent().ThatPlayerId,
            potion.id,
            tmp2,
          );
        }
        await sleep(300);
        await card.animate("morale");
      }
      await board.toGrave(card, row);
      //  board.row.forEach((r) => r.updateScore());
    },
  },
  potion_white: {
    name: "",
    description: "",
    placed: async (card, row) => {
      await potions.white_honey();
      await sleep(300);
      await card.animate("morale");

      await board.toGrave(card, row);
      //  board.row.forEach((r) => r.updateScore());
    },
  },
  magicthegathering: {
    name: "",
    description: ``,
    placed: async (card) => {
      let wrapper = { card: null };
      // Get cards directly from card_dict
      let filteredCards = Object.values(card_dict).filter((c) => {
        let strength = Number(c.strength);
        let count = Number(c.count);

        return (
          !isNaN(strength) &&
          !isNaN(count) &&
          count > mtg_conf.count_needed &&
          strength > mtg_conf.min_power &&
          strength < mtg_conf.max_power &&
          c.row !== "leader" //&&
          //c.deck !== "special" &&
          //c.deck !== "weather" &&	//Lets keep that

          //!c.witcher_sign &&
          //!c.token &&
          //!c.generated &&

          //!c.ability?.includes("hero")
        );
      });
      var seed_is = `${mtg_conf.daily_seed ? `${time_now_utc_to_b64()}` : ""}${mtg_conf.version}${turncount}${gameID}`;
      // Don't simulate opponent
      if (player_me.id !== card.holder.id) {
        card.animate(mtg_conf.anim);
        console.log("Opponent played mtg, waiting for sync.");
        if (!mtg_conf.shuffle_few_times) {
          console.log(
            `Op cards for this GameID and turn to pick from: `,
            shuffleSeeded(
              filteredCards,
              utf8ToBase64(seed_is),
              `MTG ABILITY Seeded from ${seed_is}`,
            ).array.slice(0, mtg_conf.random_max),
            `\nMTG ABILITY Seeded from ${seed_is}`,
          );
        }
        return;
      }
      ignore_usage_duration_of_card_if_pass = true;

      // Shuffle multiple times
      if (mtg_conf.shuffle_few_times) {
        for (let i = 0; i < 4; i++) {
          filteredCards.sort(() => Math.random() - 0.5);
        }
      }
      console.log(
        "MTG CARDS ",
        filteredCards,
        " OR ",
        filteredCards.slice(0, mtg_conf.random_max),
      );

      var tmp_c = shuffleSeeded(
        filteredCards,
        utf8ToBase64(seed_is),
        `MTG ABILITY Seeded from ${seed_is}`,
      );
      filteredCards = tmp_c.array;
      tmp_c = null;
      filteredCards = filteredCards.slice(0, mtg_conf.random_max);
      if (filteredCards.length <= 0) return;

      // Create TEMP cards for preview carousel
      let previewCards = filteredCards.map((data) => {
        return new Card(data, card.holder);
      });

      let container = {
        cards: previewCards,
      };

      await ui.queueCarousel(
        container,
        1,
        (c, i) => (wrapper.card = c.cards[i]),
        () => true,
        true,
        false,
        mtg_conf.topic,
      );

      let picked = wrapper.card;

      if (!picked) return;

      // Create REAL spawned copy
      let cardData = Object.values(card_dict).find(
        (c) => c.filename === filenameBase(picked.filename),
      );

      if (!cardData) return;

      let created = new Card(cardData, card.holder);

      await addCardWithSpawnFlip(card.holder.hand, created);
      created.animate(mtg_conf.anim_hand);
      card.animate(mtg_conf.anim);
    },
  },
  tgc_portal: {
    name: "",
    description: ``,
    placed: async (card) => {
      let wrapper = { card: null };
      // Get cards directly from card_dict
      let filteredCards = Object.values(card_dict).filter((c) => {
        let strength = Number(c.strength);
        let count = Number(c.count);

        return (
          !isNaN(strength) &&
          !isNaN(count) &&
          count > mtg_conf.count_needed &&
          strength > mtg_conf.min_power &&
          strength < mtg_conf.max_power &&
          c.row !== "leader" &&
          c.deck === "sky" &&
          c.ability !== "tgc_portal" //&&
          //c.deck !== "weather" &&	//Lets keep that

          //!c.witcher_sign &&
          //!c.token &&
          //!c.generated &&

          //!c.ability?.includes("hero")
        );
      });
      var seed_is = `${mtg_conf.daily_seed ? `${time_now_utc_to_b64()}` : ""}${mtg_conf.version}${turncount}${gameID}`;
      // Don't simulate opponent
      if (player_me.id !== card.holder.id) {
        card.animate(mtg_conf.anim);
        console.log("Opponent played mtg, waiting for sync.");
        if (!mtg_conf.shuffle_few_times) {
          console.log(
            `Op cards for this GameID and turn to pick from: `,
            shuffleSeeded(
              filteredCards,
              utf8ToBase64(seed_is),
              `MTG ABILITY Seeded from ${seed_is}`,
            ).array.slice(0, Math.floor(mtg_conf.random_max / 4.2)),
            `\nMTG ABILITY Seeded from ${seed_is}`,
          );
        }
        return;
      }
      ignore_usage_duration_of_card_if_pass = true;

      // Shuffle multiple times
      if (mtg_conf.shuffle_few_times) {
        for (let i = 0; i < 4; i++) {
          filteredCards.sort(() => Math.random() - 0.5);
        }
      }
      console.log(
        "MTG CARDS ",
        filteredCards,
        " OR ",
        filteredCards.slice(0, Math.floor(mtg_conf.random_max / 4.2)),
      );

      var tmp_c = shuffleSeeded(
        filteredCards,
        utf8ToBase64(seed_is),
        `MTG ABILITY Seeded from ${seed_is}`,
      );
      filteredCards = tmp_c.array;
      tmp_c = null;
      filteredCards = filteredCards.slice(
        0,
        Math.floor(mtg_conf.random_max / 4.2),
      );
      if (filteredCards.length <= 0) return;

      // Create TEMP cards for preview carousel
      let previewCards = filteredCards.map((data) => {
        return new Card(data, card.holder);
      });

      let container = {
        cards: previewCards,
      };

      await ui.queueCarousel(
        container,
        1,
        (c, i) => (wrapper.card = c.cards[i]),
        () => true,
        true,
        false,
        mtg_conf.topic,
      );

      let picked = wrapper.card;

      if (!picked) return;

      // Create REAL spawned copy
      let cardData = Object.values(card_dict).find(
        (c) => c.filename === filenameBase(picked.filename),
      );

      if (!cardData) return;

      let created = new Card(cardData, card.holder);

      await addCardWithSpawnFlip(card.holder.hand, created);
      created.animate(mtg_conf.anim_hand);
      card.animate(mtg_conf.anim);
    },
  },
  dopler: {
    name: "",
    description: "",

    placed: async (card, row) => {
      try {
        card.animate2("dopler");

        // ====================================
        // GET ENEMY FACTION
        // ====================================

        let enemyFaction = null;
        let seed_real_id = "aaa";
        if (player_me.id !== card.holder.id) {
          enemyFaction = player_me.leader.faction;
        } else {
          enemyFaction = player_op.leader.faction;
        }

        console.log("[DOPLER] Enemy faction:", enemyFaction);

        // ====================================
        // FIND VALID TARGETS
        // ====================================

        let filteredCards = Object.values(card_dict).filter((c) => {
          let strength = Number(c.strength);

          // always exclude leaders
          if (c.row === "leader") return false;

          // syndicate = all factions allowed (ignore faction filter)
          if (enemyFaction === "syndicate") {
            return (
              c.deck !== "neutral" &&
              Object.keys(syndicate_faction_clone).includes(c.deck) &&
              !isNaN(strength) &&
              strength >= 7 &&
              strength <= 15 &&
              ["close", "ranged", "siege"].includes(c.row) &&
              !c.token &&
              !c.generated
            );
          } else {
            // normal faction filtering
            return (
              c.deck === enemyFaction &&
              !isNaN(strength) &&
              strength >= 7 &&
              strength <= 15 &&
              ["close", "ranged", "siege"].includes(c.row) &&
              !c.token &&
              !c.generated
            );
          }
        });

        console.log(
          "[DOPLER] mode:",
          enemyFaction === "syndicate" ? "syndicate" : "faction",
          "candidates:",
          filteredCards.length,
        );

        // ====================================
        // FALLBACK
        // ====================================

        if (!filteredCards.length) {
          console.warn(
            "[DOPLER] No valid faction cards found, using fallback.",
          );

          let fallback = Object.values(card_dict).find(
            (c) => c.filename === "leshen",
          );

          if (fallback) filteredCards = [fallback];
        }

        // ====================================
        // SEEDED SHUFFLE
        // ====================================

        var seed_is = `${mtg_conf.version}${turncount}${enemyFaction}`;

        let shuffled = shuffleSeeded(
          filteredCards,
          utf8ToBase64(seed_is),
          `dopler seeded from ${seed_is}`,
        ).array;

        // ====================================
        // PICK TARGET
        // ====================================

        let picked = shuffled[0];
        if (it_is_me_an_doppler?.a ?? false) {
          picked = it_is_me_an_doppler.b;
        }
        it_is_me_an_doppler = { a: true, b: picked };

        console.log("[DOPLER] Picked:", picked);
        console.log("[DOPLER] Picked:", picked.name);

        // ====================================
        // CREATE NEW CARD COPY
        // ====================================

        let fakeData = structuredClone(picked);

        // keep Dopler identity
        fakeData.name = "Doppler";

        // keep copied artwork
        fakeData.filename = filenameBase(picked.filename);

        // hero + avenger
        fakeData.ability = "hero dopavenger";

        // custom avenger target
        // fakeData.avenger = "dopler_negative";

        // mark generated
        fakeData.is_dopler_generated = true;

        let spawned = new Card(fakeData, card.holder.opponent());
        console.log("[DOPLER] spawned", fakeData, spawned);
        await sleep(1600);
        // ====================================
        // REMOVE ORIGINAL FOREVER
        // ====================================

        const targetRowName = picked.row;
        if (row) {
          const dstRow = board.getRow(
            spawned,
            targetRowName,
            card.holder.opponent(),
          );
          await CardFlipFx.doplerMorph(card, row, dstRow);
          row.removeCard(card);
        }

        // completely erase card
        card.removed = [];
        card.abilities = [];
        card.basePower = 0;
        card.power = 0;

        // ====================================
        // SPAWN COPY ON ENEMY FIELD
        // ====================================

        await board.addCardToRow(
          spawned,
          targetRowName,
          card.holder.opponent(),
        );

        await spawned.animate("dopavenger");
        if (card.holder.ThatPlayerId !== player_me.ThatPlayerId) {
          it_is_me_an_doppler = null;
        }
      } catch (e) {
        console.log("[DOPLER ERROR]", e);
      }
    },

    weight: () => 40,
  },
  reinforce: {
    name: "",
    description: "",

    placed: async (card) => {
      var tasks = [];
      try {
        card.animate("muster2");
        console.log("[REINFORCE] running for:", card.name);

        const targets = findReinforceTargets(filenameBase(card.filename));

        if (!targets || targets.length === 0) {
          console.warn("[REINFORCE] No reinforce targets for:", card.name);
          return;
        }

        for (const targetData of targets) {
          let spawnCount = Number(targetData.reinforce?.spawn_count || 1);

          for (let i = 0; i < spawnCount; i++) {
            tasks.push(
              (async () => {
                let spawned = new Card(targetData, card.holder);

                console.log("[REINFORCE] spawning:", targetData.name);

                await board.addCardToRow(spawned, targetData.row, card.holder);
                await sleep(3);
                await spawned.animate("reinforce");
              })(),
            );
          }
          await Promise.all(tasks); // if cards x, card y ....
        }
        //await Promise.all(tasks); // if all cards at once
      } catch (e) {
        console.log("[REINFORCE ERROR]", e);
      }
    },

    weight: () => 35,
  },
  medic: {
    name: "",
    description: "",
    placed: async (card) => {
      if (card.holder.id === player_me.id) {
        med_draw = 1;
        ignore_usage_duration_of_card_if_pass = true;
        await sleep(200);
      }

      let grave = board.getRow(card, "grave", card.holder);

      // Use medicsdraw if defined, otherwise default to 1
      var reviveCount = typeof medicsdraw === "number" ? medicsdraw : 1;
      if (
        player_me.leader?.abilities?.[0] === "mediclove" ||
        player_op.leader?.abilities?.[0] === "mediclove"
      ) {
        reviveCount++;
        // await ui.notification("medicextra", ui_display_times.faction_ability);
      }

      for (let revive = 0; revive < reviveCount; revive++) {
        let units = card.holder.grave
          .findCards((c) => c.isUnit() && !c.abilities.includes("fireworks"))
          .filter((c) => c.row !== "NaR")
          .filter((c) => c.abilities.includes("decoy2") !== true);

        if (units.length <= 0) break;

        let wrapper = { card: null };
        var res = null;
        if (game.randomRespawn) {
          units.sort((a, b) => {
            const powerDiff = b.basePower - a.basePower;
            if (powerDiff !== 0) return powerDiff;
            return a.filename.localeCompare(b.filename);
          });

          res = units[0];
        } else if (card.holder.controller instanceof ControllerOpponent) {
          console.log(
            "Opponent has played a medic, wait for him to choose which card to respawn",
          );
          await sleep(medic_ability_revive_wait_a_second);
          let reviveData = await waitForMedicRevive();
          console.log("reviveData 1", reviveData);
          reviveData = grave.cards.filter(
            (c) => c.filename === reviveData.card,
          )[0];
          console.log("reviveData 2", reviveData);
          if (!reviveData) break;

          res = reviveData;

          // if (!res) break;
        } else {
          const canRevive = (c) => {
            const abilities = Array.isArray(c?.abilities) ? c.abilities : [];

            return (
              c?.isUnit?.() === true &&
              c.row !== "NaR" &&
              !abilities.includes("fireworks") &&
              !abilities.includes("decoy") &&
              !abilities.includes("decoy2") &&
              c.isDecoy !== true &&
              c.isDecoyMath !== true
            );
          };

          await ui.queueCarousel(
            card.holder.grave,
            1,
            (c, i) => (wrapper.card = c.cards[i]),
            canRevive,
            true,
          );

          res = wrapper.card;

          // Extra validation
          if (!canRevive(res)) break;
        }

        if (!res) break;
        console.log("Medic revived:", res.filename);
        // Wait until something is assigned to this medic.
        // waitForMedicRevive() should shift() the first entry from medicrevivethat.
        // Send the revive choice to the opponent if this is our client.
        if (
          card.holder.id === player_me.id &&
          !(card.holder.controller instanceof ControllerOpponent)
        ) {
          extraJSON.push(
            //    JSON.stringify({
            {
              type: "medicDraw",
              card: res.filename,
            },
            //   }),
          );

          console.log(
            "extra json now",
            extraJSON,
            JSON.stringify({
              type: "medicDraw",
              card: res.filename,
            }),
          );
        }

        // On the remote client, wait for the owner to tell us which card was revived.
        if (card.holder.controller instanceof ControllerOpponent) {
          grave.removeCard(res);
          grave.addCard(res);

          await res.animate("medic");
          await res.autoplay(grave);
        } else {
          grave.removeCard(res);
          grave.addCard(res);

          await res.animate("medic");
          await res.autoplay(grave);
        }
      }

      return;
    },
  },
  medic_n: {
    name: "",
    description: "",
    placed: async (card) => {
      if (card.holder.id === player_me.id) {
        med_draw = 1;
        ignore_usage_duration_of_card_if_pass = true;
        await sleep(200);
      }

      let grave = board.getRow(card, "grave", card.holder);

      // Use medicsdraw if defined, otherwise default to 1
      var reviveCount = typeof medicsdraw === "number" ? medicsdraw : 1;
      if (
        player_me.leader?.abilities?.[0] === "mediclove" ||
        player_op.leader?.abilities?.[0] === "mediclove"
      ) {
        reviveCount++;
        // await ui.notification("medicextra", ui_display_times.faction_ability);
      }

      for (let revive = 0; revive < reviveCount; revive++) {
        let units = card.holder.grave
          .findCards((c) => c.isUnit() && !c.abilities.includes("fireworks"))
          .filter((c) => c.row !== "NaR")
          .filter((c) => c.abilities.includes("decoy2") !== true);

        if (units.length <= 0) break;

        let wrapper = { card: null };
        var res = null;
        if (game.randomRespawn) {
          units.sort((a, b) => {
            const powerDiff = b.basePower - a.basePower;
            if (powerDiff !== 0) return powerDiff;
            return a.filename.localeCompare(b.filename);
          });

          res = units[0];
        } else if (card.holder.controller instanceof ControllerOpponent) {
          console.log(
            "Opponent has played a medic, wait for him to choose which card to respawn",
          );
          await sleep(medic_ability_revive_wait_a_second);
          let reviveData = await waitForMedicRevive();
          console.log("reviveData 1", reviveData);
          reviveData = grave.cards.filter(
            (c) => c.filename === reviveData.card,
          )[0];
          console.log("reviveData 2", reviveData);
          if (!reviveData) break;

          res = reviveData;

          // if (!res) break;
        } else {
          const canRevive = (c) => {
            const abilities = Array.isArray(c?.abilities) ? c.abilities : [];

            return (
              c?.isUnit?.() === true &&
              c.row !== "NaR" &&
              !abilities.includes("fireworks") &&
              !abilities.includes("decoy") &&
              !abilities.includes("decoy2") &&
              c.isDecoy !== true &&
              c.isDecoyMath !== true
            );
          };

          await ui.queueCarousel(
            card.holder.grave,
            1,
            (c, i) => (wrapper.card = c.cards[i]),
            canRevive,
            true,
          );

          res = wrapper.card;

          // Extra validation
          if (!canRevive(res)) break;
        }

        if (!res) break;
        console.log("Medic revived:", res.filename);
        // Wait until something is assigned to this medic.
        // waitForMedicRevive() should shift() the first entry from medicrevivethat.
        // Send the revive choice to the opponent if this is our client.
        if (
          card.holder.id === player_me.id &&
          !(card.holder.controller instanceof ControllerOpponent)
        ) {
          extraJSON.push(
            //    JSON.stringify({
            {
              type: "medicDraw",
              card: res.filename,
            },
            //   }),
          );

          console.log(
            "extra json now",
            extraJSON,
            JSON.stringify({
              type: "medicDraw",
              card: res.filename,
            }),
          );
        }

        // On the remote client, wait for the owner to tell us which card was revived.
        if (card.holder.controller instanceof ControllerOpponent) {
          grave.removeCard(res);
          grave.addCard(res);

          await res.animate("necromancy");
          await res.autoplay(grave);
        } else {
          grave.removeCard(res);
          grave.addCard(res);

          await res.animate("necromancy");
          await res.autoplay(grave);
        }
      }

      return;
    },
  },
  morale: {
    name: "",
    description: "",
    placed: async (card) => await card.animate("morale"),
  },
  iceshock: {
    name: "",
    description: "",
    placed: async (card) => {
      try {
        const conf = iceshock_conf;
        const cands = iceshockCandidates(card, conf);
        if (cands.length === 0) return;

        let target = null;

        if (card.holder.controller instanceof ControllerOpponent) {
          const pick = iceshock_pick_in;
          iceshock_pick_in = null;
          if (pick) target = cands.find((x) => x.key === pick.key);
          if (!target) target = iceshockRandomFallback(card, cands);
        } else {
          const direct = iceshock_playing_card === card;
          if (conf.user_pick && direct) {
            let picked = null;
            try {
              picked = await ui.pickBoardCard(
                cands.map((x) => x.c),
                getUiStrng("iceshock"),
              );
            } catch (err) {
              console.log("[ICESHOCK] board pick failed, using random", err);
            }
            const wrapper = { card: picked };
            target = cands.find((x) => x.c === wrapper.card);
          }
          if (!target) target = iceshockRandomFallback(card, cands);
          if (direct) {
            iceshock_pick_out = {
              key: target.key,
              index: target.idx,
              filename: target.c.filename,
              row: target.r.id,
            };
          }
        }
        const victim = target.c;

        await Promise.all([
          victim.animate(conf.anim_victim),
          card.animate(conf.anim_self),
        ]);

        if (victim.hero) {
          victim.setIcedBase(victim.basePower, false);
          card.setIcedBase(conf.hero_thief_power, true);
        } else {
          const { stolen, out } = iceshockCalcSteal(victim.basePower, conf);
          victim.setIcedBase(out);
          card.setIcedBase(card.basePower + stolen);
        }
        target.r.updateScore();
        const own = board.row.find((r) => r.cards.includes(card));
        if (own) own.updateScore();
      } catch (e) {
        console.log("[ICESHOCK ERROR]", e);
      }
    },
    weight: () => 30,
  },
  powergain: {
    name: "",
    description: "", //powergain.desc,
    placed: async (card) => await card.animate("powergain"),
  },
  bond: {
    name: "",
    description: "",
    placed: async (card) => {
      let bonds = board
        .getRow(card, card.row, card.holder)
        .findCards((c) => c.name_muster === card.name_muster);
      if (bonds.length > 1)
        await Promise.all(bonds.map((c) => c.animate("bond")));
    },
  },
  bondwitcher: {
    name: "Witcher Unity",
    description:
      "(Witcher Forces Faction; For each Witcher on board increase a bit base strength of Witcher School)",

    placed: async (card) => {
      const cards = board.getPlayerRows(card.holder, true);

      const bonds = cards.filter((c) => c.abilities?.includes("bondwitcher"));

      const schools = cards.filter((c) =>
        c.abilities?.includes("witcherschool"),
      );

      console.log("witcher bonding", bonds, schools);
      if (schools.length === 0) {
      } else {
        //  if (bonds.length > 1) {
        await Promise.all(
          bonds.map((c) => c.animate("witcherbonding")), // change me later
        );
        //  }

        await Promise.all(schools.map((c) => c.animate("powergain")));
      }
    },
  },
  witcherschool: {
    name: "",
    description: "",
    placed: async (card) => await card.animate("powergain"),
  },
  avenger: {
    name: "",
    description: "",
    removed: async (card) => {
      try {
        const spawn = card._avengerSpawn || createAvengerSpawn(card, "");
        card._avengerSpawn = null;
        if (!spawn) {
          console.warn("No avenger target found for:", card.name);
          return;
        }
        await board.addCardToRow(spawn.bdf, spawn.row_is, card.holder);
        await spawn.bdf.animate("avenger_spawn_creature");
      } catch (e) {
        console.log(e);
      }
    },
    weight: () => 50,
  },
  dopavenger: {
    name: "",
    description: "",
    removed: async (card) => {
      try {
        const spawn = card._avengerSpawn || createAvengerSpawn(card, "dop");
        card._avengerSpawn = null;
        if (!spawn) {
          console.warn("No avenger target found for:", card.name);
          return;
        }
        await board.addCardToRow(spawn.bdf, spawn.row_is, card.holder);
        await spawn.bdf.animate("dopler_spawn_creature");
      } catch (e) {
        console.log(e);
      }
    },
    weight: () => 50,
  },
  //	avenger_kambi: {
  //		name: "",
  //		description: "",
  //		removed: async card => {
  //			try {
  //			console.log("kambi")
  //			let bdf = new Card(card_dict[197], card.holder);
  //		bdf.removed.push( () => setTimeout( () => bdf.holder.grave.removeCard(bdf), 1001) );
  //			await board.addCardToRow(bdf, "close", card.holder);
  //			} catch (e) {
  //				console.log(e);
  //			}
  //		},
  //	weight: () => 50
  //},
  avenger_kambi: {
    name: "",
    description: "",
    removed: async (card) => {
      try {
        console.log("kambi");

        const targetData = findAvengerTarget(filenameBase(card.filename));

        if (!targetData) {
          console.warn("No avenger target found for:", card.name);
          return;
        }

        let bdf = new Card(targetData, card.holder);

        bdf.removed.push(() =>
          setTimeout(() => removeSpawnFromGrave(bdf), 1001),
        );

        await board.addCardToRow(bdf, "close", card.holder);
      } catch (e) {
        console.log(e);
      }
    },
    weight: () => 50,
  },
  foltest_king: {
    description: "",
    activated: async (card) => {
      let out = card.holder.deck.findCard(
        (c) => c.name_muster === "Impenetrable Fog",
      );
      if (out) await out.autoplay(card.holder.deck);
    },
    weight: (card, ai) => ai.weightWeatherFromDeck(card, "fog"),
  },
  bucket: {
    description: ``,
  },
  scorchstopper_single: {
    description: ``,
  },
  keadwen_weather: {
    description: ``,

    activated: async (card) => {
      const holder = card.holder;

      const fog = holder.deck.findCard(
        (c) => c.name_muster === "Impenetrable Fog",
      );

      // always consume leader charge first or guarantee consumption
      const isPlayer = holder.id === player_me.id;
      ability_remove_force(isPlayer ? "me" : "op", 1);

      if (fog) {
        await fog.autoplay(holder.deck);
      }
    },

    weight: (card, ai) => ai.weightWeatherFromDeck(card, "fog"),
  },
  foltest_lord: {
    description: "",
    activated: async () => {
      tocar("clear", false);
      await weather.clearWeather();
    },
    weight: (card, ai) => ai.weightCard({ row: "weather", name: "" }),
  },
  foltest_siegemaster: {
    description: "",
    activated: async (card) =>
      await board.getRow(card, "siege", card.holder).leaderHorn(),
    weight: (card, ai) =>
      ai.weightHornRow(card, board.getRow(card, "siege", card.holder)),
  },
  foltest_steelforged: {
    description: "",
    activated: async (card) => await ability_dict["scorch_s"].placed(card),
    weight: (card, ai, max) => ai.weightScorchRow(card, max, "siege"),
  },
  foltest_son: {
    description: "",
    activated: async (card) => await ability_dict["scorch_r"].placed(card),
    weight: (card, ai, max) => ai.weightScorchRow(card, max, "ranged"),
  },
  emhyr_imperial: {
    description: "",
    activated: async (card) => {
      let out = card.holder.deck.findCard(
        (c) => c.name_muster === "Torrential Rain",
      );
      if (out) await out.autoplay(card.holder.deck);
    },
    weight: (card, ai) => ai.weightWeatherFromDeck(card, "rain"),
  },
  nilf_drawmaster: {
    description: "",
    activated: async (card) => {
      console.log("nilf_drawmaster");

      let player = card.holder;

      // Stop if hand already big enough
      if (player.hand.cards.length >= nilfard_drawmaster.handshort) return;

      let grave = player.grave;
      let deck = player.deck;

      console.log("grave and deck", grave, deck);

      let graveUnits = grave.findCards((c) => c.isUnit());

      // How many bonus draws we get from "dead"
      let bonusDraws = Math.min(graveUnits.length, nilfard_drawmaster.drawdead);

      // Total draws = base + bonus from grave
      let totalDraws = nilfard_drawmaster.drawalive + bonusDraws;

      console.log(
        "Drawing:",
        totalDraws,
        "(base:",
        nilfard_drawmaster.drawalive,
        "+ bonus:",
        bonusDraws,
        ")",
      );

      // Draw everything from deck
      for (let i = 0; i < totalDraws; i++) {
        if (deck.cards.length > 0) await deck.draw(player.hand);
      }
    },
  },
  temeria_call: {
    description: "",
    activated: async (card) => {
      var is_allowed = false;
      if (card.holder.tag === "me") {
        is_allowed = player_op.passed;
      } else {
        is_allowed = player_me.passed;
      }
      console.log("TEMERIAAAAAAA", is_allowed, card.holder.tag);
      if (is_allowed) {
        return false;
      }
      // Find Temeria in card_dict
      const targetData = Object.values(card_dict).find(
        (c) => c.id === "1032",
        // alternatively: c.filename === "temeriacall"
      );

      if (!targetData) {
        console.warn("Temeria card not found");
        return;
      }

      // Create a fresh copy for the leader's owner
      const spawned = new Card(targetData, card.holder);

      // Place it in the close combat row
      await board.addCardToRow(spawned, "close", card.holder);
      if (card.holder.tag === "me") {
        player_me.setPassed(true);
      } else {
        player_op.setPassed(true);
      }
    },
  },
  darkness_storm_leader: {
    description: "",
    activated: async (card) => {
      // Find the card data in card_dict
      const targetData = Object.values(card_dict).find(
        (c) => c.filename === "darkstorm",
      );

      if (!targetData) {
        console.warn("Darkness Storm card not found");
        return;
      }

      // Create cards from thin air
      const myStorm = new Card(targetData, player_me);
      const opStorm = new Card(targetData, player_op);

      // Spawn onto close rows
      await Promise.all([
        board.addCardToRow(myStorm, "close", player_me),
        board.addCardToRow(opStorm, "close", player_op),
      ]);
      await ui.notification("darkstorm", ui_display_times.faction_ability);
    },
  },
  turn_skiper: {
    description: "", //turn_skipper_conf.desc,
  },
  d20cloner: {
    description: "", //d20cloner.desc,
  },
  gaunter_neutral_leader: {
    description: ``,
    activated: async (card) => {
      const me = player_me;
      const op = player_op;

      const myDraws = Math.floor(
        me.grave.cards.length * gaunter_lider.revive + 1,
      );
      const opDraws = Math.floor(
        op.grave.cards.length * gaunter_lider.revive + 1,
      );
      await ui.notification("gaunter", ui_display_times.faction_ability);
      for (let i = 0; i < myDraws; i++)
        if (me.deck.cards.length) await me.deck.draw(me.hand);

      for (let i = 0; i < opDraws; i++)
        if (op.deck.cards.length) await op.deck.draw(op.hand);

      await Promise.resolve();
    },
  },
  emhyr_emperor: {
    description: "",
    activated: async (card) => {
      // Wait for the opponent to close the carousel
      if (card.holder.controller instanceof ControllerOpponent) {
        await new Promise((resolve) => {
          const handleMessage = async (event) => {
            const data = await recv_and_decomp(event);
            if (data.type === "containerClosed") {
              resolve(true);
            }
          };
          socket.addEventListener("message", handleMessage);
        });

        return;
      }
      let container = new CardContainer();
      container.cards = card.holder
        .opponent()
        .hand.findCardsRandom(() => true, 3);
      Carousel.curr.cancel();
      await ui.viewCardsInContainer(container);
    },
    weight: (card) => {
      let count = card.holder.opponent().hand.cards.length;
      return count === 0 ? 0 : Math.max(10, 10 * (8 - count));
    },
  },
  emhyr_whiteflame: {
    description: "",
  },
  emhyr_whiteflame2: {
    description: "",
    activated: async (card, deck) => {},
  },
  emhyr_relentless: {
    description: "",
    activated: async (card) => {
      let resp = null;
      let grave = board.getRow(card, "grave", card.holder.opponent());
      if (grave.findCards((c) => c.isUnit()).length === 0) return;

      if (card.holder.controller instanceof ControllerOpponent) {
        const newCard = await new Promise((resolve) => {
          showSideTooltip("Waiting for opponent to draw a card");
          const handleMessage = async (event) => {
            const data = await recv_and_decomp(event);

            if (data.type === "addCardHand") {
              // Edit by Rick: Previously this would try to choose the card based on replicated index.
              // But it looks like the array order isn't synchronized so now using filename instead.
              // OLD: const drawnCard = grave.cards.filter(c => c.isUnit())[data.index]
              const drawnCard = grave.cards.filter(
                (c) => c.filename === data.card,
              )[0];

              if (drawnCard) {
                drawnCard.holder = player_op;
                resolve(drawnCard);
              }
            }
          };
          socket.addEventListener("message", handleMessage);
        });
        newCard.holder = player_op;
        board.toHand(newCard, grave);
        return;
      }
      ignore_usage_duration_of_card_if_pass = true;
      Carousel.curr.cancel();
      await ui.queueCarousel(
        grave,
        1,
        (c, i) => {
          let newCard = c.cards[i];
          const resp = c.cards[i];
          extraJSON.push(
            JSON.stringify({ type: "addCardHand", card: resp.filename }),
          );

          console.log(
            "extra json now",
            extraJSON,
            JSON.stringify({ type: "addCardHand", card: resp.filename }),
          );
          newCard.holder = card.holder;
          board.toHand(newCard, grave);

          // Edit by Rick: Adding a line here to actually return the card object, otherwise the gwent.js edit can't read filename.
          return newCard;
        },
        (c) => c.isUnit(),
        true,
      );
    },
    weight: (card, ai, max, data) =>
      ai.weightMedic(data, 0, card.holder.opponent()),
  },
  emhyr_invader: {
    // Edit by Rick: Modified to explain the altered effect that doesn't cause desyncs.
    // OLD: description: "",
    description: "",
    gameStart: () => (game.randomRespawn = true),
  },
  eredin_commander: {
    description: "",
    activated: async (card) =>
      await board.getRow(card, "close", card.holder).leaderHorn(),
    weight: (card, ai) =>
      ai.weightHornRow(card, board.getRow(card, "close", card.holder)),
  },
  eredin_bringer_of_death: {
    name: "",
    description: "",

    activated: async (card) => {
      if (!card.holder.grave.cards.length) {
        card.holder.tag === "me" ? player_me.endRound() : player_op.endRound();
        return;
      }

      let newCard;

      if (card.holder.controller instanceof ControllerOpponent) {
        // don't wait for containerClosed

        const sourceCard = card.holder.grave.cards.find((c) => c.isUnit());
        if (!sourceCard) return;

        // create a fresh copy
        const cardData = Object.values(card_dict).find(
          (cd) => cd.filename === filenameBase(sourceCard.filename),
        );

        if (!cardData) return;

        newCard = new Card(cardData, card.holder);

        // cosmetic hand counter if needed
        const op_counter = document.getElementById("hand-count-op");
        if (op_counter) op_counter.innerHTML = player_op.hand.cards.length + 1;

        await addCardWithSpawnFlip(card.holder.hand, newCard);

        return;
      }

      Carousel.curr.exit();
      ignore_usage_duration_of_card_if_pass = true;
      await ui.queueCarousel(
        card.holder.grave,
        1,
        (c, i) => (newCard = c.cards[i]),
        (c) => c.isUnit(),
        false,
        false,
      );

      if (newCard) await board.toHand(newCard, card.holder.grave);
    },

    weight: (card, ai, max, data) => ai.weightMedic(data, 0, card.holder),
  },
  eredin_destroyer: {
    description: "",

    activated: async (card) => {
      let hand = board.getRow(card, "hand", card.holder);
      let deck = {
        ...player_me.deck,
        cards: [...player_me.deck.cards],
      };
      deck.cards.sort((a, b) => a.name.localeCompare(b.name));

      console.log("[EREDIN_DESTROYER] Ability activated.", hand, deck);

      // Don't simulate opponent
      if (player_me.id !== card.holder.id) {
        console.log(
          "[EREDIN_DESTROYER] Opponent played card, waiting for sync.",
        );
        return;
      }
      ignore_usage_duration_of_card_if_pass = true;

      if (hand.cards.length < 2) {
        console.log("FAILED NOT ENOUGHT CARDS");
        return false;
      }

      if (Carousel.curr) Carousel.curr.exit();

      // =========================
      // BANISH CARD 1
      // =========================
      console.log("[EREDIN_DESTROYER] Choosing first card to banish.", hand);

      await ui.queueCarousel(
        hand,
        1,
        (c, i) => {
          let removed = c.cards[i];

          console.log(
            "[EREDIN_DESTROYER] Banishing card 1:",
            removed.name || removed.filename,
          );

          // Permanently remove card
          c.removeCard(removed);

          if (Carousel.curr) Carousel.curr.update();

          return removed;
        },
        () => true,
        false,
        false,
        getUiStrng("queueCarousel_other.eredin1"),
      );

      await new Promise((r) => setTimeout(r, 300));

      // =========================
      // BANISH CARD 2
      // =========================
      console.log("[EREDIN_DESTROYER] Choosing second card to banish.", hand);

      await ui.queueCarousel(
        hand,
        1,
        (c, i) => {
          let removed = c.cards[i];

          console.log(
            "[EREDIN_DESTROYER] Banishing card 2:",
            removed.name || removed.filename,
          );

          // Permanently remove card
          c.removeCard(removed);

          if (Carousel.curr) Carousel.curr.update();

          return removed;
        },
        () => true,
        false,
        false,
        getUiStrng("queueCarousel_other.eredin2"),
      );

      await new Promise((r) => setTimeout(r, 300));

      // =========================
      // CHOOSE CARD TO COPY
      // =========================
      console.log("[EREDIN_DESTROYER] Choosing card from deck to copy.", deck);

      let wrapper = { card: null };

      await ui.queueCarousel(
        deck,
        1,
        (c, i) => {
          wrapper.card = c.cards[i];

          console.log(
            "[EREDIN_DESTROYER] Selected deck card:",
            wrapper.card.name || wrapper.card.filename,
          );

          return c.cards[i];
        },
        () => true,
        true,
        false,
        getUiStrng("queueCarousel_other.eredin_ok"),
      );

      if (!wrapper.card) {
        console.log("[EREDIN_DESTROYER] No card selected.");
        return;
      }

      // =========================
      // CREATE COPY
      // =========================
      let copiedData = Object.values(card_dict).find(
        (cd) => cd.filename === filenameBase(wrapper.card.filename),
      );

      if (!copiedData) {
        console.log(
          "[EREDIN_DESTROYER] Failed to find card data for:",
          wrapper.card.filename,
        );
        return;
      }

      let created = new Card(copiedData, card.holder);

      console.log(
        "[EREDIN_DESTROYER] Creating copy:",
        created.name || created.filename,
      );

      await addCardWithSpawnFlip(card.holder.hand, created);

      console.log("[EREDIN_DESTROYER] Ability finished.");
    },

    weight: (card, ai) => {
      let cards = ai
        .discardOrder(card)
        .splice(0, 2)
        .filter((c) => c.basePower < 7);

      if (cards.length < 2) return 0;

      return 30;
    },
  },
  eredin_king: {
    description: "",
    activated: async (card) => {
      let deck = board.getRow(card, "deck", card.holder);

      // Wait for the opponent to choose which weather card to play
      if (card.holder.controller instanceof ControllerOpponent) {
        const card = await new Promise((resolve) => {
          try {
            showSideTooltip("Waiting for opponent to pick weather card");
          } catch (e) {}
          const handleMessage = async (event) => {
            const data = await recv_and_decomp(event);
            if (data.type === "weatherDraw") {
              const drawnCard = deck.cards.filter(
                (c) => c.faction === "weather" && c.filename === data.card,
              )[0];
              if (drawnCard) {
                resolve(drawnCard);
              }
            }
          };
          socket.addEventListener("message", handleMessage);
        });
        board.toWeather(card, deck);
      } else {
        //        med_draw = "EredinKIng";
        await sleep(100);
        Carousel.curr.cancel();
        await ui.queueCarousel(
          deck,
          1,
          (c, i) => {
            const resp = c.cards[i]; // captures selected card (i hope, didnt dig into it)

            board.toWeather(resp, deck);

            extraJSON.push(
              JSON.stringify({ type: "weatherDraw", card: resp.filename }),
            );

            console.log(
              "extra json now",
              extraJSON,
              JSON.stringify({ type: "weatherDraw", card: resp.filename }),
            );
          },
          (c) => c.faction === "weather",
          true,
        );
      }
    },
    weight: (card, ai, max) => ability_dict["eredin_king"].helper(card).weight,
    helper: (card) => {
      let weather = card.holder.deck.cards
        .filter((c) => c.row === "weather")
        .reduce(
          (a, c) => (a.map((c) => c.name).includes(c.name) ? a : a.concat([c])),
          [],
        );

      let out,
        weight = -1;
      weather.forEach((c) => {
        let w = card.holder.controller.weightWeatherFromDeck(c, c.abilities[0]);
        if (w > weight) {
          weight = w;
          out = c;
        }
      });
      return { card: out, weight: weight };
    },
  },
  eredin_treacherous: {
    description: "",
    gameStart: () => (game.doubleSpyPower = true),
  },
  francesca_queen: {
    description: "",
    activated: async (card) => await ability_dict["scorch_c"].placed(card),
    weight: (card, ai, max) => ai.weightScorchRow(card, max, "close"),
  },
  francesca_beautiful: {
    description: "",
    activated: async (card) =>
      await board.getRow(card, "ranged", card.holder).leaderHorn(),
    weight: (card, ai) =>
      ai.weightHornRow(card, board.getRow(card, "ranged", card.holder)),
  },
  francesca_daisy: {
    description: "",
    placed: (card) =>
      game.gameStart.push(() => {
        let draw = card.holder.deck.removeCard(0);
        card.holder.hand.addCard(draw);
        return true;
      }),
  },
  francesca_pureblood: {
    description: "",
    activated: async (card) => {
      let out = card.holder.deck.findCard(
        (c) => c.name_muster === "Biting Frost",
      );
      if (out) await out.autoplay(card.holder.deck);
    },
    weight: (card, ai) => ai.weightWeatherFromDeck(card, "frost"),
  },
  francesca_hope: {
    description: "",
    activated: async (card) => {
      // one at a time: every move changes the bonuses and debuffs of two rows
      for (const move of ability_dict["francesca_hope"].helper(card))
        await board.moveTo(move.card, move.to, move.from);
    },
    weight: (card) =>
      ability_dict["francesca_hope"]
        .helper(card)
        .reduce((a, move) => a + move.weight, 0),
    // Plans the moves of "agile" and "all" cards without touching the board.
    helper: (card) => {
      const targets = {
        agile: ["close", "ranged"],
        all: ["close", "ranged", "siege"],
      };
      // row effect cards stay where they were played
      const fixed = [
        "yrden",
        "axii",
        "axii_p",
        "igni",
        "darkstorm",
        "quen",
        "wshield",
      ];
      // copies of the rows: the score code reads cards and effects from these
      const sim = {};
      for (const name of targets.all) {
        const row = board.getRow(card, name);
        const copy = Object.create(row);
        copy.cards = [...row.cards];
        copy.effects = { ...row.effects, bond: { ...row.effects.bond } };
        sim[name] = { row, copy };
      }
      const strength = (copy, c) => {
        const pending = c.pendingScorch;
        const power = copy.calcCardScore_work(c);
        c.pendingScorch = pending; // scoring a Dark Storm row marks the card
        const burns =
          !c.hero && copy.cards.some((x) => x.filename === "darkstorm");
        return burns || power >= killoverpowercard ? 0 : power;
      };
      const total = (copy) =>
        copy.cards.reduce((sum, c) => sum + strength(copy, c), 0);
      const shift = (c, from, to) => {
        from.cards.splice(from.cards.indexOf(c), 1);
        from.updateState(c, false);
        to.cards.push(c);
        to.updateState(c, true);
      };

      const movable = targets.all.flatMap((name) =>
        sim[name].copy.cards
          .filter((c) => targets[c.row] && !fixed.includes(c.filename))
          .map((c) => ({ card: c, at: name })),
      );
      const moves = [];
      // a move can open up another one, so look a few times
      for (let pass = 0; pass < 3; pass++) {
        let moved = false;
        for (const item of movable) {
          const c = item.card;
          const here = sim[item.at].copy;
          let best = null;
          for (const name of targets[c.row]) {
            if (name === item.at) continue;
            const there = sim[name].copy;
            const before = total(here) + total(there);
            shift(c, here, there);
            const gain = total(here) + total(there) - before;
            shift(c, there, here);
            if (gain > 0 && (!best || gain > best.gain)) best = { name, gain };
          }
          if (!best) continue;
          shift(c, here, sim[best.name].copy);
          moves.push({
            card: c,
            from: sim[item.at].row,
            to: sim[best.name].row,
            weight: best.gain,
          });
          item.at = best.name;
          moved = true;
        }
        if (!moved) break;
      }
      return moves;
    },
  },
  mediclove: {
    description: "",
  },
  crach_an_craite: {
    description: "",
    activated: async (card) => {
      // Edit by Rick: Everything below is new.
      // Previous version let both clients individually add the cards back to the deck at random positions. Problematic as then the next deck draw (e.g. Spy cards) will draw a different card per client.
      // This would be subject to desyncs to matter the below board.toDeck() implementation as decks are specifically implemented via overrides in gwent.js to always add new cards at a random index.
      // Secondly, graveyard order is inconsistent between clients so even if these cards are returned to the bottom of the deck you run the risk of *eventually* drawing these inconsistently ordered cards.
      // First I tried fixing this with sockets (both clients run the visual logic but afterwards the OP dictates both players' new decks similar to the start of the round after card redraw is implemented).
      // Had some input await issues there so plan B (current) is to just sort the graveyards and then append them to the end of each player's deck.
      // OLD: Promise.all(card.holder.grave.cards.map(c => board.toDeck(c, card.holder.grave)));
      // OLD: await Promise.all(card.holder.opponent().grave.cards.map(c => board.toDeck(c, card.holder.opponent().grave)));

      // Deterministic: sort grave cards by filename so both clients iterate same order.
      const meGraveSorted = [...card.holder.grave.cards].sort((a, b) =>
        (a.filename || "").localeCompare(b.filename || ""),
      );
      const opGraveSorted = [...card.holder.opponent().grave.cards].sort(
        (a, b) => (a.filename || "").localeCompare(b.filename || ""),
      );

      // Helper to move a card visually then deterministically append to bottom of the deck.
      const moveToDeckBottom = async (c, holder) => {
        const source = holder.grave;
        const deck = holder.deck;

        // Run the existing translateTo visual step (same as moveTo does).
        // moveTo used 'await translateTo(...)' in gwent.js — translateTo is synchronous-ish but awaiting is harmless.
        await translateTo(c, source, deck);

        // Remove the card from the source container (updates arrays + DOM).
        // This mirrors what moveTo did (source.removeCard(card)).
        source.removeCard(c);

        // Keep card metadata consistent.
        c.holder = holder;

        // Append to the bottom of the deck array deterministically.
        deck.cards.push(c);

        // Ensure visual representation matches the deck array (use existing deck helpers).
        deck.addCardElement();
        deck.resize();
      };
      // Move all my grave cards to bottom (deterministic order).
      for (const c of meGraveSorted) {
        await moveToDeckBottom(c, card.holder);
      }

      // Move all opponent grave cards to bottom (deterministic order).
      console.log("opGraveSorted", opGraveSorted);
      for (const c of opGraveSorted) {
        await moveToDeckBottom(c, card.holder.opponent());
      }

      // Tried shuffle but clients desynced
      //var start = player_me.deck.cards
      ///player_me.deck.cards = shuffleSeeded(player_me.deck.cards, `${Math.random().toString(36).substring(2, 36)}${player_me.ThatPlayerId}_-_-_${JSON.stringify(serializeCards(player_me.deck.cards))}`).array
      //console.log("DECK SHUFFLED?", "me", start !== player_me.deck.cards, "Was", serializeCards(start), "is", serializeCards(player_me.deck.cards))
      // Looks like this dont work:
      // var start2 = player_op.deck.cards
      // player_op.deck.cards = shuffleSeeded(player_op.deck.cards, `${JSON.stringify(serializeCards(player_op.deck.cards))}`).array
      // console.log("DECK SHUFFLED?", "op", start2 !== player_op.deck.cards, "Was", serializeCards(start2), "is", serializeCards(player_op.deck.cards))

      // Small async yield so any pending UI/handlers can process; not a hack, just a safe tick.
      await Promise.resolve();
    },
    weight: (card, ai, max, data) => {
      if (game.roundCount < 2) return 0;
      let medics = card.holder.hand.findCard((c) =>
        c.abilities.includes("medic"),
      );
      if (medics !== undefined) return 0;
      let spies = card.holder.hand.findCard((c) => c.abilities.includes("spy"));
      if (spies !== undefined) return 0;
      if (
        card.holder.hand.findCard((c) => c.abilities.includes("decoy")) !==
          undefined &&
        (data.medic.length ||
          (data.spy.length &&
            card.holder.deck.findCard((c) => c.abilities.includes("medic")) !==
              undefined))
      )
        return 0;
      return 15;
    },
  },
  king_bran: {
    description: "",
  },
  eist_tuirseach: {
    description: "",
    activated: async (card) => {
      let out = card.holder.deck.findCard(
        (c) => c.name_muster === "Skellige Storm",
      );
      if (out) await out.autoplay(card.holder.deck);
    },
    weight: (card, ai) => ai.weightWeatherFromDeck(card, "rain"),
  },
  skellige_berserk_reward: {
    description: "",
    activated: async (card) => {
      let rows = [
        board.getRow(card, "close", card.holder),
        board.getRow(card, "ranged", card.holder),
        board.getRow(card, "siege", card.holder),
      ];

      let bestRow = null;
      let bestCount = 0;

      for (let row of rows) {
        let count = row.findCards((c) =>
          c.abilities?.includes("berserker"),
        ).length;

        if (count > bestCount) {
          bestCount = count;
          bestRow = row;
        }
      }

      if (!bestRow || bestCount === 0) return;
      // placeholder card
      let targetData = Object.values(card_dict).find(
        (c) => c.filename === "svalblod_change",
      );

      if (!targetData) return;
      if (board.getRow(card, "ranged", card.holder) === bestRow) {
        targetData.row = "ranged";
      } else if (board.getRow(card, "siege", card.holder) === bestRow) {
        targetData.row = "siege";
      } else {
        targetData.row = "close";
      }
      // console.log("BEST ROW", bestRow, targetData, targetData.row);
      let spawned = new Card(targetData, card.holder);

      await addCardWithSpawnFlip(bestRow, spawned);
      spawned.animate("reinforce");
    },
  },
  skellige_bond_summoner: {
    description: ``,

    activated: async (card) => {
      console.log("[SKELLIGE_BOND_SUMMONER]", player_me.id, card.holder.id);

      if (player_me.id !== card.holder.id) return;

      ignore_usage_duration_of_card_if_pass = true;

      let hand = card.holder.hand;

      let discardable = hand.findCards(
        (c) => c.basePower > skellige_bond_conf.power,
      );

      if (!discardable.length) {
        //    showTooltip("You lack valid cards to banish");
        return;
      }

      if (Carousel.curr) Carousel.curr.exit();

      // =========================
      // CHOOSE CARD TO BANISH
      // =========================

      let banished = null;

      await ui.queueCarousel(
        hand,
        1,
        (c, i) => {
          banished = c.cards[i];

          console.log(
            "[SKELLIGE_BOND_SUMMONER] Banishing:",
            banished.name || banished.filename,
          );

          // One-way ticket to hell
          c.removeCard(banished);

          if (Carousel.curr) Carousel.curr.update();

          return banished;
        },
        (candidate) => candidate.basePower >= skellige_bond_conf.power,
        false,
        false,
        getUiStrng("queueCarousel_other.skellige_mad_man"),
      );

      if (!banished) return;

      await new Promise((r) => setTimeout(r, 300));

      // =========================
      // FIND BOND TARGETS
      // =========================

      let faction = card.holder.leader.faction;

      let bondCards = Object.values(card_dict).filter((cd) => {
        let abilities =
          typeof cd.ability === "string" ? cd.ability.split(" ") : [];

        return (
          abilities.includes("bond") &&
          (cd.deck === faction || cd.deck === "neutral") &&
          !cd.token &&
          !cd.generated
        );
      });

      if (!bondCards.length) {
        console.log(
          "[SKELLIGE_BOND_SUMMONER] No valid Tight Bond cards found.",
        );
        return;
      }

      // =========================
      // CHOOSE CARD TO CREATE
      // =========================

      let wrapper = { card: null };

      let preview = bondCards.map((data) => new Card(data, card.holder));

      await ui.queueCarousel(
        { cards: preview },
        1,
        (c, i) => {
          wrapper.card = c.cards[i];

          console.log(
            "[SKELLIGE_BOND_SUMMONER] Selected:",
            wrapper.card.name || wrapper.card.filename,
          );

          return wrapper.card;
        },
        () => true,
        true,
        false,
        getUiStrng("queueCarousel_other.skellige_mad_man_ok"),
      );

      if (!wrapper.card) return;

      // =========================
      // CREATE COPY
      // =========================

      let cardData = Object.values(card_dict).find(
        (cd) => cd.filename === filenameBase(wrapper.card.filename),
      );

      if (!cardData) {
        console.log(
          "[SKELLIGE_BOND_SUMMONER] Failed to find card data for:",
          wrapper.card.filename,
        );
        return;
      }

      let created = new Card(cardData, card.holder);

      console.log(
        "[SKELLIGE_BOND_SUMMONER] Creating:",
        created.name || created.filename,
      );

      await addCardWithSpawnFlip(card.holder.hand, created);

      await created.animate("reinforce");

      console.log("[SKELLIGE_BOND_SUMMONER] Ability finished.");
    },

    weight: (card, ai) => {
      let valid = ai.hand.cards.filter(
        (c) => c.basePower > skellige_bond_conf.power,
      );

      if (!valid.length) return 0;

      return 30;
    },
  },
  time_round_reverse: {
    description: ``,
    activated: async (card) => {
      const _game = game;
      console.log(
        "TIME CHANGER",
        _game,
        game.roundHistory.length,
        game.roundHistory.length === 0,
      );

      if (game.roundHistory.length === 0) {
        //  showSideTooltip("Gaunter failed to revert time!");
        console.warn("Gaunter failed to revert time!");
        return false;
      }
      await ui.notification("gaunter2", ui_display_times.faction_ability);
      // Remove previous round from history
      _game.roundHistory.pop();
      game.roundHistoryResults[game.roundHistoryResults.length - 1] = {
        ...game.roundHistoryResults[game.roundHistoryResults.length - 1],
        wasWiped: true,
        wipedreason: "gaunter_revert",
      };
      _game.roundCount--;

      // Refund one gem to each player
      //    player_me.health = Math.min(player_me.health + 1, maxhealth);
      //    player_op.health = Math.min(player_op.health + 1, maxhealth);

      //    player_me.updateHealth?.();
      //   player_op.updateHealth?.();
      if (player_me.health < 2) {
        var docid = document.getElementById(`gem${player_me.health}-` + "me");
        //  .classList.add("gem-on");
        animatePopFromObject(docid, "#C14842", "#953530", true);
        player_me.health += 1;
        //   warn_screen("+1 life me");
      }
      if (player_op.health < 2) {
        var docid2 = document.getElementById(`gem${player_op.health}-` + "op");
        //  .classList.add("gem-on");
        animatePopFromObject(docid2, "#C14842", "#953530", true);
        player_op.health += 1;
        // warn_screen("+1 life op");
      }
      const meGrave = [...player_me.grave.cards];
      const opGrave = [...player_op.grave.cards];

      // Pick resurrection targets BEFORE moving cards.
      const meRes = pickPercentage(
        meGrave,
        gaunter_lider_bringer_from_death.revive,
      );

      const opRes = pickPercentage(
        opGrave,
        gaunter_lider_bringer_from_death.revive,
      );
      console.log("TIME CHANGER: REVIVER", meRes);
      // Return all cards to the bottom.
      const moveToDeckBottom = async (card, holder) => {
        const { grave: source, deck } = holder;

        await translateTo(card, source, deck);

        source.removeCard(card);
        card.holder = holder;

        deck.cards.push(card);
        deck.addCardElement();
      };

      await Promise.all([
        ...meGrave.map((card) => moveToDeckBottom(card, player_me)),
        ...opGrave.map((card) => moveToDeckBottom(card, player_op)),
      ]);

      // Resize once per deck instead of once per card.
      player_me.deck.resize();
      player_op.deck.resize();

      // Shuffle afterwards.
      //player_me.deck.shuffle();
      //player_op.deck.shuffle();
      player_me.deck.cards = shuffleSeeded(
        player_me.deck.cards,
        utf8ToBase64(random_string_gen()),
        `Shuffle deck`,
      ).array;

      // Give the copied cards.
      for (const cz of meRes) {
        var cardData_c = Object.values(card_dict).find(
          (c) => c.filename === filenameBase(cz.filename),
        );
        var cc = new Card(cardData_c, player_me);
        await addCardWithSpawnFlip(player_me.hand, cc);
        cc.animate("reinforce");
      }

      // Reserve the opponent's hand slot until the payload arrives.
      for (const c of opRes) {
        player_op.hand.cards.push({});
        // Later:
        // payload.cards.push(c);
      }

      if (card.holder.id === player_me.id) {
        resync_now_apply = true;
      }
      await init_sync_hands();
      if (!resync_now_apply) {
        //  showSideTooltip("sync");
        await sleep(3000);
        await resycn_recive(resync_contnet);
      }
      console.log("Rever time done");
      return true;
    },
  },
  thedevil: {
    name: ``,
    description: ``,

    placed: async (card, row) => {
      if (card.holder.ThatPlayerId !== player_me.ThatPlayerId) {
        row.removeCard(card);
        return false;
      }
      ignore_usage_duration_of_card_if_pass = true;
      let wrapper = { card: null };

      let deck = card.holder.deck.cards;

      // No cards left: just place the Devil
      if (!deck || deck.length === 0) {
        row.removeCard(card);
        return;
      }

      // Pick up to 3 random cards from a cloned deck
      let preview = [...deck].filter(
        (card) =>
          card.faction !== "weather" &&
          card.deck !== "weather" &&
          card.filename !== "thedevil" &&
          !card.isSide &&
          !card.isDecoy &&
          !card.isScorch,
      );

      if (!preview || preview.length === 0) {
        row.removeCard(card);
        return;
      }
      preview = [...preview].sort(() => Math.random() - 0.5).slice(0, 3);

      // If there is only one card, take it automatically
      if (preview.length === 1) {
        wrapper.card = preview[0];
      } else {
        // Show 2 or 3 card selection
        await ui.queueCarousel(
          { cards: preview },
          1,
          (c, i) => (wrapper.card = c.cards[i]),
          () => true,
          true,
          false,
          getUiStrng("queueCarousel_other.devildeal"),
        );
      }

      let picked = wrapper.card;

      // Nothing selected / carousel cancelled
      if (!picked) {
        row.removeCard(card);
        return;
      }

      pickedfakecard = { a: true, b: picked.filename };

      // Find the actual card in the deck
      let realCard = deck.find((c) => c.filename === picked.filename);

      // Card disappeared from deck somehow
      if (!realCard) {
        row.removeCard(card);
        return;
      }

      // Draw it
      await board.toHand(realCard, card.holder.deck); // animated deck -> hand

      realCard.animate("reinforce");

      // Place Devil
      row.removeCard(card);
    },
  },
  fogofwar: {
    name: "Fog of War",
    description:
      "Heavy fog covers the battlefield. Scores and the opponent's side are hidden, then the card is discarded.",
  },
  motherscare: {
    name: "",
    description: "",
    placed: async (card, row) => {
      console.warn("MOTHER", row);
      if (row === undefined) {
        return false; // Missfire from leader, leader cards are placed?
      } else {
        const player = card.holder;

        const potion = viper_potions_defs["AURORA_mothers_care"];

        if (!potion) {
          console.error("Potion definition not found:", "AURORA_mothers_care");
          return;
        }

        const potionData = deepClone(potion.json);

        await potions.addPotion(player.ThatPlayerId, potion.id, potionData);
      }
    },
    activated: async (card) => {
      const player = card.holder;

      const potion = viper_potions_defs["AURORA_mothers_care"];

      if (!potion) {
        console.error("Potion definition not found:", "AURORA_mothers_care");
        return;
      }

      const potionData = deepClone(potion.json);

      await potions.addPotion(player.ThatPlayerId, potion.id, potionData);
    },
  },
};
loadingscreenupdate(`Adding resolveScorch to ability_dict`);
const ability_dict_resolveScorch = async (rows, require10 = true) => {
  let targets = [];

  if (!require10) {
    // Classic scorch: strongest non-witcherschool units on entire board
    const maxUnits = rows
      .map((r) => [
        r,
        r
          .maxUnits()
          .filter((unit) => !unit.abilities?.includes("witcherschool")),
      ])
      .filter(([, units]) => units.length > 0);

    if (maxUnits.length === 0) return;

    const maxPower = Math.max(...maxUnits.map(([, units]) => units[0].power));

    targets = maxUnits
      .filter(([, units]) => units[0].power === maxPower)
      .flatMap(([row, units]) => units.map((unit) => [row, unit]));
  } else {
    // Row scorch: strongest non-witcherschool units in rows with total >= 10
    targets = rows
      .map((row) => [
        row,
        row
          .maxUnits()
          .filter((unit) => !unit.abilities?.includes("witcherschool")),
      ])
      .filter(([row, units]) => units.length > 0 && row.total >= 10)
      .flatMap(([row, units]) => units.map((unit) => [row, unit]));
  }

  // Keep your existing deterministic sorting here.
  targets.sort((a, b) => {
    const [rowA, cardA] = a;
    const [rowB, cardB] = b;

    const player = (cardA.holder?.ThatPlayerId || "").localeCompare(
      cardB.holder?.ThatPlayerId || "",
    );
    if (player) return player;

    if (cardA.name !== cardB.name) return cardA.name < cardB.name ? -1 : 1;
    if (rowA.type !== rowB.type) return rowA.type < rowB.type ? -1 : 1;
    if (cardA.power !== cardB.power) return cardA.power - cardB.power;
    if (cardA.basePower !== cardB.basePower)
      return cardA.basePower - cardB.basePower;
    if (cardA.hero !== cardB.hero)
      return Number(cardA.hero) - Number(cardB.hero);

    const abilA = cardA.abilities.join(",");
    const abilB = cardB.abilities.join(",");
    if (abilA !== abilB) return abilA < abilB ? -1 : 1;

    return 0;
  });

  const saved = [];
  const scorched = [];

  for (const [row, unit] of targets) {
    const leader = unit.holder?.leader;
    const tag = leader?.holder?.tag;

    const hasShield =
      leader?.abilities?.includes("scorch_stopper") ||
      leader?.abilities?.includes("scorchstopper") ||
      leader?.abilities?.includes("scorchstopper_single");

    const hasCharge =
      tag != null && ability_data[tag]?.current >= scorch_stopper.save_charge;

    if (hasShield && hasCharge) {
      ability_remove(tag, scorch_stopper.save_charge);
      saved.push([row, unit]);
    } else {
      scorched.push([row, unit]);
    }
  }

  // Witcher School units are saved separately; they never enter targets.
  console.log(
    "Witcher School units are saved separately; they never enter targets.",
    rows,
  );
  for (const row of rows) {
    for (const unit of row.cards) {
      if (unit.abilities?.includes("witcherschool")) {
        saved.push([row, unit]);
      }
    }
  }

  await Promise.all([
    ...saved.map(async ([, unit]) => {
      await unit.animate2("scorch_fail");
    }),
    ...scorched.map(async ([, unit]) => {
      await unit.animate("scorch", true, false);
    }),
  ]);

  await Promise.all(scorched.map(([row, unit]) => board.toGrave(unit, row)));
};
function getWitcherUnityBonus(card) {
  try {
    if (!card.abilities?.includes("witcherschool")) return 0;

    const witcherCount = board
      .getPlayerRows(card.holder, true)
      .filter((c) => c.abilities.includes("bondwitcher") === true).length;

    const bonusPerWitcher = perwitcherschool;

    var extra = 0;
    if (witcherCount > 0) {
      extra = 0.7;
    }
    return Math.floor(witcherCount * bonusPerWitcher + extra);
  } catch (e) {
    console.error("getWitcherUnityBonus(card) ERROR", e, card);
    return 0;
  }
}

async function playFakeCard(filename) {
  console.log("========== playFakeCard ==========");

  // Find card
  var cardData = card_dict.find((c) => c.filename === filename);
  if (!cardData) {
    console.error("[FAKE] Card not found:", filename);
    return;
  }
  var cardData_place = card_dict.find((c) => c.filename === "thedevil");
  var place_me = deepClone(cardData_place);
  place_me.strength = 0;
  place_me.ability = ""; //hero";
  place_me.row = "close";
  //place_me.deck = "neutral"
  place_me.isDecoy = false;
  place_me.isDecoyMath = false;
  place_me.isSide = false;
  place_me.hero = false;

  // Create fake card
  const fakeCard = new Card(cardData, player_op);
  const fakeCard2 = new Card(place_me, player_op);

  console.log("[FAKE] Card created:", fakeCard, fakeCard2);

  //
  player_op.hand.addCard(fakeCard2);

  console.log("[FAKE] Added to temporary hand.");

  // Preview
  try {
    console.log("[FAKE] Preview...");
    ui.showPreviewVisuals(fakeCard);

    await wait(ui_display_times.show_me_that_card_you_have || 1000);

    ui.hidePreview(fakeCard);
  } catch (e) {
    console.warn("[FAKE] Preview failed:", e);
  }

  // Target row
  const row = board.row[2];

  if (!row) {
    console.error("[FAKE] Target row not found.");
    return;
  }

  //handElem.appendChild(fakeCard2.elem);

  // Force browser layout
  //fakeCard2.elem.getBoundingClientRect();
  //await wait(0);

  console.log("[FAKE] Moving to board...");
  await board.moveTo(fakeCard2, row, player_op.hand);

  console.log("[FAKE] Card on board.");
  try {
    await CardFlipFx.whenFlipDone(fakeCard2.elem);
  } catch (e) {
    console.warn("[FAKE] flip wait failed:", e);
  }

  await wait(780);

  console.log("[FAKE] Playing Devil animation...");

  try {
    await fakeCard2.devilAnimate();
  } catch (e) {
    console.warn("[FAKE] devil animate failed:", e);
  }

  console.log("[FAKE] Removing fake card...");

  try {
    row.removeCard(fakeCard2);
  } catch (e) {
    console.error("[FAKE] row.removeCard failed:", e);

    try {
      board.removeCard(fakeCard2);
    } catch (e2) {
      console.error("[FAKE] board.removeCard failed:", e2);
    }
  }
  try {
    let realCard = player_op.deck.cards.find((c) => c.filename === filename);

    //if (!realCard) return;

    // Draw it
    player_op.deck.removeCard(realCard);
    player_op.hand.addCard(realCard);
  } catch (e) {
    console.error("[FAKE] hando deck", e);
  }
  console.log("[FAKE] Done.");
  console.log("========== END playFakeCard ==========");
  //fakeHand.elem.remove();
}

const ability_dict_base = deepClone(ability_dict);
loadingscreenupdate(`Translating ability_dict`);
ability_dict = translateabilitydict();
loadingscreenupdate(
  `ability_dict lenght is ${Object.keys(ability_dict).length}!`,
);

const FogAudio = {
  chain: null,
  music: new WeakMap(),

  ctx() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error("no AudioContext");
    if (!_sfxCtx) _sfxCtx = new AC();
    if (_sfxCtx.state === "suspended") _sfxCtx.resume();
    return _sfxCtx;
  },

  wants() {
    return !!fog_of_war_conf.audio_enabled && FogOfWar.active;
  },

  curve(amount) {
    const k = 1 + Math.max(0, Math.min(1, amount)) * 4;
    const n = 1024;
    const c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(k * x) / k;
    }
    return c;
  },

  build() {
    if (this.chain) return this.chain;
    const cf = fog_of_war_conf;
    const c = this.ctx();
    const input = c.createGain();
    const dry = c.createGain();
    const wet = c.createGain();
    const out = c.createGain();
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = cf.audio_open_hz;
    lp.Q.value = cf.audio_q;
    const shaper = c.createWaveShaper();
    shaper.curve = this.curve(cf.audio_distortion);
    shaper.oversample = "2x";
    wet.gain.value = 0;
    input.connect(dry).connect(out);
    input.connect(lp).connect(shaper).connect(wet).connect(out);
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    out.connect(limiter).connect(c.destination);
    const osc = c.createOscillator();
    const wobble = c.createGain();
    osc.frequency.value = cf.audio_wobble_hz;
    wobble.gain.value = 0;
    osc.connect(wobble).connect(lp.frequency);
    osc.start();
    this.chain = { input, dry, wet, out, lp, wobble, limiter };
    return this.chain;
  },

  sfxTarget() {
    return this.wants() ? this.build().input : this.ctx().destination;
  },

  attachMusic() {
    try {
      const el = ui.audio;
      if (!(el instanceof HTMLMediaElement) || this.music.has(el)) return;
      const chain = this.build();
      const src = this.ctx().createMediaElementSource(el);
      src.connect(chain.input);
      this.music.set(el, src);
    } catch (e) {
      console.log("[fog audio] could not attach music", e);
    }
  },

  set(active, ms) {
    try {
      const cf = fog_of_war_conf;
      const k = this.build();
      const t = this.ctx().currentTime;
      const to = (param, v) => {
        param.cancelScheduledValues(t);
        if (!ms) param.setValueAtTime(v, t);
        else param.setTargetAtTime(v, t, Math.max(0.01, ms / 3000));
      };
      to(k.dry.gain, active ? 0 : 1);
      to(k.wet.gain, active ? 1 : 0);
      to(k.out.gain, active ? cf.audio_volume : 1);
      to(k.lp.frequency, active ? cf.audio_muffle_hz : cf.audio_open_hz);
      to(k.wobble.gain, active ? cf.audio_wobble_depth_hz : 0);
      to(k.limiter.threshold, active ? -14 : 0);
      to(k.limiter.knee, active ? 6 : 0);
      to(k.limiter.ratio, active ? 12 : 1);
    } catch (e) {
      console.log("[fog audio] set failed", e);
    }
  },

  engage() {
    if (!fog_of_war_conf.audio_enabled) return;
    this.attachMusic();
    this.set(true, fog_of_war_conf.audio_fade_in_ms);
  },

  release(instant) {
    if (!this.chain) return;
    this.set(false, instant ? 0 : fog_of_war_conf.audio_fade_out_ms);
  },
};

const FogOfWar = {
  active: false,
  card: null,
  moves: 0,
  veils: [],
  observer: null,
  unknown: new Set(),

  hides(card) {
    return (
      this.active &&
      !!card &&
      !card.abilities?.includes("fogofwar") &&
      (card.holder === player_op || this.unknown.has(card))
    );
  },

  mark(card) {
    if (
      this.active &&
      card &&
      card.holder === player_op &&
      !card.abilities?.includes("fogofwar")
    )
      this.unknown.add(card);
    card?.elem?.classList.toggle("fow-unknown", this.hides(card));
  },

  cast(card) {
    this.card = card;
    this.moves = 0;
    if (this.active) return;
    this.active = true;
    board.updateLeader();
    this.injectStyle();
    document.body.classList.add("gw-fow");
    FogAudio.engage();
    [...board.row.flatMap((r) => r.cards), ...weather.cards].forEach((c) =>
      this.mark(c),
    );
    this.createVeils();
    this.tint = document.createElement("div");
    this.tint.className = "fow-tint";
    document.body.appendChild(this.tint);
    this.tint.animate(
      [{ opacity: 0 }, { opacity: 1 }],
      fog_of_war_conf.tint_fade_ms,
    );
    this.boardEffect(true);
    ui.notification("fogofwar", fog_of_war_conf.banner_ms);
    this.cardEffect(card, true);
  },

  async onTurnEnd() {
    if (!this.active) return;
    this.moves++;
    if (this.moves < 1 + 2 * Math.max(1, fog_of_war_conf.turns)) return;
    await this.end();
  },

  async end() {
    if (!this.active) return;
    this.lift();
    await sleep(fog_of_war_conf.lift_ms);
    for (const card of weather.cards.filter((c) =>
      c.abilities.includes("fogofwar"),
    )) {
      const vanish = await this.cardEffect(card, false);
      await board.toGrave(card, weather);
      vanish?.cancel();
    }
  },

  boardEffect(appear) {
    const c = fog_of_war_conf;
    const layer = document.createElement("div");
    layer.className = "fow-board";
    Object.assign(layer.style, {
      position: "fixed",
      inset: "0",
      overflow: "hidden",
      pointerEvents: "none",
      zIndex: "90",
    });
    const clouds = [
      [10, 75, 70, 1],
      [50, 85, 80, 0.85],
      [90, 70, 70, 1],
      [25, 45, 65, 0.9],
      [75, 40, 65, 0.8],
      [50, 15, 75, 0.9],
    ];
    const dur = appear ? c.rise_ms : c.lift_ms;
    const anims = clouds.map(([x, y, size, shade], i) => {
      const el = document.createElement("div");
      const a = (c.fog_opacity * shade).toFixed(3);
      Object.assign(el.style, {
        position: "absolute",
        left: x + "%",
        top: y + "%",
        width: size + "vmax",
        height: size + "vmax",
        marginLeft: -size / 2 + "vmax",
        marginTop: -size / 2 + "vmax",
        borderRadius: "50%",
        background: `radial-gradient(closest-side, rgba(${c.fog_color},${a}) 0%, rgba(${c.fog_color},${(a * 0.6).toFixed(3)}) 45%, rgba(${c.fog_color},0) 100%)`,
        willChange: "transform, opacity",
      });
      layer.appendChild(el);
      const frames = appear
        ? [
            { transform: "translateY(55vh) scale(.9)", opacity: 0 },
            { transform: "translateY(0) scale(1.05)", opacity: 1, offset: 0.5 },
            { transform: "translateY(-30vh) scale(1.2)", opacity: 0 },
          ]
        : [
            { transform: "translateY(0) scale(1)", opacity: 0 },
            {
              transform: "translateY(-8vh) scale(1.05)",
              opacity: 1,
              offset: 0.3,
            },
            { transform: "translateY(-60vh) scale(1.25)", opacity: 0 },
          ];
      const stagger = (i / (clouds.length - 1)) * c.blob_stagger_ms;
      return el.animate(frames, {
        duration: Math.max(200, dur - c.blob_stagger_ms),
        delay: stagger,
        easing: "ease-in-out",
        fill: "both",
      }).finished;
    });
    document.body.appendChild(layer);
    Promise.all(anims).then(
      () => layer.remove(),
      () => layer.remove(),
    );
  },

  reset() {
    FogAudio.release(true);
    this.observer?.disconnect();
    this.active = false;
    this.unknown.clear();
    this.card = null;
    this.moves = 0;
    this.veils = [];
    this.tint = null;
    document
      .querySelectorAll(".fow-veil, .fow-tint, .fow-board")
      .forEach((e) => e.remove());
    document.body.classList.remove("gw-fow");
    document
      .querySelectorAll(".fow-unknown")
      .forEach((e) => e.classList.remove("fow-unknown"));
  },

  lift() {
    if (!this.active) return;
    this.active = false;
    this.unknown.clear();
    FogAudio.release();
    this.boardEffect(false);
    const tint = this.tint;
    tint
      ?.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: fog_of_war_conf.lift_ms,
        fill: "forwards",
      })
      .finished.then(() => tint.remove());
    this.card = null;
    this.moves = 0;
    this.observer?.disconnect();
    this.veils.forEach(({ el }) =>
      el
        .animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: fog_of_war_conf.veil_fade_out_ms,
          easing: "ease-in-out",
          fill: "forwards",
        })
        .finished.then(() => el.remove()),
    );
    this.veils = [];
    document.body.classList.remove("gw-fow");
    document
      .querySelectorAll(".fow-unknown")
      .forEach((e) => e.classList.remove("fow-unknown"));
    board.updateLeader();
  },

  createVeils() {
    this.veils = [0, 1, 2].map((i) => {
      const el = document.createElement("div");
      el.className = "fow-veil";
      el.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: fog_of_war_conf.veil_fade_in_ms,
        delay: fog_of_war_conf.veil_delay_ms,
        easing: "ease-in-out",
        fill: "backwards",
      });
      const row = board.row[i];
      if (getComputedStyle(row.elem_parent).position === "static")
        row.elem_parent.style.position = "relative";
      el.addEventListener("click", (e) => e.stopPropagation());
      row.elem_parent.appendChild(el);
      return { el, row };
    });
    this.observer = new MutationObserver(() => this.refresh());
    const watch = (e) =>
      e &&
      this.observer.observe(e, {
        attributes: true,
        attributeFilter: ["class"],
      });
    this.veils.forEach(({ row }) => {
      watch(row.elem);
      watch(row.elem_special);
    });
    watch(document.getElementById("carousel"));
    this.refresh();
  },

  refresh() {
    const carousel = document.getElementById("carousel");
    const carouselOpen = carousel && !carousel.classList.contains("hide");
    for (const { el, row } of FogOfWar.veils) {
      el.style.display = carouselOpen ? "none" : "block";
      el.classList.toggle(
        "fow-open",
        row.elem.classList.contains("row-selectable") ||
          row.elem_special.classList.contains("row-selectable"),
      );
    }
  },

  unknownImage() {
    const c = fog_of_war_conf;
    return `url("data:image/svg+xml,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 140" preserveAspectRatio="none"><rect width="100" height="140" fill="' +
        c.card_back_bg +
        '"/><rect x="4" y="4" width="92" height="132" fill="none" stroke="' +
        c.card_back_border +
        '" stroke-width="2"/><text x="50" y="92" font-size="70" font-family="serif" text-anchor="middle" fill="' +
        c.card_back_mark +
        '">?</text></svg>',
    )}")`;
  },

  fogTexture(rgb, gain, seed, freq) {
    const [r, g, b] = rgb.split(",").map((n) => (Number(n) / 255).toFixed(3));
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300" viewBox="0 0 600 300" preserveAspectRatio="none">` +
      `<filter id="n" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
      `<feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="4" seed="${seed}" stitchTiles="stitch"/>` +
      `<feColorMatrix values="0 0 0 0 ${r} 0 0 0 0 ${g} 0 0 0 0 ${b} 0 0 0 ${gain} ${(-gain * 0.55).toFixed(2)}"/>` +
      `</filter><rect width="100%" height="100%" filter="url(#n)"/></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  },

  injectStyle() {
    if (document.getElementById("fow-style")) return;
    const c = fog_of_war_conf;
    const s = document.createElement("style");
    s.id = "fow-style";
    s.textContent = `
      .gw-fow .card.fow-unknown,
      .gw-fow #field-op .card,
      .gw-fow #grave-op .card,
      .gw-fow #leader-op .card { background-image: ${this.unknownImage()} !important; background-size: 100% 100% !important; }
      .gw-fow .card.fow-unknown > *,
      .gw-fow #field-op .card > *,
      .gw-fow #grave-op .card > *,
      .gw-fow #leader-op .card > * { visibility: hidden !important; }

      .gw-fow [class*="row-score-"] { color: transparent !important; text-shadow: none !important; }
      .gw-fow #score-total-me > :first-child,
      .gw-fow #score-total-op > :first-child { position: relative; color: transparent !important; text-shadow: none !important; }
      .gw-fow #score-total-me > :first-child::after,
      .gw-fow #score-total-op > :first-child::after { content: "?"; position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #111; }
      .gw-fow .score-leader::before, .gw-fow .score-leader::after { visibility: hidden; }

      .fow-tint { position: fixed; inset: 0; z-index: 41; pointer-events: none;
        background:
          radial-gradient(circle at 0 0, rgba(${c.tint_color},${c.tint_opacity}), transparent 38%),
          radial-gradient(circle at 100% 0, rgba(${c.tint_color},${c.tint_opacity}), transparent 38%),
          radial-gradient(circle at 0 100%, rgba(${c.tint_color},${c.tint_opacity}), transparent 38%),
          radial-gradient(circle at 100% 100%, rgba(${c.tint_color},${c.tint_opacity}), transparent 38%),
          radial-gradient(ellipse at center, transparent 50%, rgba(${c.tint_vignette},.4) 100%); }

      .fow-veil { position: absolute; inset: 0; z-index: 40; pointer-events: auto; overflow: hidden;
        background: linear-gradient(180deg, rgba(${c.veil_color_center},${c.veil_opacity}), rgba(${c.veil_color_edge},${c.veil_opacity}));
        box-shadow: ${c.row_shadow};
        -webkit-mask-image: linear-gradient(to right, transparent, #000 ${c.veil_feather_x}, #000 calc(100% - ${c.veil_feather_x}), transparent), linear-gradient(to bottom, transparent, #000 ${c.veil_feather_y}, #000 calc(100% - ${c.veil_feather_y}), transparent);
        -webkit-mask-composite: source-in;
        mask-image: linear-gradient(to right, transparent, #000 ${c.veil_feather_x}, #000 calc(100% - ${c.veil_feather_x}), transparent), linear-gradient(to bottom, transparent, #000 ${c.veil_feather_y}, #000 calc(100% - ${c.veil_feather_y}), transparent);
        mask-composite: intersect; }
      .fow-veil::before, .fow-veil::after { content: ""; position: absolute; inset: 0; background-repeat: repeat-x; pointer-events: none; }
      .fow-veil::before { background-image: ${this.fogTexture(c.veil_light ?? "205,212,220", c.veil_light_opacity ?? 1.2, 7, "0.006 0.035")}; background-size: 38vw 100%; animation: fow-drift-a ${c.veil_drift_light_s ?? 40}s linear infinite; }
      .fow-veil::after { background-image: ${this.fogTexture(c.veil_dark ?? "70,78,90", c.veil_dark_opacity ?? 1.1, 21, "0.009 0.05")}; background-size: 55vw 100%; animation: fow-drift-b ${c.veil_drift_dark_s ?? 60}s linear infinite; }
      .fow-veil.fow-open { pointer-events: none; background: rgba(${c.veil_color_center},${c.veil_open_opacity}); box-shadow: ${c.row_shadow_open}; -webkit-mask-image: none; mask-image: none; }
      .fow-veil.fow-open::before, .fow-veil.fow-open::after { opacity: .4; }
      @keyframes fow-drift-a { from { background-position-x: 0; } to { background-position-x: 38vw; } }
      @keyframes fow-drift-b { from { background-position-x: 0; } to { background-position-x: -55vw; } }

    `;
    document.head.appendChild(s);
  },

  async cardEffect(card, appear) {
    const el = card?.elem;
    if (!el?.isConnected) return null;
    const hidden = {
      opacity: 0,
      filter: "blur(12px) brightness(2)",
      scale: "1.6",
    };
    const shown = { opacity: 1, filter: "blur(0px) brightness(1)", scale: "1" };
    const r = el.getBoundingClientRect();
    const puff = document.createElement("div");
    Object.assign(puff.style, {
      position: "fixed",
      left: r.left + "px",
      top: r.top + "px",
      width: r.width + "px",
      height: r.height + "px",
      borderRadius: "50%",
      pointerEvents: "none",
      zIndex: "99",
      background: `radial-gradient(circle, rgba(${fog_of_war_conf.puff_color},.9), rgba(${fog_of_war_conf.puff_color},.45) 45%, transparent 70%)`,
    });
    document.body.appendChild(puff);
    puff
      .animate(
        [
          { transform: "scale(.4)", opacity: 0 },
          { opacity: 1, offset: 0.35 },
          { transform: "scale(3)", opacity: 0 },
        ],
        { duration: 1200, easing: "ease-out" },
      )
      .finished.then(() => puff.remove());
    const anim = el.animate(appear ? [hidden, shown] : [shown, hidden], {
      duration: 900,
      easing: "ease-in-out",
      fill: appear ? "none" : "forwards",
    });
    await anim.finished;
    return anim;
  },
};

var musterLog = [];
var musterQueue = null;

function takeMusterCards(card, pred) {
  const holder = card.holder;
  const at =
    holder === player_op && musterQueue
      ? musterQueue.findIndex((e) => e.by === card.filename)
      : -1;

  if (at === -1) {
    const units = holder.hand
      .getCards(pred)
      .map((x) => [holder.hand, x])
      .concat(holder.deck.getCards(pred).map((x) => [holder.deck, x]));
    if (holder === player_me) {
      const picks = units.map(([src, c]) => ({
        from: src === holder.hand ? "hand" : "deck",
        filename: c.filename,
      }));
      musterLog.push({ by: card.filename, picks });
      console.log("[MUSTER] picked", card.filename, picks);
    }
    return units;
  }

  const [entry] = musterQueue.splice(at, 1);
  console.log("[MUSTER] opponent picked", card.filename, entry.picks);
  return entry.picks
    .map(({ from, filename }) => {
      const first = from === "hand" ? holder.hand : holder.deck;
      const second = first === holder.hand ? holder.deck : holder.hand;
      for (const src of [first, second]) {
        const found = src.getCard((c) => c.filename === filename);
        if (found) return [src, found];
      }
      console.warn("[MUSTER] missing in mirror, creating", filename);
      const made = cardFromFilename(filename, holder);
      return made ? [first, made] : null;
    })
    .filter(Boolean);
}
