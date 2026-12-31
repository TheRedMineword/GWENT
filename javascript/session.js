const noServerWarningElement = document.getElementById("no-server");

// Buttons (new menu)
const btnCreateElem = document.getElementById("create-game");
const btnJoinElem = document.getElementById("join-game");
const btnReadyElem = document.getElementById("session-start-control");
const btnCancelElem = document.getElementById("cancel-game");

// Session display
// const sessionDisplay = document.getElementById("session-display");
const sessionCodeText = document.getElementById("session-code-text");

// Initial state
btnCreateElem.classList.add("disabled");
btnJoinElem.classList.add("disabled");
btnReadyElem.classList.add("hidden");
btnCancelElem.classList.add("hidden");
// sessionDisplay.classList.add("hidden");

// Session state
let createdSessionId = null;
let joinedSessionId = null;
let ThisSessionId = null;

const custom_url = isElectronLauncher
  ? domain
  : isLocalhost
    ? "http://localhost:8081/"
    : domain;
socket.onopen = () => {
  console.log("Connected to the server");

  noServerWarningElement.classList.add("hidden");

  btnCreateElem.classList.remove("disabled");
  btnJoinElem.classList.remove("disabled");
};

socket.onclose = () => {
  console.log("Disconnected from the server");

  noServerWarningElement.classList.remove("hidden");

  btnCreateElem.classList.add("disabled");
  btnJoinElem.classList.add("disabled");

  document.getElementById("session-start-control").classList.add("hidden");
  btnCancelElem.classList.add("hidden");
  // sessionDisplay.classList.add("hidden");

  createdSessionId = null;
  joinedSessionId = null;
  ThisSessionId = null;
  isconnectedtosession = false;
  warn_screen("Disconnected from the server");
  showBrickScreen();
};

btnCreateElem.addEventListener("click", createGame);
btnCancelElem.addEventListener("click", cancelSession);
function askForSessionMode() {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    Object.assign(overlay.style, {
      position: "fixed",
      inset: "0",
      background: "rgba(10, 8, 5, 0.75)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: "99999",
      backdropFilter: "blur(2px)",
    });

    const box = document.createElement("div");
    Object.assign(box.style, {
      width: "420px",
      maxWidth: "90vw",
      background: "linear-gradient(#efe7d3, #ddd0b3)",
      border: "2px solid #6f5830",
      borderRadius: "8px",
      boxShadow: "0 10px 30px rgba(0,0,0,.55)",
      color: "#2d2418",
      fontFamily: "Georgia, serif",
      overflow: "hidden",
    });
    box.classList.add("allow-click");

    const header = document.createElement("div");
    header.textContent = getUiHtmlStrng("session_mode.header");
    Object.assign(header.style, {
      padding: "10px 16px",
      background: "#6f5830",
      color: "#f4e7c3",
      fontSize: "18px",
      fontWeight: "bold",
      textAlign: "center",
      borderBottom: "1px solid #4f3d22",
    });

    const content = document.createElement("div");
    Object.assign(content.style, {
      padding: "24px",
      textAlign: "center",
    });

    const text = document.createElement("div");
    text.textContent = getUiHtmlStrng("session_mode.text");
    Object.assign(text.style, {
      fontSize: "18px",
      marginBottom: "20px",
    });

    const buttons = document.createElement("div");
    Object.assign(buttons.style, {
      display: "flex",
      justifyContent: "center",
      gap: "14px",
    });

    function makeButton(label) {
      const btn = document.createElement("button");
      btn.textContent = label;
      Object.assign(btn.style, {
        minWidth: "120px",
        padding: "8px 18px",
        background: "#7a5b2e",
        color: "#f6edd8",
        border: "1px solid #4f3d22",
        borderRadius: "4px",
        fontSize: "16px",
        fontWeight: "bold",
        cursor: "pointer",
      });

      btn.onmouseenter = () => (btn.style.background = "#9b7539");
      btn.onmouseleave = () => (btn.style.background = "#7a5b2e");

      return btn;
    }

    const create = makeButton(getUiHtmlStrng("session_mode.create"));
    const custom = makeButton(getUiHtmlStrng("session_mode.custom"));

    create.onclick = () => cleanup({ type: "create" });
    custom.onclick = () => cleanup({ type: "custom" });

    function cleanup(value) {
      document.body.removeChild(overlay);
      resolve(value);
    }

    buttons.append(create, custom);
    content.append(text, buttons);
    box.append(header, content);
    overlay.append(box);
    document.body.append(overlay);

    create.focus();
  });
}

function askForCustomConfig() {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    Object.assign(overlay.style, {
      position: "fixed",
      inset: "0",
      background: "rgba(10, 8, 5, 0.75)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: "99999",
      backdropFilter: "blur(2px)",
    });

    const box = document.createElement("div");
    Object.assign(box.style, {
      width: "500px",
      maxWidth: "90vw",
      background: "linear-gradient(#efe7d3, #ddd0b3)",
      border: "2px solid #6f5830",
      borderRadius: "8px",
      boxShadow: "0 10px 30px rgba(0,0,0,.55)",
      color: "#2d2418",
      fontFamily: "Georgia, serif",
      overflow: "hidden",
    });
    box.classList.add("allow-click");

    const header = document.createElement("div");
    header.textContent = getUiHtmlStrng("custom_server.header");
    Object.assign(header.style, {
      padding: "10px 16px",
      background: "#6f5830",
      color: "#f4e7c3",
      fontSize: "18px",
      fontWeight: "bold",
      textAlign: "center",
      borderBottom: "1px solid #4f3d22",
    });

    const content = document.createElement("div");
    Object.assign(content.style, {
      padding: "24px",
    });

    const input = document.createElement("textarea");
    input.placeholder = getUiHtmlStrng("custom_server.placeholder");
    Object.assign(input.style, {
      width: "100%",
      height: "150px",
      boxSizing: "border-box",
      padding: "10px",
      marginBottom: "20px",
      border: "1px solid #6f5830",
      borderRadius: "4px",
      background: "#f8f3e8",
      color: "#2d2418",
      resize: "vertical",
    });

    const buttons = document.createElement("div");
    Object.assign(buttons.style, {
      display: "flex",
      justifyContent: "center",
      gap: "14px",
    });

    function makeButton(label) {
      const btn = document.createElement("button");
      btn.textContent = label;
      Object.assign(btn.style, {
        minWidth: "90px",
        padding: "8px 18px",
        background: "#7a5b2e",
        color: "#f6edd8",
        border: "1px solid #4f3d22",
        borderRadius: "4px",
        fontSize: "16px",
        fontWeight: "bold",
        cursor: "pointer",
      });

      btn.onmouseenter = () => (btn.style.background = "#9b7539");
      btn.onmouseleave = () => (btn.style.background = "#7a5b2e");

      return btn;
    }

    const start = makeButton(getUiHtmlStrng("custom_server.start"));
    const cancel = makeButton(getUiHtmlStrng("custom_server.cancel"));

    function cleanup(value) {
      document.body.removeChild(overlay);
      resolve(value);
    }

    start.onclick = () => {
      try {
        cleanup(JSON.parse(input.value || "{}"));
      } catch {
        warn_screen(getUiHtmlStrng("custom_server.invalid_json"));
      }
    };

    cancel.onclick = () => cleanup(null);

    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") cancel.click();
    });

    buttons.append(start, cancel);
    content.append(input, buttons);
    box.append(header, content);
    overlay.append(box);
    document.body.append(overlay);

    input.focus();
  });
}

