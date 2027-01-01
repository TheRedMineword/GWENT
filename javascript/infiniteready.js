"use strict";

(() => {
  const on = () => INFINITE.enabled === true;
  const ready = new Set();
  let waiting = null;

  const style = document.createElement("style");
  style.textContent =
    "body:is(.infinite-mode, .infinite-fx) #surrender-button { display: none !important; }";
  document.head.appendChild(style);

  const sound = () => tocar("tf2/Vote_started", false);

  document.getElementById("infinite-controls").addEventListener(
    "click",
    (e) => {
      if (e.target.id === "infinite-end") sound();
    },
    true,
  );

  function stopWaiting(go) {
    if (!waiting) return;
    const { resolve } = waiting;
    waiting = null;
    RedrawWaiting.hide();
    resolve(go);
  }

  function bothReady(round) {
    return new Promise((resolve) => {
      stopWaiting(false);
      comp_and_send(
        socket,
        JSON.stringify({
          type: "infinite_end",
          act: "round_ready",
          id: round,
        }),
      );
      if (ready.delete(round)) return resolve(true);
      waiting = { round, resolve };
      ui.enablePlayer(false);
      RedrawWaiting.show();
    });
  }

  socket.addEventListener("message", async (event) => {
    const data = await recv_and_decomp(event);
    if (data?.type !== "infinite_end" || !on()) return;
    if (data.act === "request") return sound();
    if (data.act !== "round_ready") return;
    if (waiting?.round === data.id) stopWaiting(true);
    else ready.add(data.id);
  });

  const baseStartRound = Game.prototype.startRound;
  Game.prototype.startRound = async function () {
    const round = this.roundCount;
    const cap = Number(INFINITE.max_rounds) || 0;
    const last = cap && round >= cap;
    if (on() && round > 0 && !last && !(await bothReady(round))) return;
    return baseStartRound.call(this);
  };

  for (const name of [
    "startGame",
    "endGame",
    "surrenderEnd",
    "returnToCustomization",
  ]) {
    const base = Game.prototype[name];
    Game.prototype[name] = function (...args) {
      stopWaiting(false);
      if (name === "startGame") ready.clear();
      return base.apply(this, args);
    };
  }
})();
