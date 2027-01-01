"use strict";

// Infinite mode: purple-blue trails, sparks and pulses on every coin animation

(() => {
  // coin toss, end-game coin, server notice coin, round crystal, small turn coins
  const COINS = [
    "#gwent-coin-toss .coin-flight",
    "#gwent-end-coin .ge-coin",
    "#gwent-coin-notice .cn-coin",
    ".infinite-crystal",
  ].join(",");
  const COLORS = ["#3d6bff", "#6a5cff", "#9a4dff", "#c44dff", "#4dc3ff"];
  const MAX = 500;

  const style = document.createElement("style");
  style.textContent = `
    body.infinite-fx #gwent-coin-toss .coin-stage { --impact-rgb: 150,100,255 !important; --impact-color: #9664ff !important; }
    body.infinite-fx #gwent-coin-notice { --cn-color: #a678ff !important; }
    body.infinite-fx :is(.ge-coin, .cn-coin, .infinite-crystal) { filter: drop-shadow(0 0 18px #7a4dff); }
    /* every message on the notification bar: glowing bar, light running along both edges */
    body.infinite-fx #notification-bar { animation: infinite-bar-glow 1.6s ease-in-out infinite; }
    body.infinite-fx #notification-bar::before, body.infinite-fx #notification-bar::after {
      content: ""; position: absolute; left: 0; right: 0; height: .25vw; pointer-events: none;
      background: linear-gradient(90deg, #3d6bff, #9a4dff, #c44dff, #4dc3ff, #3d6bff) 0 0 / 50vw 100%;
      animation: infinite-bar-run 2s linear infinite;
      -webkit-mask-image: linear-gradient(90deg, #000 25%, #0000 27%, #0000 40%, #000 42%);
      mask-image: linear-gradient(90deg, #000 25%, #0000 27%, #0000 40%, #000 42%);
    }
    body.infinite-fx #notification-bar::before { top: 0; }
    body.infinite-fx #notification-bar::after { bottom: 0; animation-direction: reverse; }
    @keyframes infinite-bar-run { to { background-position: 50vw 0; } }
    @keyframes infinite-bar-glow {
      0%, 100% { box-shadow: 0 0 1vw #3d6bff, 0 0 2vw #3d6bff66 inset; }
      50% { box-shadow: 0 0 2.5vw #9a4dff, 0 0 4vw #9a4dff88 inset; }
    }
  `;
  document.head.appendChild(style);

  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147483647";
  const ctx = canvas.getContext("2d");

  let parts = [];
  let rings = [];
  let last = new Map(); // element -> previous center
  let running = false;

  const rnd = (a, b) => a + Math.random() * (b - a);
  const color = () => COLORS[Math.floor(Math.random() * COLORS.length)];

  function spark(x, y, vx, vy, size) {
    if (parts.length < MAX)
      parts.push({ x, y, px: x, py: y, vx, vy, size, life: 1, color: color() });
  }

  function emit(el) {
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const radius = Math.min(r.width, r.height) / 2;
    const from = last.get(el);
    last.set(el, { x, y });
    if (!from) return rings.push({ x, y, r: radius, life: 1 });

    const moved = Math.hypot(x - from.x, y - from.y);
    // trail: fills the gap between two frames while the coin moves
    for (let i = Math.min(12, Math.ceil(moved / 6)); i > 0 && moved > 1; i--) {
      const t = Math.random();
      spark(
        from.x + (x - from.x) * t + rnd(-radius, radius) * 0.5,
        from.y + (y - from.y) * t + rnd(-radius, radius) * 0.5,
        rnd(-1, 1),
        rnd(-1, 1),
        rnd(2, 6),
      );
    }
    // random comets circling the coin
    for (let i = 0; i < 2; i++) {
      const a = rnd(0, Math.PI * 2);
      const d = radius * rnd(0.9, 1.25);
      const v = rnd(2, 5) * (Math.random() < 0.5 ? -1 : 1);
      spark(
        x + Math.cos(a) * d,
        y + Math.sin(a) * d,
        -Math.sin(a) * v,
        Math.cos(a) * v,
        rnd(1, 4),
      );
    }
    if (Math.random() < 0.02) rings.push({ x, y, r: radius, life: 1 });
  }

  function frame() {
    const coins = [...document.querySelectorAll(COINS)];
    coins.forEach(emit);
    for (const el of last.keys()) if (!coins.includes(el)) last.delete(el);

    canvas.width = innerWidth; // also clears
    canvas.height = innerHeight;
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    parts = parts.filter((p) => (p.life -= 0.025) > 0);
    for (const p of parts) {
      p.px = p.x;
      p.py = p.y;
      p.x += p.vx;
      p.y += p.vy;
      ctx.globalAlpha = p.life;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size * p.life;
      ctx.beginPath();
      ctx.moveTo(p.px - p.vx * 3, p.py - p.vy * 3);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    rings = rings.filter((g) => (g.life -= 0.03) > 0);
    for (const g of rings) {
      ctx.globalAlpha = g.life * 0.8;
      ctx.strokeStyle = "#8f5cff";
      ctx.lineWidth = 4 * g.life;
      ctx.beginPath();
      ctx.arc(g.x, g.y, g.r * (1 + (1 - g.life)), 0, Math.PI * 2);
      ctx.stroke();
    }

    if (coins.length || parts.length || rings.length)
      return requestAnimationFrame(frame);
    running = false;
    canvas.remove();
  }

  setInterval(() => {
    const on = INFINITE.enabled === true;
    document.body.classList.toggle("infinite-fx", on);
    if (!on || running || !document.querySelector(COINS)) return;
    running = true;
    document.body.appendChild(canvas);
    requestAnimationFrame(frame);
  }, 100);
})();