function askForPlayerName() {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    Object.assign(overlay.style, {
      position: "fixed",
      inset: "0",
      background: "rgba(10, 8, 5, 0.75)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: "99999",
      backdropFilter: "blur(2px)",
    });

    const box = document.createElement("div");
    Object.assign(box.style, {
      width: "420px",
      maxWidth: "90vw",
      background: "linear-gradient(#efe7d3, #ddd0b3)",
      border: "2px solid #6f5830",
      borderRadius: "8px",
      boxShadow: "0 10px 30px rgba(0,0,0,.55)",
      color: "#2d2418",
      fontFamily: "Georgia, serif",
      overflow: "hidden",
    });
    box.classList.add("allow-click");

    const header = document.createElement("div");
    header.textContent = getUiHtmlStrng("player_name.header");
    Object.assign(header.style, {
      padding: "10px 16px",
      background: "#6f5830",
      color: "#f4e7c3",
      fontSize: "18px",
      fontWeight: "bold",
      textAlign: "center",
      borderBottom: "1px solid #4f3d22",
    });

    const content = document.createElement("div");
    Object.assign(content.style, {
      padding: "24px",
      textAlign: "center",
    });

    const label = document.createElement("div");
    label.textContent = getUiHtmlStrng("player_name.label");
    Object.assign(label.style, {
      fontSize: "18px",
      marginBottom: "16px",
    });

    const loginName = (() => {
      try {
        const value = JSON.parse(localStorage.saved_auth)?.login;
        if (typeof value !== "string") return "";
        return value.includes("@") ? value.split("@")[0] : value;
      } catch {
        return "";
      }
    })();

    const input = document.createElement("input");
    input.type = "text";
    input.value = loginName;
    input.placeholder = getUiHtmlStrng("player_name.placeholder");

    Object.assign(input.style, {
      width: "100%",
      boxSizing: "border-box",
      padding: "10px",
      marginBottom: "20px",
      border: "1px solid #6f5830",
      borderRadius: "4px",
      background: "#f8f3e8",
      color: "#2d2418",
      fontSize: "16px",
    });

    const buttons = document.createElement("div");
    Object.assign(buttons.style, {
      display: "flex",
      justifyContent: "center",
      gap: "14px",
    });

    function makeButton(label) {
      const btn = document.createElement("button");
      btn.textContent = label;
      Object.assign(btn.style, {
        minWidth: "90px",
        padding: "8px 18px",
        background: "#7a5b2e",
        color: "#f6edd8",
        border: "1px solid #4f3d22",
        borderRadius: "4px",
        fontSize: "16px",
        fontWeight: "bold",
        cursor: "pointer",
      });

      btn.onmouseenter = () => (btn.style.background = "#9b7539");
      btn.onmouseleave = () => (btn.style.background = "#7a5b2e");

      return btn;
    }

    const ok = makeButton(getUiHtmlStrng("player_name.ok"));
    const cancel = makeButton(getUiHtmlStrng("player_name.cancel"));

    function cleanup(value) {
      document.body.removeChild(overlay);
      resolve(value);
    }

    ok.onclick = () => {
      const name = input.value.trim();
      if (!name) {
        warn_screen(getUiHtmlStrng("player_name.empty"));
        return;
      }
      cleanup(name);
    };

    cancel.onclick = () => cleanup("$$valexample$$");

    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") ok.click();
      if (e.key === "Escape") cancel.click();
    });

    buttons.append(ok, cancel);
    content.append(label, input, buttons);
    box.append(header, content);
    overlay.append(box);
    document.body.append(overlay);

    input.focus();
  });
}

async function createGame(opts = {}) {
  if (opts && opts.duelTicket) {
    if (
      opts.duelTicket === createGame.lastTicket ||
      isconnectedtosession ||
      ThisSessionId
    )
      return;
    createGame.lastTicket = opts.duelTicket;
  }
  btnCreateElem.classList.add("hidden");
  btnJoinElem.classList.add("hidden");

  document.getElementById("session-start-control").classList.remove("hidden");
  document.getElementById("session-start-control").classList.add("disabled");

  btnCancelElem.classList.remove("hidden");

  const mode =
    opts && opts.duelTicket ? { type: "create" } : await askForSessionMode();

  if (!mode) return;

  if (mode.type === "create") {
    tocar("tf2/Trade_ready", false);
    comp_and_send(
      socket,
      JSON.stringify({
        type: "createSession",
        custom_server: { active: false },
        duel_ticket: (opts && opts.duelTicket) || undefined,
      }),
    );
    isconnectedtosession = true;
    player_ssettings_allow(
      ...(window.__dcDuel?.active
        ? [false, false, false]
        : [true, true, false]),
    );
  }

  if (mode.type === "custom") {
    const conf = await askForCustomConfig();
    if (!conf) {
      cancelSession();
      return;
    }

    comp_and_send(
      socket,
      JSON.stringify({
        type: "createSession",
        custom_server: {
          active: true,
          conf,
        },
      }),
    );
    isconnectedtosession = true;
    player_ssettings_allow(
      ...(window.__dcDuel?.active
        ? [false, false, false]
        : [true, true, false]),
    );
  }
}

