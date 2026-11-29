"use strict";

// const { json } = require("express");
const chatBtn2 = document.getElementById("chat-toggle");
const menuBtn2 = document.getElementById("top-menu-btn");

const overlay2 = document.getElementById("chat-overlay");
const closeBtn2 = document.getElementById("chat-close");

const input2 = document.getElementById("chat-input");
const sendBtn2 = document.getElementById("chat-send");

const log = document.getElementById("chat-log");
const message_recived_sound = true;

let chat_dis = 0;
document.getElementById("chat-toggle").disabled = true;
let unreadCount = 0;
let fullcahturl = null;
const isLocalhost_chat =
  host.startsWith("localhost") ||
  host.startsWith("127.0.0.1") ||
  host.startsWith("[::1]");

const isElectronLauncher_chat = isLocalhost_chat && location.port === "1111";

const api_url_msg = isElectronLauncher_chat
  ? domain_raw
  : isLocalhost_chat
    ? "localhost:8081"
    : domain_raw;
const api_url_msg_mode = isElectronLauncher_chat
  ? "aHR0cHM="
  : isLocalhost_chat
    ? "aHR0cA=="
    : "aHR0cHM=";
console.log("[CHAT], api url:", api_url_msg);
chatBtn2.onclick = () => {
  overlay2.classList.toggle("hidden");

  if (!overlay2.classList.contains("hidden")) {
    clearUnread();
  }
};

closeBtn2.onclick = () => {
  overlay2.classList.add("hidden");
};

sendBtn2.onclick = sendChatMessage;

input2.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    sendChatMessage();
  }
});

fullcahturl = `${atob(api_url_msg_mode)}://${api_url_msg}/api/message`;
console.log(
  "[CHAT]",
  ` ${fullcahturl}`,
  ` ${atob(api_url_msg_mode)}://${api_url_msg}/api/message`,
);
const CHAT_MUTE_STORAGE_KEY = "gw_cv_2";
const chatInputPlaceholder = input2.placeholder;
let chatMuteTimer = null;

function chatMuteSig(n) {
  const s = `gw:${n}`;
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function loadChatMute() {
  try {
    const raw = localStorage.getItem(CHAT_MUTE_STORAGE_KEY);
    if (!raw) return 0;
    const [n, sig] = atob(raw).split(".");
    const until = Number(n);
    return Number.isFinite(until) && sig === chatMuteSig(until) ? until : 0;
  } catch (e) {
    return 0;
  }
}

function saveChatMute(until) {
  try {
    if (!until) localStorage.removeItem(CHAT_MUTE_STORAGE_KEY);
    else
      localStorage.setItem(
        CHAT_MUTE_STORAGE_KEY,
        btoa(`${until}.${chatMuteSig(until)}`),
      );
  } catch (e) {}
}

let chatMuteUntil = loadChatMute();
if (chatMuteUntil <= Date.now()) {
  chatMuteUntil = 0;
  saveChatMute(0);
}

function chatMuteLeftMs() {
  return Math.max(0, chatMuteUntil - Date.now());
}

function formatChatMute(ms) {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function refreshChatMuteUI() {
  const left = chatMuteLeftMs();
  if (left > 0) {
    input2.disabled = true;
    sendBtn2.disabled = true;
    input2.placeholder = `Muted: ${formatChatMute(left)}`;
    return;
  }

  // mute is over
  clearInterval(chatMuteTimer);
  chatMuteTimer = null;
  input2.disabled = false;
  sendBtn2.disabled = false;
  input2.placeholder = chatInputPlaceholder;
  if (chatMuteUntil) {
    chatMuteUntil = 0;
    saveChatMute(0);
    addMessage("system", "You can chat again.");
  }
}

function startChatMute(untilMs) {
  chatMuteUntil = untilMs;
  saveChatMute(untilMs);
  refreshChatMuteUI();
  if (!chatMuteTimer) chatMuteTimer = setInterval(refreshChatMuteUI, 1000);
}

// 403 { moderated: true, action: "warn" | "block" | "mute", message, secondsLeft, until }
// = the server refused the message because of the word filter (or because we are muted).
function handleChatModerated(data) {
  const action = data?.action;

  if (action === "mute") {
    const until =
      Number(data.secondsLeft) > 0
        ? Date.now() + Number(data.secondsLeft) * 1000
        : Number(data.until) || 0;
    if (until > Date.now()) startChatMute(until);
    input2.value = ""; // do not keep the offending text around
  }
  // warn / block: the text stays in the input so it can be edited and sent again

  const fallback = {
    mute: "You are muted.",
    block:
      "Your message was blocked: it contains language that is not allowed.",
    warn: "Your message was not sent: it contains a word that is not allowed.",
  };
  addMessage(
    "system",
    data?.message || fallback[action] || "Your message was not sent.",
  );
}

// Shared by sendChatMessage / sendChatMessageStrig. Returns true when the message was sent.
async function chatPost(text, notify) {
  const muteLeft = chatMuteLeftMs();
  if (muteLeft > 0) {
    if (notify) {
      addMessage("system", `You are muted for ${formatChatMute(muteLeft)}.`);
    }
    return false;
  }

  try {
    const res = await fetch(
      `${atob(api_url_msg_mode)}://${api_url_msg}/api/message`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          session_id: ThisSessionId,
          player_id: current_op.me_id,
          type: "chat",
          message: text,
        }),
      },
    );

    // Try to parse response (even for errors)
    const data = await res.json().catch(() => null);

    // word filter / mute: not an error, nothing to alert about
    if (res.status === 403 && data?.moderated) {
      console.warn("[CHAT] moderated:", data);
      handleChatModerated(data);
      return false;
    }

    // 429: sending too fast (server allows 1 message per second), keep the text and let them retry
    if (res.status === 429) {
      if (notify) {
        addMessage(
          "system",
          data?.error || "You're sending messages too fast, slow down.",
        );
      }
      return false;
    }

    if (!res.ok) {
      console.error("Message send failed:", res.status, data);

      alert(
        "Send failed:\n" +
          JSON.stringify(
            {
              status: res.status,
              response: data,
            },
            null,
            2,
          ),
      );

      return false;
    }
    console.log(`[CHAT] response, ${JSON.stringify(data)}`);
    addMessage("me", data?.sent?.message);
    input2.value = "";
    // word filter "warn": the message went out, but the server still warns the sender
    if (data?.warning) addMessage("system", data.warning);
    return true;
  } catch (err) {
    console.error("Network error:", err);

    alert(
      "Network error:\n" +
        JSON.stringify(
          {
            message: err?.message,
            stack: err?.stack,
          },
          null,
          2,
        ),
    );
    return false;
  }
}

