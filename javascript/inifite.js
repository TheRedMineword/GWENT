"use strict";

(() => {
  const on = () => INFINITE.enabled === true;
  const num = (v) => Math.max(0, Math.floor(Number(v) || 0));

  let draws = new Map();
  let nonce = new Map();
  let mustered = new Map();
  let queue = new Map();
  let turns = 0;
  let used = new Map();
  let vote = "idle";
  let request = null;
  let requests = 0;
  let ended = false;
  let lockedUntil = 0;
  const controls = document.getElementById("infinite-controls");
  const button = document.getElementById("infinite-end");
  const hud = document.getElementById("infinite-hud");
  let cooldown = new Map();

  function resetState() {
    draws = new Map();
    nonce = new Map();
    mustered = new Map();
    queue = new Map();
    turns = 0;
    used = new Map();
    vote = "idle";
    request = null;
    ended = false;
    lockedUntil = 0;
    cooldown = new Map();
    for (const el of document.querySelectorAll(".infinite-cd")) el.remove();
    document.body.classList.remove("infinite-mode");
  }

  const style = document.createElement("style");
  style.textContent = `
    body.infinite-mode .deck-counter::after { content: " \\221E"; color: #f0d28c; }
    .infinite-cd { position: absolute; z-index: 20; pointer-events: none; overflow: hidden; border-radius: .6vw; }
    .infinite-cd .veil { position: absolute; left: 0; right: 0; top: 0; background: #05030fc4; transition: height .8s ease; }
    .infinite-cd .charge {
      position: absolute; left: 0; right: 0; bottom: 0; transition: height .8s ease;
      border-top: 2px solid #cfefff; box-shadow: 0 -.4vw 1vw #6a5cff;
      background: repeating-linear-gradient(0deg, #4dc3ff00 0 .5vw, #4dc3ff55 .8vw, #9a4dff00 1.1vw 1.6vw), linear-gradient(#6a5cff22, #3d6bff77);
      animation: infinite-charge 1.2s linear infinite;
    }
    .infinite-cd.ready { animation: infinite-ready 1.1s ease-out 2; }
    .infinite-cd.ready .veil, .infinite-cd.ready .charge { display: none; }
    @keyframes infinite-charge { to { background-position: 0 -1.6vw, 0 0; } }
    @keyframes infinite-ready { 0% { box-shadow: 0 0 0 #9fd8ff inset; background: #cfefff99; } 100% { box-shadow: 0 0 2.5vw #6a5cff inset; background: #cfefff00; } }
    body.infinite-fx #surrender-button { display: none !important; }
  `;
  document.head.appendChild(style);

  function charge(player, level) {
    const box = player.elem_leader;
    let el = box.querySelector(".infinite-cd");
    if (level === null) return el?.remove();
    if (getComputedStyle(box).position === "static")
      box.style.position = "relative";
    if (!el) {
      el = document.createElement("div");
      el.className = "infinite-cd";
      el.innerHTML = '<div class="veil"></div><div class="charge"></div>';
      const outer = box.getBoundingClientRect();
      const card = (
        box.querySelector(".card") || box.children[0]
      ).getBoundingClientRect();
      const pct = (v, of) => `${of ? (100 * v) / of : 0}%`;
      el.style.left = pct(card.left - outer.left, outer.width);
      el.style.top = pct(card.top - outer.top, outer.height);
      el.style.width = pct(card.width, outer.width);
      el.style.height = pct(card.height, outer.height);
      box.appendChild(el);
      el.offsetHeight;
    }
    el.classList.toggle("ready", level >= 1);
    const filled = Math.max(0.06, Math.min(1, level)) * 100;
    el.querySelector(".charge").style.height = `${filled}%`;
    el.querySelector(".veil").style.height = `${100 - filled}%`;
  }

  const baseActivate = Player.prototype.activateLeader;
  Player.prototype.activateLeader = async function () {
    await baseActivate.call(this);
    const wait = num(INFINITE.leader_cooldown_turns);
    if (!on() || !wait || this.leaderAvailable) return;
    cooldown.set(this, wait);
    charge(this, 0);
  };

  async function recharge(player) {
    if (player === player_me) {
      await player.enableLeader();
    } else {
      const box = player.elem_leader.cloneNode(true);
      player.elem_leader.replaceWith(box);
      player.elem_leader = box;
      player.leaderAvailable = true;
      box.children[0].classList.remove("fade");
      box.addEventListener("click", () => ui.viewCard(player.leader));
    }
    player.elem_leader.children[1].classList.add("hide");
    charge(player, 1);
  }

  function tickLeader(player) {
    const left = cooldown.get(player);
    if (left === undefined) {
      charge(player, null);
      return;
    }
    if (left > 1) {
      cooldown.set(player, left - 1);
      charge(player, 1 - (left - 1) / num(INFINITE.leader_cooldown_turns));
      return;
    }
    cooldown.delete(player);
    recharge(player).catch((e) => console.error("[INFINITE] recharge", e));
  }

  const baseConnect = connect_to_custom_server;
  connect_to_custom_server = function (url) {
    Object.assign(INFINITE, deepClone(ThisDef.env_vars.INFINITE));
    return baseConnect(url);
  };

  const baseDraw = Deck.prototype.draw;
  Deck.prototype.draw = async function (hand) {
    const player = hand === player_op.hand ? player_op : player_me;
    if (!on() || this !== player.deck || !this.cards.length)
      return baseDraw.call(this, hand);

    const pool = this.cards
      .filter((c) => !c._infiniteCopy)
      .map((c) => c.filename)
      .sort();
    let index;
    if (nonce.has(player)) {
      const n = (draws.get(player) || 0) + 1;
      draws.set(player, n);
      const seed = for_seed_hashString(
        `${ThisSessionId}|${player.ThatPlayerId}|${nonce.get(player)}|${n}`,
      );
      index = Math.floor(mulberry32(seed)() * pool.length);
    } else {
      index = randomInt(pool.length);
    }
    const card = cardFromFilename(pool[index], player);
    if (!card) return baseDraw.call(this, hand);
    card._infiniteCopy = true;
    this.cards.unshift(card);
    this.addCardElement();
    this.resize();
    try {
      return await baseDraw.call(this, hand);
    } finally {
      delete card._infiniteCopy;
    }
  };

  const baseReset = Deck.prototype.reset;
  Deck.prototype.reset = function () {
    this._resetting = true;
    try {
      return baseReset.call(this);
    } finally {
      this._resetting = false;
    }
  };

  const baseRemove = Deck.prototype.removeCard;
  Deck.prototype.removeCard = function (card, index) {
    const player =
      on() &&
      !this._resetting &&
      [player_me, player_op].find((p) => p && p.deck === this);
    if (!player) return baseRemove.call(this, card, index);
    const at = isNumber(card) ? card : this.cards.indexOf(card);
    const taken = baseRemove.call(this, card, index);
    if (taken._infiniteCopy) return taken;
    const copy = cardFromFilename(taken.filename, player);
    if (copy) {
      this.cards.splice(at < 0 ? this.cards.length : at, 0, copy);
      this.addCardElement();
      this.resize();
    }
    return taken;
  };

  const baseSwap = Deck.prototype.swap;
  Deck.prototype.swap = function (container, card) {
    if (!on()) return baseSwap.call(this, container, card);
    const pick = this.cards[randomInt(this.cards.length)];
    container.addCard(cardFromFilename(pick.filename, card.holder));
  };

  function drawCards(player, countFn) {
    const next = (queue.get(player) || Promise.resolve())
      .then(async () => {
        for (let i = countFn(); i > 0; i--) await player.deck.draw(player.hand);
      })
      .catch((e) => console.error("[INFINITE] draw", e));
    queue.set(player, next);
    return next;
  }

  const players = () => [player_me, player_op];
  const topUp = () =>
    Promise.all(
      players().map((p) =>
        drawCards(p, () => num(INFINITE.min_hand) - p.hand.cards.length),
      ),
    );
  const bonus = () =>
    Promise.all(
      players().map((p) =>
        drawCards(p, () =>
          INFINITE.bonus_mode === "fill"
            ? num(INFINITE.bonus_amount) - p.hand.cards.length
            : num(INFINITE.bonus_amount),
        ),
      ),
    );

  const baseMuster = takeMusterCards;
  takeMusterCards = function (card, pred) {
    if (!on()) return baseMuster(card, pred);
    const holder = card.holder;
    const done = mustered.get(holder) || new Set();
    mustered.set(holder, done);
    const inHand = holder.hand.getCards(pred);
    const inDeck = holder.deck.cards.filter((c) => pred(c) && !c._infiniteCopy);
    const names = [...new Set([...inHand, ...inDeck].map((c) => c.filename))];
    const units = [];
    for (const name of names.sort()) {
      if (done.has(name)) continue;
      done.add(name);
      const same = (c) => c.filename === name;
      const hand = inHand.filter(same);
      const limit = inDeck.filter(same).length || hand.length;
      const onBoard = board.row.reduce(
        (n, r) =>
          n + r.cards.filter((c) => same(c) && c.holder === holder).length,
        0,
      );
      const need = Math.max(0, limit - onBoard);
      const taken = hand.slice(0, need);
      units.push(...taken.map((c) => [holder.hand, c]));
      for (let i = taken.length; i < need; i++) {
        const copy = cardFromFilename(name, holder);
        if (copy) units.push([undefined, copy]);
      }
    }
    return units;
  };

  const baseEndRound = Player.prototype.endRound;
  Player.prototype.endRound = function (win) {
    baseEndRound.call(this, on() ? true : win);
    if (on() && !win) loseCrystal(this);
  };

  function loseCrystal(loser) {
    const slot = document.getElementById(`gem1-${loser.tag}`);
    animatePopFromObject(slot, "#C14842", "#953530", false);
    const winner = game.roundHistory.at(-1)?.winner;
    if (!winner || winner === loser) return;
    const side = winner === player_me ? 0 : 1;
    flyCrystal(slot, bar.querySelectorAll(".shield")[side]);
  }

  const baseCanPlay = Player.prototype.canPlay;
  Player.prototype.canPlay = function () {
    if (on() && num(INFINITE.min_hand) > 0) return true;
    return baseCanPlay.call(this);
  };

  const baseEndTurn = Player.prototype.endTurn;
  Player.prototype.endTurn = function () {
    if (on() && !ended) {
      const limit = num(INFINITE.turns_per_round);
      const mine = (used.get(this) || 0) + 1;
      used.set(this, mine);
      if (limit && mine >= limit && !this.passed) this.setPassed(true);
      showCounter();
      turns++;
      tickLeader(this);
      topUp();
      const every = num(INFINITE.bonus_every_turns);
      if (every && turns % every === 0) bonus();
    }
    return baseEndTurn.call(this);
  };

  // Cards leaving the board can reach a grave late, so sweep a few times before
  // the round starts: a card left on only one client would desync the match.
  const GRAVE_SWEEPS = 4;
  const GRAVE_SWEEP_GAP_MS = 400;
  async function clearGraves() {
    for (let i = 0; i < GRAVE_SWEEPS; i++) {
      if (i) await sleep(GRAVE_SWEEP_GAP_MS);
      players().forEach((p) => p.grave.reset());
    }
  }

  const baseStartRound = Game.prototype.startRound;
  Game.prototype.startRound = async function () {
    if (on()) {
      if (ended) return;
      const played = this.roundCount;
      const cap = num(INFINITE.max_rounds);
      if (cap && played >= cap) return finish();
      used = new Map();
      mustered = new Map();
      document.body.classList.add("infinite-mode");
      if (played === 0)
        for (const p of players())
          nonce.set(
            p,
            p.hand.cards
              .map((c) => c.filename)
              .sort()
              .join(","),
          );
      const grave = num(INFINITE.grave_clear_rounds);
      if (played && grave && played % grave === 0) {
        await clearGraves();
        if (ended) return;
      }
      const every = num(INFINITE.bonus_every_rounds);
      if (played && every && played % every === 0) await bonus();
      await topUp();
      showButton();
      showBar();
      showCounter(played + 1);
    }
    return baseStartRound.call(this);
  };

  const send = (act, id, score) =>
    comp_and_send(
      socket,
      JSON.stringify({ type: "infinite_end", act, id, score }),
    );
  const hasPriority = () =>
    String(player_me.ThatPlayerId) < String(player_op.ThatPlayerId);

  function setVote(next, id = request) {
    vote = next;
    request = id;
    label();
  }

  button.addEventListener("click", () => {
    if (ended || Date.now() < lockedUntil) return;
    lockedUntil = Date.now() + 1500;
    setTimeout(label, 1500);
    if (vote === "idle") {
      setVote("asking", `${player_me.ThatPlayerId}:${++requests}`);
      send("request", request);
    } else if (vote === "asking") {
      setVote("idle");
      send("cancel", request);
    } else if (vote === "offered") {
      setVote("accepted");
      send("accept", request);
    }
  });

  function onVote(act, id, score) {
    const current = id === request;
    if (act === "request") {
      if (vote === "idle") setVote("offered", id);
      else if (vote === "asking" && !hasPriority()) {
        send("cancel", request);
        setVote("accepted", id);
        send("accept", id);
      }
    } else if (act === "cancel") {
      if (current && (vote === "offered" || vote === "accepted"))
        setVote("idle");
    } else if (act === "accept") {
      if (!current || vote !== "asking") return send("refuse", id);
      const mine = { me: player_me.total, op: player_op.total };
      send("end", id, mine);
      finish(mine);
    } else if (act === "refuse") {
      if (current && vote === "accepted") setVote("idle");
    } else if (act === "end") {
      if (current && vote === "accepted")
        finish(score && { me: score.op, op: score.me });
    }
  }

  function label() {
    const key = {
      idle: "end",
      asking: "cancel",
      offered: "agree",
      accepted: "waiting",
    }[vote];
    button.textContent = getUiStrng(`infinite.${key}`);
    button.disabled = vote === "accepted" || Date.now() < lockedUntil;
  }

  function showButton() {
    controls.hidden = false;
    label();
  }

  const bar = document.getElementById("infinite-bar");
  function showBar() {
    const sides = [player_me, player_op];
    const won = sides.map(
      (p) => game.roundHistory.filter((x) => x.winner === p).length,
    );
    bar.hidden = false;
    const total = won[0] + won[1];
    bar.querySelector(".fill").style.width =
      `${total ? (100 * won[0]) / total : 50}%`;
    sides.forEach((p, i) => {
      const shield = bar.querySelectorAll(".shield")[i];
      shield.style.backgroundImage = iconURL(`deck_shield_${p.deck.faction}`);
      bar.querySelectorAll(".wins")[i].textContent = won[i];
    });
  }

  function flyCrystal(source, target) {
    const from = source.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    const x = from.left + from.width / 2;
    const y = from.top + from.height / 2;
    const gem = document.createElement("div");
    gem.className = "infinite-crystal";
    gem.style.backgroundImage = iconURL("icon_gem_on");
    gem.style.left = `${x}px`;
    gem.style.top = `${y}px`;
    document.body.appendChild(gem);
    const dx = to.left + to.width / 2 - x;
    const dy = to.top + to.height / 2 - y;
    const at = (mx, my, size) =>
      `translate(calc(-50% + ${mx}px), calc(-50% + ${my}px)) scale(${size})`;
    const flight = gem.animate(
      [
        { transform: at(0, 0, 0.4), opacity: 0 },
        { transform: at(0, 0, 1.6), opacity: 1, offset: 0.4 },
        { transform: at(0, 0, 1.4), opacity: 1, offset: 0.55 },
        { transform: at(dx, dy, 0.7), opacity: 1 },
      ],
      { duration: 1800, easing: "ease-in-out" },
    );
    return flight.finished.then(() => {
      gem.remove();
      if (!ended) showBar();
    });
  }

  // Master of Time: the lost crystal flies back from the score bar and reforms
  window.infiniteReviveCrystal = async (erased) => {
    const winner = erased?.winner;
    if (!on() || ended || !winner) return; // a draw took no crystal
    const loser = winner === player_me ? player_op : player_me;
    const slot = document.getElementById(`gem1-${loser.tag}`);
    const shield =
      bar.querySelectorAll(".shield")[winner === player_me ? 0 : 1];
    const flight = flyCrystal(shield, slot);
    showBar(); // the win leaves the bar as the crystal takes off
    showCounter(game.roundCount);
    await flight;
    if (!slot) return;
    const rect = slot.getBoundingClientRect();
    const ring = document.createElement("div");
    ring.style.cssText = `position:fixed; z-index:1800; pointer-events:none; width:3vw; height:3vw; border-radius:50%; border:3px solid #4dc3ff; box-shadow:0 0 2vw #9a4dff, 0 0 1vw #3d6bff inset; left:${rect.left + rect.width / 2}px; top:${rect.top + rect.height / 2}px;`;
    document.body.appendChild(ring);
    ring.animate(
      [
        { transform: "translate(-50%,-50%) scale(.2)", opacity: 1 },
        { transform: "translate(-50%,-50%) scale(3)", opacity: 0 },
      ],
      { duration: 800, easing: "ease-out" },
    ).onfinish = () => ring.remove();
    await animatePopFromObject(slot, "#9a4dff", "#3d6bff", true);
  };

  const favicon = document.querySelector('link[rel="icon"]');
  const normalFavicon = favicon?.getAttribute("href");
  setInterval(() => {
    document
      .getElementById("session-start-control")
      ?.classList.toggle("infinite-glow", on());
    const icon = on() ? "inflogo.png" : normalFavicon;
    if (favicon && favicon.getAttribute("href") !== icon)
      favicon.setAttribute("href", icon);
  }, 500);

  let round = 1;
  function showCounter(current) {
    if (current) round = current;
    const limit = num(INFINITE.turns_per_round);
    const cap = num(INFINITE.max_rounds);
    if (!limit && !cap) return;
    const left = (p) => Math.max(0, limit - (used.get(p) || 0));
    const text = (key, value) =>
      getUiStrng(`infinite.${key}`).replace("%s", value);
    hud.textContent = [
      cap ? text("round_of", round).replace("%m", cap) : text("round", round),
      ...(limit
        ? [
            text("your_turns", left(player_me)),
            text("op_turns", left(player_op)),
          ]
        : []),
    ].join("\n");
  }

  const hideButton = () => {
    controls.hidden = true;
    hud.textContent = "";
    bar.hidden = true;
  };

  async function finish(score) {
    if (ended) return;
    ended = true;
    hideButton();
    passButton.classList.add("hidden");
    ui.enablePlayer(false);
    if (
      INFINITE.count_last_round &&
      score &&
      score.me !== score.op &&
      !(player_me.passed && player_op.passed)
    ) {
      await game.endRound();
      const result = {
        winner: score.me > score.op ? player_me : player_op,
        score_me: score.me,
        score_op: score.op,
      };
      Object.assign(game.roundHistory.at(-1), result);
      Object.assign(game.roundHistoryResults.at(-1), result);
    }
    let me = 0;
    let op = 0;
    for (const r of game.roundHistory) {
      if (r.winner === player_me) me++;
      else if (r.winner === player_op) op++;
    }
    if (me >= op) player_op.health = 0;
    if (op >= me) player_me.health = 0;
    const rematch = game_draw_force_rematch;
    game_draw_force_rematch = false;
    try {
      await game.endGame();
    } finally {
      game_draw_force_rematch = rematch;
    }
  }

  socket.addEventListener("message", async (event) => {
    const data = await recv_and_decomp(event);
    if (data?.type !== "infinite_end" || !on() || ended) return;
    onVote(data.act, data.id, data.score);
  });

  for (const name of ["startGame", "surrenderEnd", "returnToCustomization"]) {
    const base = Game.prototype[name];
    Game.prototype[name] = function (...args) {
      if (name === "startGame") resetState();
      hideButton();
      return base.apply(this, args);
    };
  }
})();