function cancelSession() {
  try {
    window.dcDuelClearBond?.();
  } catch (e) {}
  players.op = "Opponent";
  player_ssettings_allow(false, true, false);
  if (isconnectedtosession) {
    tocar("tf2/Trade_failure", false);
  }
  isconnectedtosession = false;
  if (!waitMusicPlaying) {
    ui.youtubePlay(tavern_yt_vid, tavern_yt_volume, true);
  }
  document.getElementById("session-start-control").classList.add("hidden");

  btnCreateElem.classList.remove("hidden");
  btnJoinElem.classList.remove("hidden");

  btnCancelElem.classList.add("hidden");
  // sessionDisplay.classList.add("hidden");

  if (createdSessionId) {
    amReady = false;
    opponentReady = false;
    console.log("Cancelled Session:", createdSessionId);
    comp_and_send(
      socket,
      JSON.stringify({
        type: "cancelSession",
        code: ThisSessionId,
      }),
    );
    createdSessionId = null;
    ThisSessionId = null;
    isconnectedtosession = false;
  } else if (joinedSessionId) {
    console.log("Left Session:", joinedSessionId);
    comp_and_send(
      socket,
      JSON.stringify({
        type: "leaveSession",
        code: ThisSessionId,
      }),
    );
    joinedSessionId = null;
    ThisSessionId = null;
    isconnectedtosession = false;
    btnCancelElem.classList.add("hidden");
  }
  joinedSessionId = null;
  reset_custom();
  updateOpponentUI({
    name: getUiStrng("no_op_ui"),
    state:
      "img/icons/google_fonts__signal_disconnected_99dp_CCCCCC_FILL0_wght400_GRAD0_opsz48.png",
    status: "",
  });
}
function silent_cancelSession() {
  try {
    window.dcDuelClearBond?.();
  } catch (e) {}
  player_ssettings_allow(false, true, false);
  players.op = "Opponent";
  amReady = false;
  opponentReady = false;
  if (isconnectedtosession) {
    tocar("tf2/Trade_failure", false);
  }
  isconnectedtosession = false;
  document.getElementById("session-start-control").classList.add("hidden");

  btnCreateElem.classList.remove("hidden");
  btnJoinElem.classList.remove("hidden");

  btnCancelElem.classList.add("hidden");
  // sessionDisplay.classList.add("hidden");

  if (createdSessionId) {
    console.log("Cancelled Session:", createdSessionId);
    comp_and_send(
      socket,
      JSON.stringify({
        type: "cancelSession",
        code: ThisSessionId,
        silent: true,
      }),
    );
    createdSessionId = null;
    ThisSessionId = null;
    isconnectedtosession = false;
  } else if (joinedSessionId) {
    console.log("Left Session:", joinedSessionId);
    comp_and_send(
      socket,
      JSON.stringify({
        type: "leaveSession",
        code: ThisSessionId,
        silent: true,
      }),
    );
    joinedSessionId = null;
    ThisSessionId = null;
    isconnectedtosession = false;
    btnCancelElem.classList.add("hidden");
  }
  joinedSessionId = null;
  reset_custom();
  updateOpponentUI({
    name: getUiStrng("no_op_ui"),
    state:
      "img/icons/google_fonts__signal_disconnected_99dp_CCCCCC_FILL0_wght400_GRAD0_opsz48.png",
    status: "",
  });
}
function reset_menu() {
  amReady = false;
  twoPlayersConnected = false;
  opponentReady = false;
  document.getElementById("session-start-control").classList.add("hidden");

  btnCreateElem.classList.remove("hidden");
  btnJoinElem.classList.remove("hidden");

  btnCancelElem.classList.add("hidden");
  // sessionDisplay.classList.add("hidden");
  createdSessionId = null;
  ThisSessionId = null;
  isconnectedtosession = false;
  btnCancelElem.classList.add("hidden");
  joinedSessionId = null;
  reset_custom();
  updateOpponentUI({
    name: getUiStrng("no_op_ui"),
    state:
      "img/icons/google_fonts__signal_disconnected_99dp_CCCCCC_FILL0_wght400_GRAD0_opsz48.png",
    status: "",
  });
}
// --------------------
// SOCKET MESSAGE HANDLING
// --------------------
function YourNameNOW() {
  try {
    updateOpponentUI({
      name: `${(current_op?.me_flag ?? null) === null ? "" : "( "}${(current_op?.me_flag ?? null) === null ? (players?.noflag ?? null) : (current_op?.me_flag ?? null)}${(current_op?.me_flag ?? null) === null ? "" : " ) "}${players["op"]}`,
      state: `${current_op.me_flag === null ? op_icon_faction : `<svg width=\"32\" height=\"32\" xmlns=\"http:\/\/www.w3.org\/2000\/svg\">\r\n    <!-- Background image as base64 -->\r\n    <image href=\"${op_icon_faction}\" x=\"0\" y=\"0\" width=\"32\" height=\"32\" preserveAspectRatio=\"none\"\/>\r\n    <!-- Remote image in bottom-right corner -->\r\n    <image x=\"17\" y=\"17\" width=\"15\" height=\"15\" href=\"${current_op.me_flag === null ? op_icon_faction : `https://flagsapi.com/${current_op.me_flag}/flat/64.png`}\"\/>\r\n<\/svg>`}`,
      status: `${getTranslation("ui.mmenu.status.ready")} ${`${opponentReady}`.replace(true, getTranslation("ui.mmenu.isopready")[0]).replace(false, getTranslation("ui.mmenu.isopready")[1])}`,
    });
  } catch (e) {}
  comp_and_send(
    socket,
    JSON.stringify({
      type: "YourNamePls",
    }),
  );
  if (
    players.me !== "$$valexample$$" &&
    players.me !== getTranslation("ui.elem.definesJS.players.me")
  ) {
    comp_and_send(
      socket,
      JSON.stringify({
        type: "MyName",
        is: players.me,
      }),
    );
  } else {
    comp_and_send(
      socket,
      JSON.stringify({
        type: "MyName",
        a: false,
      }),
    );
  }
  send_my_pfp();
}
socket.addEventListener("message", async (event) => {
  let data;
  try {
    data = await recv_and_decomp(event);
  } catch (err) {
    console.error(err);
    return;
  }
  if (!data || typeof data !== "object") return;
  console.log("Session.js on msg", data);
  switch (data.type) {
    case "server_fireworks":
      if (data.force === true || currentScreen() === "game")
        playFireworks(data.count);
      break;
    case "sessionCreated":
      if (ThisSessionId && ThisSessionId === data.id) break;
      createdSessionId = data.code;
      showTooltip(getUiStrng("session_made").replace("%s", createdSessionId));

      //    sessionDisplay.classList.remove("hidden");
      // sessionCodeText.textContent = createdSessionId;

      console.log("Session created:", data.id, "\nCode:", createdSessionId);

      ThisSessionId = data.id;
      console.log(`[SD] Session joined data ${data.code}/${data.id}`);
      var decodedsession = await decompressBase64(data.id);
      console.log(`[SD] Session joined data raw: ${decodedsession}`);
      if (data.custom === true) {
        await connect_to_custom_server(
          `${custom_url}api/custom_sync?session=${encodeURIComponent(ThisSessionId)}`,
        );
      }
      var user_name = window.__dcDuel?.active
        ? window.__dcDuel.me.name
        : await askForPlayerName();
      YourNameNOW();
      if (user_name === "ThatCoolUsername") {
        warn_screen(
          "That was an EXAMPLE username, and its not even that cool\n:(",
        );
      }
      console.log(user_name);
      if (!user_name && user_name !== "$$valexample$$") {
        console.log("No user name");
        players.me = "$$valexample$$";
      } else {
        players.me = user_name;
        console.log("User name set", players);
      }
      if (
        players.me !== "$$valexample$$" &&
        players.me !== getTranslation("ui.elem.definesJS.players.me")
      ) {
        comp_and_send(
          socket,
          JSON.stringify({
            type: "MyName",
            is: players.me,
          }),
        );
      }
      send_my_pfp();
      break;

    case "sessionJoined":
      console.log("Session.js", data.code);
      joinedSessionId = data.code;
      ThisSessionId = data.id;
      isconnectedtosession = true;
      player_ssettings_allow(
        ...(window.__dcDuel?.active
          ? [false, false, false]
          : [true, true, false]),
      );
      showTooltip(getUiStrng("session_joined").replace("%s", data.id));
      YourNameNOW();
      if (data.custom === true) {
        await connect_to_custom_server(
          `${custom_url}api/custom_sync?session=${encodeURIComponent(ThisSessionId)}`,
        );
      }
      //     sessionDisplay.classList.remove("hidden");
      //    sessionCodeText.textContent = joinedSessionId;

      document
        .getElementById("session-start-control")
        .classList.remove("hidden");
      // hide if joined
      btnCreateElem.classList.add("hidden");
      btnJoinElem.classList.add("hidden");

      console.log("Joined session:", joinedSessionId);
      console.log(`[SD] Session joined data ${data.code}/${data.id}`);
      var decodedsession = await decompressBase64(data.id);
      console.log(`[SD] Session joined data raw: ${decodedsession}`);
      var user_name = window.__dcDuel?.active
        ? window.__dcDuel.me.name
        : await askForPlayerName();
      YourNameNOW();
      if (user_name === "ThatCoolUsername") {
        warn_screen(
          "That was an EXAMPLE username, and its not even that cool\n:(",
        );
      }
      console.log(user_name);
      if (!user_name && user_name !== "$$valexample$$") {
        console.log("No user name");
        players.me = "$$valexample$$";
      } else {
        players.me = user_name;
        console.log("User name set", players);
      }
      if (
        players.me !== "$$valexample$$" &&
        players.me !== getTranslation("ui.elem.definesJS.players.me")
      ) {
        comp_and_send(
          socket,
          JSON.stringify({
            type: "MyName",
            is: players.me,
          }),
        );
      }
      send_my_pfp();
      break;
    case "chat":
      addMessage("op", data.message);
      break;

    case "moderation":
      addMessage("system", data.message);
      break;
    case "MyName":
      if (data?.a ?? true) {
        console.log("Nice to meet you ", data.is);
        if (data.is !== "$$valexample$$" && !window.__dcDuel?.active) {
          players.op = data.is;
        }
        await sleep(1200);
        try {
          updateOpponentUI({
            name: `${(current_op?.me_flag ?? null) === null ? "" : "( "}${(current_op?.me_flag ?? null) === null ? (players?.noflag ?? null) : (current_op?.me_flag ?? null)}${(current_op?.me_flag ?? null) === null ? "" : " ) "}${players["op"]}`,
            state: `${current_op.me_flag === null ? op_icon_faction : `<svg width=\"32\" height=\"32\" xmlns=\"http:\/\/www.w3.org\/2000\/svg\">\r\n    <!-- Background image as base64 -->\r\n    <image href=\"${op_icon_faction}\" x=\"0\" y=\"0\" width=\"32\" height=\"32\" preserveAspectRatio=\"none\"\/>\r\n    <!-- Remote image in bottom-right corner -->\r\n    <image x=\"17\" y=\"17\" width=\"15\" height=\"15\" href=\"${current_op.me_flag === null ? op_icon_faction : `https://flagsapi.com/${current_op.me_flag}/flat/64.png`}\"\/>\r\n<\/svg>`}`,
            status: `${getTranslation("ui.mmenu.status.ready")} ${`${opponentReady}`.replace(true, getTranslation("ui.mmenu.isopready")[0]).replace(false, getTranslation("ui.mmenu.isopready")[1])}`,
          });
        } catch (e) {
          console.error("op flag", e);
        }
      } else {
        await sleep(1200);
        try {
          updateOpponentUI({
            name: `${(current_op?.me_flag ?? null) === null ? "" : "( "}${(current_op?.me_flag ?? null) === null ? (players?.noflag ?? null) : (current_op?.me_flag ?? null)}${(current_op?.me_flag ?? null) === null ? "" : " ) "}${players["op"]}`,
            state: `${current_op.me_flag === null ? op_icon_faction : `<svg width=\"32\" height=\"32\" xmlns=\"http:\/\/www.w3.org\/2000\/svg\">\r\n    <!-- Background image as base64 -->\r\n    <image href=\"${op_icon_faction}\" x=\"0\" y=\"0\" width=\"32\" height=\"32\" preserveAspectRatio=\"none\"\/>\r\n    <!-- Remote image in bottom-right corner -->\r\n    <image x=\"17\" y=\"17\" width=\"15\" height=\"15\" href=\"${current_op.me_flag === null ? op_icon_faction : `https://flagsapi.com/${current_op.me_flag}/flat/64.png`}\"\/>\r\n<\/svg>`}`,
            status: `${getTranslation("ui.mmenu.status.ready")} ${`${opponentReady}`.replace(true, getTranslation("ui.mmenu.isopready")[0]).replace(false, getTranslation("ui.mmenu.isopready")[1])}`,
          });
        } catch (e) {
          console.error("op flag", e);
        }
      }
      break;
    case "leaveSession":
      cancelSession();
      reset_custom();
      disableChat();
      break;
  }
});