async function sendChatMessage() {
  if (!isconnectedtosession) return;
  const text = input2.value.trim();
  if (!text) return;
  if (!current_op) {
    alert("Cant send messsage while in empty session");
    return;
  }

  await chatPost(text, true);
}

async function sendChatMessageStrig(atext) {
  if (!isconnectedtosession) return;
  const text = atext;
  if (!text) return;
  if (!current_op) {
    // alert("Cant send messsage while in empty session");
    return;
  }

  await chatPost(text, false);
}

function addMessage(type, text) {
  console.log("[CHAT] NEW MESSAGE", type, text);
  let parse_type = type;
  const div = document.createElement("div");

  div.className = `chat-line chat-${type}`;
  if (parse_type === "me") {
    parse_type = players.me;
  } else if (parse_type === "op") {
    parse_type = players.op;
    if (message_recived_sound) {
      tocar("tf2/msg/Chat_display_text", false);
    }
  } else if (parse_type === "system") {
    parse_type = players.sys;
    if (message_recived_sound) {
      // tocar("tf2/msg/Chat_display_text", false); // no sound effect for system so players can focus
    }
  }
  if (parse_type === "$$valexample$$") {
    if (type === "me") {
      parse_type = deepClone(
        player_me?.name ??
          getUiStrngDefinesJS("players.me") ??
          getUiStrngDefinesJS("players.me"),
      );
    } else {
      parse_type = deepClone(
        player_op?.name ?? getUiStrngDefinesJS("players.op"),
      );
    }
  }
  div.textContent = `${parse_type}: ${text}`;

  log.appendChild(div);

  log.scrollTop = log.scrollHeight;

  if (overlay2.classList.contains("hidden")) {
    setUnread();
  }
}

function setUnread() {
  unreadCount++;

  menuBtn2.classList.add("chat-alert");
  menuBtn2.textContent = `(${unreadCount}!)☰`;

  chatBtn2.textContent = `Chat (${unreadCount}!)`;
}

function clearUnread() {
  unreadCount = 0;

  menuBtn2.classList.remove("chat-alert");
  menuBtn2.textContent = `☰`;

  chatBtn2.textContent = "Chat";
}

function disableChat() {
  if (chat_dis === 0) {
    chat_dis = 1;
    document.getElementById("chat-toggle").disabled = false;
  } else {
    chat_dis = 0;
    overlay2.classList.add("hidden");
    document.getElementById("chat-toggle").disabled = true;
    clearUnread();
  }
}
// still muted from before a refresh: lock the input again
if (chatMuteLeftMs() > 0) startChatMute(chatMuteUntil);
console.log("[CHAT] Chat loaded");
