"use strict";

window.InfiniteDuel = (() => {
  const EGG_TITLE = "Gwent - (Infinite)player";
  const LOBBY_VOTE = false;
  const inDuel = () => !!(window.__dcDuel?.active || window.__dcDuel?.bonded);
  const tr = (key) => getTranslation(`ui.infinite_duel.${key}`);

  let wish = false;
  let opWish = false;
  let sent = false;
  let opSent = false;
  let before = null;
  let config = null;
  let seenDuel = false;
  let title = document.title;

  const button = document.createElement("button");
  button.id = "infinite-duel";
  button.type = "button";
  button.hidden = true;
  document.getElementById("session-start-control").after(button);

  const style = document.createElement("style");
  style.textContent =
    "#infinite-duel[hidden] { display: none !important; }" +
    "#infinite-duel:disabled { opacity: .5; pointer-events: none; }" +
    "#infinite-duel.agreed { border-color: #9a7bff; box-shadow: 0 0 12px #9a4dff; }";
  document.head.appendChild(style);

  const locked = () => gameInProgress || amReady || !!dm?.shuffling;

  function render() {
    if (config) {
      if (inDuel()) seenDuel = true;
      else if (seenDuel) {
        config = null;
        restore();
      }
    }
    button.hidden = !(LOBBY_VOTE && !config && inDuel() && twoPlayersConnected);
    button.disabled = locked();
    const key = wish
      ? opWish
        ? "agreed"
        : "asked"
      : opWish
        ? "offered"
        : "off";
    const text = tr(key);
    if (button.textContent !== text) button.textContent = text;
    button.classList.toggle("agreed", wish && opWish);

    if (INFINITE.enabled === true) {
      if (document.title !== EGG_TITLE) {
        title = document.title;
        document.title = EGG_TITLE;
      }
    } else if (document.title === EGG_TITLE) document.title = title;
  }

  function restore() {
    if (!before) return;
    Object.assign(INFINITE, before);
    before = null;
    document.body.classList.remove("infinite-mode");
  }

  function apply(enabled) {
    before ??= { ...INFINITE };
    Object.assign(INFINITE, deepClone(ThisDef.env_vars.INFINITE), config, {
      enabled,
    });
  }

  function reset() {
    wish = opWish = sent = opSent = false;
    restore();
    if (config) apply(true);
    render();
  }

  button.addEventListener("click", () => {
    if (locked() || !inDuel()) return;
    wish = !wish;
    comp_and_send(
      socket,
      JSON.stringify({ type: "infinite_end", act: "mode_vote", wish }),
    );
    render();
  });

  socket.addEventListener("message", async (event) => {
    const data = await recv_and_decomp(event);
    if (data?.type === "duelInfo") {
      restore();
      config = data.infinite?.enabled === true ? data.infinite : null;
      seenDuel = false;
      if (config) apply(true);
      render();
    } else if (data?.type === "infinite_end" && data.act === "mode_vote") {
      opWish = data.wish === true;
      if (opWish && !wish) showTooltip(tr("tooltip"));
      render();
    } else if (
      data?.type === "sessionUnready" ||
      data?.type === "leaveSession" ||
      (data?.type === "duelEnd" && !data.keep)
    ) {
      config = null;
      reset();
    }
  });

  const baseStartGame = Game.prototype.startGame;
  Game.prototype.startGame = function (...args) {
    if (config) apply(true);
    else if (inDuel()) apply(sent && opSent);
    else restore();
    render();
    return baseStartGame.apply(this, args);
  };

  const baseReturn = Game.prototype.returnToCustomization;
  Game.prototype.returnToCustomization = function (...args) {
    const out = baseReturn.apply(this, args);
    Promise.resolve(out).finally(reset);
    return out;
  };

  setInterval(render, 300);

  return {
    send: () => (sent = inDuel() && wish),
    receive: (value) => {
      opSent = opWish = value === true;
      render();
    },
  };
})();