function isLocalhost_session() {
  const host = window.location.hostname;

  const port = window.location.port;

  const localhost = host === "localhost" || host === "127.0.0.1";

  const electronLauncher = localhost && port === "1111";

  return localhost && !electronLauncher;
}

function openFullscreen() {
  try {
    const elem = document.documentElement;
    const local = isLocalhost_session();

    console.log("[FS] Attempting fullscreen");
    console.log("[FS] Element:", elem);
    console.log("[FS] Hostname:", window.location.hostname);
    console.log("[FS] Is localhost:", local);

    const allowed = local ? fullscreenConfig.localhost : fullscreenConfig.else;

    console.log("[FS] Fullscreen allowed:", allowed);

    if (!allowed) {
      console.warn("[FS] Fullscreen blocked by config");
      return;
    }

    const request =
      elem.requestFullscreen ||
      elem.webkitRequestFullscreen ||
      elem.msRequestFullscreen;

    if (!request) {
      console.warn("[FS] Fullscreen API not supported");
      return;
    }

    request.call(elem)?.catch((err) => {
      console.warn("[FS] Failed:", err.name, err.message);
    });
  } catch (e) {
    console.error("[FS] Error ", e);
  }
}

let op_icon_faction =
  "img/icons/google_fonts__signal_disconnected_99dp_CCCCCC_FILL0_wght400_GRAD0_opsz48.png";
function updateOpponentUI(data) {
  console.log("[OP UPDATE MENU]", data);

  const box = document.getElementById("opponent-ready");
  if (!box) return;

  const nameEl = document.getElementById("opponent-name");
  const img = box.querySelector("img");
  const statusEl = box.querySelector("span");

  if (!nameEl || !img || !statusEl) return;

  // reset state
  box.classList.add("hidden");

  // always clean previous dynamic SVG/text node safely
  const oldStateNode = box.querySelector(".opponent-state");
  if (oldStateNode) oldStateNode.remove();

  // NO DATA STATE
  if (!data) {
    nameEl.textContent = getUiStrng("no_op_ui");
    img.src =
      "img/icons/google_fonts__signal_disconnected_99dp_CCCCCC_FILL0_wght400_GRAD0_opsz48.png";
    statusEl.textContent = "";

    box.classList.add("disabled");
    box.classList.remove("hidden");
    return;
  }

  // ACTIVE STATE
  box.classList.remove("hidden", "disabled");

  nameEl.textContent = data.name || "Opponent";
  statusEl.textContent = data.status || "";

  const state2 = data.state;

  // detect inline SVG
  if (typeof state2 === "string" && state2.trim().startsWith("<svg")) {
    // remove image src safely
    img.removeAttribute("src");

    const p = document.createElement("p");
    p.className = "opponent-state";
    p.innerHTML = state2;

    img.insertAdjacentElement("afterend", p);
  } else {
    // normal image URL
    img.src = state2 || "";
  }
}

async function JoinMatch(id) {
  window.location.hash = `lang=${lang}`;
  var res = await warn_screen(`Join Game ${id}?`, "confirm"); // chnage later

  if (!getTranslation("_info.translated")) {
    {
      var transwarnshow = localStorage.getItem(
        btoa(`${getTranslation("_info.id")}_is_translated_warning`),
      );
      if (!transwarnshow) {
        transwarnshow = 0;
      }
      if (Clock.now() > transwarnshow) {
        show_translation_warn();
        localStorage.setItem(
          btoa(`${getTranslation("_info.id")}_is_translated_warning`),
          Clock.now() + 1000 * 60 * 60 * 24 * 27,
        );
      }
    }
  }
  if (res) {
    comp_and_send(
      socket,
      JSON.stringify({
        type: "joinSession",
        sessionId: id,
      }),
    );
  }
}

let translation_user_settings = {
  "menu.title": "Player Settings",
  "menu.close": "Close",
  "btn.name": "Change name",
  "btn.screenshot": "Screenshot",
  "btn.pfp": "Profile picture",
  locked: "This option is currently disabled",
  "screenshot.unavailable": "Screenshots are not available",
  "screenshot.fail": "Screenshot failed: %s",
  "pfp.header": "Choose profile picture",
  "pfp.default": "Default",
  "pfp.close": "Close",
  "pfp.empty": "No profile pictures available",
};
try {
  translation_user_settings = deepClone(getTranslation("ui_user_settings"));
} catch (e) {}

const TUS_DEFAULTS = {
  "btn.bugs": "Bug Reports",
  "bugs.header": "Bug Reports",
  "bugs.saved": "Saved on this device",
  "bugs.empty": "No saved reports on this device.",
  "bugs.check": "Check",
  "bugs.checking": "Checking…",
  "bugs.forget": "Forget",
  "bugs.forget_confirm": "Sure?",
  "bugs.add_header": "Add a report",
  "bugs.id": "Report ID",
  "bugs.pw": "Password",
  "bugs.submit": "Submit",
  "bugs.submit_report": "Submit bug report",
  "bugs.add_check": "Add & check",
  "bugs.bad_id":
    "The report ID has 12 characters (0-9, A-F), e.g. 697E-3D81-5B55.",
  "bugs.bad_pw": "Enter the report password.",
  "bugs.no_mirrors":
    "Could not find where answers are stored. Try again later.",
  "bugs.nothing": "No answer yet. Try again later.",
  "bugs.unreachable": "Could not reach the answer servers.",
  "bugs.state": "State",
  "bugs.accepted": "Accepted",
  "bugs.tags": "Tags",
  "bugs.yes": "yes",
  "bugs.no": "no",
  "bugs.unknown": "?",
  "bugs.message": "Message from the developers",
  "bugs.wrong": "The message could not be decrypted (wrong password?).",
  "bugs.warning":
    "Developers will NEVER ask you for passwords or private data. Real messages always mention your bug report ID.",
  "bugs.close": "Close",
  "bugs.unavailable": "Bug reports are not available.",
};

function tus(key, ...args) {
  const t = translation_user_settings?.[key] ?? TUS_DEFAULTS[key] ?? key;
  let i = 0;
  return String(t).replace(/%s/g, () => args[i++] ?? "");
}

const user_settings = {
  nameChange: false,
  pfpChange: true,
  screenshots: false,
  pfp: { me: null, op: null },
};

function pfp_source_return() {
  return "img/pfp/index.json";
}
let pfp_list = [];
let pfp_list_src = pfp_source_return();
const PFP_STORAGE_KEY = "gwent_pfp_id";

function allow_namechange(v = true) {
  user_settings.nameChange = !!v;
  refresh_user_menu();
  refresh_user_menu_button();
}
function allow_pfpchange(v = true) {
  user_settings.pfpChange = !!v;
  refresh_user_menu();
  refresh_user_menu_button();
}
function allow_screenshots(v = true) {
  user_settings.screenshots = !!v;
  refresh_user_menu();
  refresh_user_menu_button();
}

function player_ssettings_allow(name, pfp, screenshot) {
  allow_namechange(name);
  allow_pfpchange(pfp);
  allow_screenshots(screenshot);
}

(function inject_user_settings_css() {
  if (document.getElementById("user-settings-css")) return;
  const st = document.createElement("style");
  st.id = "user-settings-css";
  st.textContent = `
/* custom profile picture.
   Drawn on ::before so it can be a tiny bit bigger than .profile-img (the
   ring is painted after it and hides the overlap -> no gap between picture
   and ring). It stays centred on .profile-img, which is concentric with the
   ring's hole, so it can't overflow at the bottom.
   Tune: --pfp-grow (overlap per side, default 2%), --pfp-x / --pfp-y (nudge). */
.profile-img.profile-img-custom {
  background-image: none !important;
}
.profile-img.profile-img-custom::before {
  content: "";
  position: absolute;
  left: calc(-1 * var(--pfp-grow, 2%));
  top: calc(-1 * var(--pfp-grow, 2%));
  width: calc(100% + 2 * var(--pfp-grow, 2%));
  height: calc(100% + 2 * var(--pfp-grow, 2%));
  border-radius: 50%;
  background-image: var(--pfp-url);
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
  transform: translate(var(--pfp-x, 0%), var(--pfp-y, 0%));
  pointer-events: none;
}

/* ---- settings menu (classic rectangular buttons) ---- */
#user-settings-menu {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-family: Georgia, serif;
}
#user-settings-menu .us-btn {
  width: 100%;
  padding: 8px 18px;
  background: #7a5b2e;
  color: #f6edd8;
  border: 1px solid #4f3d22;
  border-radius: 4px;
  font-family: inherit;
  font-size: 16px;
  font-weight: bold;
  cursor: pointer;
}
#user-settings-menu .us-btn:hover:not(.us-locked) { background: #9b7539; }
#user-settings-menu .us-btn.us-locked {
  background: #8d8574;
  color: #c9c2b0;
  border-color: #6b6556;
  cursor: not-allowed;
}

/* ---- pfp picker ---- */
#us-pfp-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
  gap: 12px;
  max-height: 55vh;
  overflow-y: auto;
  padding: 4px;
}
#us-pfp-grid .us-pfp-item {
  display: flex; flex-direction: column; align-items: center; gap: 4px;
  cursor: pointer; font-size: 12px; text-align: center;
}
#us-pfp-grid .us-pfp-thumb {
  width: 72px; height: 72px; border-radius: 50%;
  border: 3px solid #6f5830;
  background-color: #cbbd9a;
  background-size: cover; background-position: center;
  transition: transform .12s ease;
}
#us-pfp-grid .us-pfp-item:hover .us-pfp-thumb { transform: scale(1.08); }
#us-pfp-grid .us-pfp-item.us-selected .us-pfp-thumb { border-color: #d4a017; box-shadow: 0 0 10px #d4a017; }

/* ---- bug reports ---- */
#us-bug-list { max-height: 38vh; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
.us-bug-row { border: 1px solid #6f5830; border-radius: 5px; padding: 8px 10px; background: rgba(255,255,255,.35); }
.us-bug-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.us-bug-id { font: bold 15px monospace; user-select: all; }
.us-bug-date { font-size: 12px; opacity: .7; flex: 1; min-width: 60px; }
.us-bug-sm { padding: 4px 10px; background: #7a5b2e; color: #f6edd8; border: 1px solid #4f3d22;
  border-radius: 4px; font: bold 13px Georgia, serif; cursor: pointer; }
.us-bug-sm:hover:not(:disabled) { background: #9b7539; }
.us-bug-sm:disabled { opacity: .6; cursor: default; }
.us-bug-out { margin-top: 6px; font-size: 13px; white-space: pre-wrap; word-break: break-word; }
.us-bug-msg { margin-top: 6px; padding: 6px 8px; background: rgba(0,0,0,.08); border-radius: 4px;
  font-size: 14px; white-space: pre-wrap; word-break: break-word; max-height: 28vh; overflow: auto; }
.us-bug-in { display: block; width: 100%; box-sizing: border-box; padding: 6px; margin-top: 3px;
  font: 14px monospace; background: #f6f0de; border: 1px solid #6f5830; border-radius: 4px; color: #2d2418; }
.us-bug-in.bad { outline: 2px solid #a33; }
.us-bug-label { display: block; margin-top: 8px; font-size: 13px; }
.us-bug-err { color: #a33; font-size: 12px; margin-top: 4px; }
`;
  document.head.appendChild(st);
})();

function safe_css_url(u) {
  u = String(u ?? "").trim();
  if (!u) return null;
  if (!/^(https?:\/\/|data:image\/|blob:|[\w\-./~%@+]+$)/i.test(u)) return null;
  return u.replace(
    /["'()\\\s]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"),
  );
}

async function load_pfp_list(src = pfp_list_src) {
  if (!src) return pfp_list;
  try {
    const r = await fetch(src, { cache: "no-cache" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const json = await r.json();
    if (!Array.isArray(json)) throw new Error("pfp list is not an array");
    pfp_list = json.filter(
      (p) => p && typeof p.id === "string" && typeof p.url === "string",
    );
  } catch (e) {
    console.warn("[PFP] could not load list", e);
  }
  return pfp_list;
}

// side: "me" | "op", id: id from pfp_list (null / unknown id = default)
// Returns true if the requested picture was applied (or default was requested).
function set_pfp(side, id, opts = {}) {
  if (side !== "me" && side !== "op") return false;
  const el = document.querySelector(`#stats-${side} .profile-img`);
  if (!el) return false;

  let pid = null,
    url = null;
  if (typeof id === "string" && id.startsWith("discord_icon!")) {
    const u = id.slice("discord_icon!".length);
    if (window.dcDuelAllowsIcon?.(u)) {
      url = safe_css_url(u);
      pid = id;
    }
  } else if (id != null) {
    const entry = pfp_list.find((p) => String(p.id) === String(id));
    url = entry ? safe_css_url(entry.url) : null;
    pid = entry ? String(entry.id) : null;
  }

  if (!url) {
    el.classList.remove("profile-img-custom");
    el.style.removeProperty("--pfp-url");
    user_settings.pfp[side] = null;
  } else {
    el.style.setProperty("--pfp-url", `url("${url}")`);
    el.classList.add("profile-img-custom");
    user_settings.pfp[side] = pid;
  }

  if (side === "me" && !opts.silent) {
    try {
      if (user_settings.pfp.me)
        localStorage.setItem(PFP_STORAGE_KEY, user_settings.pfp.me);
      else localStorage.removeItem(PFP_STORAGE_KEY);
    } catch {}
    send_my_pfp();
  }
  return id == null || !!url;
}

function send_my_pfp() {
  try {
    if (socket.readyState !== 1 || !isconnectedtosession) return;
    if (window.__dcDuel?.active) return;
    if (String(user_settings.pfp.me || "").startsWith("discord_icon!")) return;
    comp_and_send(
      socket,
      JSON.stringify({ type: "MyPfp", id: user_settings.pfp.me }),
    );
  } catch (e) {
    console.warn("[PFP] send failed", e);
  }
}

socket.addEventListener("message", async (event) => {
  let data;
  try {
    data = await recv_and_decomp(event);
  } catch {
    return;
  }
  if (!data || typeof data !== "object") return;
  switch (data.type) {
    case "MyPfp":
      if (window.__dcDuel?.active) break;
      set_pfp(
        "op",
        typeof data.id === "string" && data.id.length <= 64 ? data.id : null,
      );
      break;
    case "MyName":
      send_my_pfp();
      break;
    case "leaveSession":
      try {
        window.dcDuelClearBond?.();
      } catch (e) {}
      set_pfp("op", null);
      break;
  }
});
// [DUELS PATCH] a dropped socket can resume inside the reconnect grace period; in a duel the
// opponent picture must survive that. It is cleared when the session really ends
// (sessionUnready / leaveSession / cancel) by dcDuelClearBond().
socket.addEventListener("close", () => {
  if (window.__dcDuel?.active) return;
  set_pfp("op", null);
});

async function user_change_name() {
  if (!user_settings.nameChange) return;
  const n = await askForPlayerName();
  if (!n || n === "$$valexample$$") return;
  players.me = n;
  comp_and_send(socket, JSON.stringify({ type: "MyName", is: n }));
}

async function user_screenshot() {
  if (!user_settings.screenshots) return;
  if (!window.GwentScreenshot) {
    warn_screen(tus("screenshot.unavailable"));
    return;
  }
  try {
    await GwentScreenshot.download();
  } catch (e) {
    warn_screen(tus("screenshot.fail", e?.message || e));
  }
}

function open_pfp_picker() {
  if (!user_settings.pfpChange) return;

  const overlay = document.createElement("div");
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    background: "rgba(10, 8, 5, 0.75)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: "99999",
    backdropFilter: "blur(2px)",
  });

  const box = document.createElement("div");
  Object.assign(box.style, {
    width: "520px",
    maxWidth: "90vw",
    background: "linear-gradient(#efe7d3, #ddd0b3)",
    border: "2px solid #6f5830",
    borderRadius: "8px",
    boxShadow: "0 10px 30px rgba(0,0,0,.55)",
    color: "#2d2418",
    fontFamily: "Georgia, serif",
    overflow: "hidden",
  });
  box.classList.add("allow-click");

  const header = document.createElement("div");
  header.textContent = tus("pfp.header");
  Object.assign(header.style, {
    padding: "10px 16px",
    background: "#6f5830",
    color: "#f4e7c3",
    fontSize: "18px",
    fontWeight: "bold",
    textAlign: "center",
    borderBottom: "1px solid #4f3d22",
  });

  const content = document.createElement("div");
  content.style.padding = "20px";

  const grid = document.createElement("div");
  grid.id = "us-pfp-grid";

  const close = () => {
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  };
  const onKey = (e) => e.key === "Escape" && close();

  function addItem(id, name, url) {
    const item = document.createElement("div");
    item.className = "us-pfp-item";
    if ((user_settings.pfp.me ?? null) === id)
      item.classList.add("us-selected");
    const thumb = document.createElement("div");
    thumb.className = "us-pfp-thumb";
    const safe = url ? safe_css_url(url) : "img/icons/profile.png";
    if (safe) thumb.style.backgroundImage = `url("${safe}")`;
    const label = document.createElement("span");
    label.textContent = name; // display name only, never the id
    item.title = name;
    item.append(thumb, label);
    item.onclick = () => {
      set_pfp("me", id);
      close();
    };
    grid.appendChild(item);
  }

  addItem(null, tus("pfp.default"), null);
  if (!pfp_list.length) {
    const empty = document.createElement("div");
    empty.textContent = tus("pfp.empty");
    empty.style.cssText = "grid-column:1/-1;text-align:center;opacity:.7";
    grid.appendChild(empty);
  }
  pfp_list.forEach((p) =>
    console.log(
      "PFP items",
      p,
      addItem(
        String(p.id),
        typeof p.name === "string" && p.name.trim()
          ? p.name.trim()
          : tus("pfp.unnamed"),
        p.url,
      ),
    ),
  );

  const btnRow = document.createElement("div");
  btnRow.style.cssText = "display:flex;justify-content:center;margin-top:18px";
  const closeBtn = document.createElement("button");
  closeBtn.textContent = tus("pfp.close");
  Object.assign(closeBtn.style, {
    minWidth: "90px",
    padding: "8px 18px",
    background: "#7a5b2e",
    color: "#f6edd8",
    border: "1px solid #4f3d22",
    borderRadius: "4px",
    fontSize: "16px",
    fontWeight: "bold",
    cursor: "pointer",
  });
  closeBtn.onmouseenter = () => (closeBtn.style.background = "#9b7539");
  closeBtn.onmouseleave = () => (closeBtn.style.background = "#7a5b2e");
  closeBtn.onclick = close;
  btnRow.appendChild(closeBtn);

  overlay.addEventListener("mousedown", (e) => e.target === overlay && close());
  document.addEventListener("keydown", onKey);

  content.append(grid, btnRow);
  box.append(header, content);
  overlay.append(box);
  document.body.append(overlay);
}

function bug_reports_api() {
  const ec = window.ErrorCatcher;
  return ec &&
    typeof ec.savedReports === "function" &&
    typeof ec.checkReport === "function" &&
    typeof ec.forgetReport === "function" &&
    typeof ec.addReport === "function"
    ? ec
    : null;
}

function open_bug_reports() {
  const ec = bug_reports_api();
  if (!ec) {
    warn_screen(tus("bugs.unavailable"));
    return;
  }

  const overlay = document.createElement("div");
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    background: "rgba(10, 8, 5, 0.75)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: "99999",
    backdropFilter: "blur(2px)",
  });
  const box = document.createElement("div");
  Object.assign(box.style, {
    width: "520px",
    maxWidth: "92vw",
    maxHeight: "92vh",
    display: "flex",
    flexDirection: "column",
    background: "linear-gradient(#efe7d3, #ddd0b3)",
    border: "2px solid #6f5830",
    borderRadius: "8px",
    boxShadow: "0 10px 30px rgba(0,0,0,.55)",
    color: "#2d2418",
    fontFamily: "Georgia, serif",
    overflow: "hidden",
  });
  box.classList.add("allow-click");

  const header = document.createElement("div");
  header.textContent = tus("bugs.header");
  Object.assign(header.style, {
    padding: "10px 16px",
    background: "#6f5830",
    color: "#f4e7c3",
    fontSize: "18px",
    fontWeight: "bold",
    textAlign: "center",
    borderBottom: "1px solid #4f3d22",
  });

  const content = document.createElement("div");
  Object.assign(content.style, { padding: "16px 20px", overflowY: "auto" });

  const close = () => {
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  };
  const onKey = (e) => e.key === "Escape" && close();

  const pretty = (id) => String(id).replace(/^(.{4})(.{4})(.{4})$/, "$1-$2-$3");
  const mk = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text; // always textContent: developer messages are shown as plain text
    return el;
  };

  // ----- saved list -----
  const savedTitle = mk("b", "", tus("bugs.saved"));
  const list = mk("div", "");
  list.id = "us-bug-list";
  const rowChecks = {}; // id -> function that checks that row

  function showResult(out, msgEl, res) {
    out.textContent = "";
    msgEl.textContent = "";
    msgEl.hidden = true;
    if (!res.found) {
      out.textContent = tus(res.nothing ? "bugs.nothing" : "bugs.unreachable");
      return;
    }
    const st = res.status || {};
    const acc =
      st.accepted === true
        ? tus("bugs.yes")
        : st.accepted === false
          ? tus("bugs.no")
          : tus("bugs.unknown");
    const lines = [
      tus("bugs.state") + ": " + (st.state ?? "?"),
      tus("bugs.accepted") + ": " + acc,
      tus("bugs.tags") +
        ": " +
        ((Array.isArray(st.tags) ? st.tags : []).join(", ") || "-"),
    ];
    if (st.decryptFailed) lines.push(tus("bugs.wrong"));
    out.textContent = lines.join("\n");
    if (res.message) {
      msgEl.textContent = tus("bugs.message") + ":\n" + res.message;
      msgEl.hidden = false;
    }
  }

  function renderList() {
    list.textContent = "";
    for (const k of Object.keys(rowChecks)) delete rowChecks[k];
    const items = ec.savedReports();
    if (!items.length) {
      const empty = mk("div", "", tus("bugs.empty"));
      empty.style.cssText = "text-align:center;opacity:.7;padding:8px";
      list.append(empty);
      return;
    }
    items.forEach((entry) => {
      const row = mk("div", "us-bug-row");
      const head = mk("div", "us-bug-head");
      const when = entry.created ? new Date(entry.created) : null;
      const date = mk(
        "span",
        "us-bug-date",
        when && !isNaN(when) ? when.toLocaleString() : "",
      );
      const checkBtn = mk("button", "us-bug-sm", tus("bugs.check"));
      const forgetBtn = mk("button", "us-bug-sm", tus("bugs.forget"));
      checkBtn.type = forgetBtn.type = "button";
      head.append(
        mk("span", "us-bug-id", pretty(entry.id)),
        date,
        checkBtn,
        forgetBtn,
      );
      const out = mk("div", "us-bug-out");
      const msgEl = mk("div", "us-bug-msg");
      msgEl.hidden = true;
      row.append(head, out, msgEl);
      list.append(row);

      const check = async () => {
        checkBtn.disabled = true;
        checkBtn.textContent = tus("bugs.checking");
        try {
          showResult(out, msgEl, await ec.checkReport(entry));
        } catch (e) {
          out.textContent = tus("bugs.unreachable");
        } finally {
          checkBtn.disabled = false;
          checkBtn.textContent = tus("bugs.check");
        }
      };
      rowChecks[entry.id] = check;
      checkBtn.onclick = check;

      // two clicks to forget (no confirm() dialog)
      forgetBtn.onclick = () => {
        if (!forgetBtn.dataset.arm) {
          forgetBtn.dataset.arm = "1";
          forgetBtn.textContent = tus("bugs.forget_confirm");
          setTimeout(() => {
            if (!forgetBtn.isConnected) return;
            delete forgetBtn.dataset.arm;
            forgetBtn.textContent = tus("bugs.forget");
          }, 3000);
          return;
        }
        ec.forgetReport(entry.id);
        renderList();
      };
    });
  }

  // ----- add a report by id + password -----
  const addTitle = mk("b", "", tus("bugs.add_header"));
  addTitle.style.cssText = "display:block;margin-top:16px";
  const idLabel = mk("label", "us-bug-label", tus("bugs.id"));
  const idIn = mk("input", "us-bug-in");
  idIn.type = "text";
  idIn.maxLength = 14;
  idIn.placeholder = "XXXX-XXXX-XXXX";
  idIn.autocomplete = "off";
  idIn.spellcheck = false;
  idLabel.append(idIn);
  const pwLabel = mk("label", "us-bug-label", tus("bugs.pw"));
  const pwIn = mk("input", "us-bug-in");
  pwIn.type = "text";
  pwIn.maxLength = 40;
  pwIn.placeholder = "XXXX-XXXX-XXXX-XXXX-XXXX";
  pwIn.autocomplete = "off";
  pwIn.spellcheck = false;
  pwLabel.append(pwIn);
  const err = mk("div", "us-bug-err");
  err.hidden = true;
  const submit = mk("button", "us-bug-sm", tus("bugs.add_check"));
  submit.type = "button";
  submit.style.cssText = "margin-top:10px;padding:7px 18px;font-size:15px";

  const showErr = (key, el) => {
    idIn.classList.toggle("bad", el === idIn);
    pwIn.classList.toggle("bad", el === pwIn);
    err.textContent = key ? tus(key) : "";
    err.hidden = !key;
    if (el) el.focus();
  };
  const submitReport = async () => {
    showErr(null);
    const id = idIn.value.replace(/[\s-]/g, "").toUpperCase();
    if (!/^[0-9A-F]{12}$/.test(id)) return showErr("bugs.bad_id", idIn);
    if (!pwIn.value.replace(/[\s-]/g, "")) return showErr("bugs.bad_pw", pwIn);
    submit.disabled = true;
    try {
      const entry = await ec.addReport(id, pwIn.value);
      idIn.value = pwIn.value = "";
      renderList();
      rowChecks[entry.id]?.(); // look for the answer right away
    } catch (e) {
      const code = e && e.code;
      if (code === "bad_id") showErr("bugs.bad_id", idIn);
      else if (code === "bad_pw") showErr("bugs.bad_pw", pwIn);
      else showErr("bugs.no_mirrors");
    } finally {
      submit.disabled = false;
    }
  };
  submit.onclick = submitReport;
  [idIn, pwIn].forEach((el) =>
    el.addEventListener("keydown", (e) => e.key === "Enter" && submitReport()),
  );

  const warn = mk("div", "", tus("bugs.warning"));
  warn.style.cssText =
    "margin-top:14px;padding:8px;border:1px solid #a33;border-radius:5px;background:rgba(170,51,51,.1);font-size:13px";

  const btnRow = mk("div", "");
  btnRow.style.cssText = "display:flex;justify-content:center;margin-top:16px";
  const closeBtn = mk("button", "", tus("bugs.close"));
  Object.assign(closeBtn.style, {
    minWidth: "90px",
    padding: "8px 18px",
    background: "#7a5b2e",
    color: "#f6edd8",
    border: "1px solid #4f3d22",
    borderRadius: "4px",
    fontSize: "16px",
    fontWeight: "bold",
    cursor: "pointer",
  });
  closeBtn.onmouseenter = () => (closeBtn.style.background = "#9b7539");
  closeBtn.onmouseleave = () => (closeBtn.style.background = "#7a5b2e");
  closeBtn.onclick = close;
  btnRow.append(closeBtn);

  overlay.addEventListener("mousedown", (e) => e.target === overlay && close());
  document.addEventListener("keydown", onKey);

  // ----- submit a new bug report -----
  const newReportBtn = mk("button", "us-bug-sm", tus("bugs.submit_report"));
  newReportBtn.type = "button";
  newReportBtn.style.cssText =
    "display:block;width:100%;margin-bottom:16px;padding:9px 18px;font-size:16px;font-weight:bold";
  newReportBtn.onclick = () => {
    if (typeof ec.submitCustomBugReport !== "function") {
      warn_screen(tus("bugs.unavailable"));
      return;
    }
    close(); // let the report form appear above, not under, this menu
    try {
      Promise.resolve(ec.submitCustomBugReport()).catch((e) =>
        console.error("submitCustomBugReport failed", e),
      );
    } catch (e) {
      console.error("submitCustomBugReport failed", e);
    }
  };

  content.append(
    newReportBtn,
    savedTitle,
    list,
    addTitle,
    idLabel,
    pwLabel,
    err,
    submit,
    warn,
    btnRow,
  );
  box.append(header, content);
  overlay.append(box);
  document.body.append(overlay);
  renderList();
}

let user_menu_el = null;

const USER_MENU_ITEMS = [
  {
    id: "name",
    key: "btn.name",
    enabled: () => user_settings.nameChange,
    run: () => user_change_name(),
  },
  {
    id: "screenshot",
    key: "btn.screenshot",
    enabled: () => user_settings.screenshots,
    run: () => user_screenshot(),
  },
  {
    id: "pfp",
    key: "btn.pfp",
    enabled: () => user_settings.pfpChange,
    run: () => open_pfp_picker(),
  },
  {
    id: "bugs",
    key: "btn.bugs",
    enabled: () => true, // always available
    run: () => open_bug_reports(),
  },
];

function onUserMenuKey(e) {
  if (e.key === "Escape") close_user_menu();
}

function close_user_menu() {
  if (!user_menu_el) return;
  user_menu_el.remove();
  user_menu_el = null;
  document.removeEventListener("keydown", onUserMenuKey);
}

function open_user_menu() {
  close_user_menu();

  const overlay = document.createElement("div");
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    background: "rgba(10, 8, 5, 0.75)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: "99999",
    backdropFilter: "blur(2px)",
  });

  const box = document.createElement("div");
  Object.assign(box.style, {
    width: "420px",
    maxWidth: "90vw",
    background: "linear-gradient(#efe7d3, #ddd0b3)",
    border: "2px solid #6f5830",
    borderRadius: "8px",
    boxShadow: "0 10px 30px rgba(0,0,0,.55)",
    color: "#2d2418",
    fontFamily: "Georgia, serif",
    overflow: "hidden",
  });
  box.classList.add("allow-click");

  const header = document.createElement("div");
  header.textContent = tus("menu.title");
  Object.assign(header.style, {
    padding: "10px 16px",
    background: "#6f5830",
    color: "#f4e7c3",
    fontSize: "18px",
    fontWeight: "bold",
    textAlign: "center",
    borderBottom: "1px solid #4f3d22",
  });

  const content = document.createElement("div");
  Object.assign(content.style, { padding: "24px", textAlign: "center" });

  // the triangle
  const tri = document.createElement("div");
  tri.id = "user-settings-menu";
  USER_MENU_ITEMS.forEach((it) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.id = it.id;
    b.className = "us-btn";
    b.textContent = tus(it.key);
    b.onclick = () => {
      if (!it.enabled()) return;
      close_user_menu();
      it.run();
    };
    tri.appendChild(b);
  });

  const buttons = document.createElement("div");
  Object.assign(buttons.style, {
    display: "flex",
    justifyContent: "center",
    marginTop: "22px",
  });
  const closeBtn = document.createElement("button");
  closeBtn.textContent = tus("menu.close");
  Object.assign(closeBtn.style, {
    minWidth: "90px",
    padding: "8px 18px",
    background: "#7a5b2e",
    color: "#f6edd8",
    border: "1px solid #4f3d22",
    borderRadius: "4px",
    fontSize: "16px",
    fontWeight: "bold",
    cursor: "pointer",
  });
  closeBtn.onmouseenter = () => (closeBtn.style.background = "#9b7539");
  closeBtn.onmouseleave = () => (closeBtn.style.background = "#7a5b2e");
  closeBtn.onclick = close_user_menu;
  buttons.appendChild(closeBtn);

  overlay.addEventListener(
    "mousedown",
    (e) => e.target === overlay && close_user_menu(),
  );
  document.addEventListener("keydown", onUserMenuKey);

  const replayBtn = document.createElement("button");
  replayBtn.type = "button";
  replayBtn.className = "us-btn";
  const label = getTranslation("ui.replay.last_session_replay");
  replayBtn.textContent =
    label && label !== "ui.replay.last_session_replay"
      ? label
      : "Last session replay";
  replayBtn.onclick = () => {
    close_user_menu();
    window.GwentReplay?.open();
  };

  tri.append(replayBtn);
  content.append(tri, buttons);
  box.append(header, content);
  overlay.append(box);
  document.body.append(overlay);
  user_menu_el = overlay;
  refresh_user_menu();
  closeBtn.focus();
}

function any_user_setting_enabled() {
  return USER_MENU_ITEMS.some((it) => it.enabled());
}

function refresh_user_menu_button() {
  const btn = document.getElementById("user_menu");
  if (!btn) return;
  const on = any_user_setting_enabled();
  btn.classList.toggle("disabled", !on);
  if (!on) close_user_menu();
}

function refresh_user_menu() {
  if (!user_menu_el) return;
  USER_MENU_ITEMS.forEach((it) => {
    const b = user_menu_el.querySelector(`[data-id="${it.id}"]`);
    if (!b) return;
    const locked = !it.enabled();
    b.classList.toggle("us-locked", locked);
    // hover tooltip (native) only while locked
    if (locked) b.title = tus("locked");
    else b.removeAttribute("title");
  });
}

(function init_user_settings() {
  refresh_user_menu_button();
  const btn = document.getElementById("user_menu");
  if (btn) {
    btn.addEventListener("click", () => {
      if (any_user_setting_enabled()) open_user_menu();
    });
  }
  load_pfp_list().then(() => {
    try {
      const saved = localStorage.getItem(PFP_STORAGE_KEY);
      if (saved) set_pfp("me", saved, { silent: true });
    } catch {}
  });
})();
