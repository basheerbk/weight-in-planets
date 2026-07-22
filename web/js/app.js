const WORLD_META = [
  { id: "mercury", name: "Mercury", g: 0.378 },
  { id: "venus", name: "Venus", g: 0.907 },
  { id: "earth", name: "Earth", g: 1.0 },
  { id: "moon", name: "Moon", g: 0.166 },
  { id: "mars", name: "Mars", g: 0.377 },
  { id: "jupiter", name: "Jupiter", g: 2.53 },
  { id: "saturn", name: "Saturn", g: 1.065 },
  { id: "uranus", name: "Uranus", g: 0.886 },
  { id: "neptune", name: "Neptune", g: 1.14 },
  { id: "pluto", name: "Pluto", g: 0.063 },
];

const NOISE_FLOOR_G = 5;
const BAUD = 115200;

const connectBtn = document.getElementById("connectBtn");
const tareBtn = document.getElementById("tareBtn");
const calBtn = document.getElementById("calBtn");
const statusEl = document.getElementById("status");
const earthWeight = document.getElementById("earthWeight");
const hint = document.getElementById("hint");
const worldGrid = document.getElementById("worldGrid");

const calModal = document.getElementById("calModal");
const calKg = document.getElementById("calKg");
const calMsg = document.getElementById("calMsg");
const calNext = document.getElementById("calNext");
const calCancel = document.getElementById("calCancel");

let port = null;
let reader = null;
let writer = null;
let readAbort = null;
let connected = false;
let displayedKg = null;
let lineBuffer = "";
let calOpen = false;
let calWait = null;

function supportsWebSerial() {
  return "serial" in navigator;
}

function formatKg(kg) {
  if (kg == null || Number.isNaN(kg)) return "—";
  if (kg < 1) return `${(kg * 1000).toFixed(0)} g`;
  return `${kg.toFixed(2)} kg`;
}

function buildGrid() {
  worldGrid.innerHTML = "";
  WORLD_META.forEach((w, i) => {
    const extra =
      w.id === "moon" ? " moon" : w.id === "earth" ? " earth" : "";
    const card = document.createElement("article");
    card.className = `world${extra}`;
    card.style.animationDelay = `${i * 0.04}s`;
    card.innerHTML = `
      <img src="planets/${w.id}.png" alt="${w.name}" style="--delay:${(i % 5) * 0.35}s" />
      <h3>${w.name}</h3>
      <p class="g-label">${w.g.toFixed(3)} × Earth g</p>
      <p class="kg" data-id="${w.id}">—</p>
    `;
    worldGrid.appendChild(card);
  });
}

function setStatus(online, text) {
  statusEl.textContent = text;
  statusEl.classList.toggle("online", online);
  statusEl.classList.toggle("offline", !online);
}

function animateHero(kg) {
  if (displayedKg == null || Math.abs((displayedKg ?? 0) - (kg ?? 0)) < 0.001) {
    earthWeight.textContent = formatKg(kg);
    displayedKg = kg;
    return;
  }
  earthWeight.style.opacity = "0.35";
  requestAnimationFrame(() => {
    earthWeight.textContent = formatKg(kg);
    earthWeight.style.opacity = "1";
    displayedKg = kg;
  });
}

function clearWeights() {
  animateHero(null);
  WORLD_META.forEach((w) => {
    const el = worldGrid.querySelector(`[data-id="${w.id}"]`);
    if (el) el.textContent = "—";
  });
}

function applyEarthGrams(grams) {
  if (calOpen) return;
  const empty = Math.abs(grams) < NOISE_FLOOR_G;
  if (empty) {
    hint.textContent = "Empty — step on or Tare";
    clearWeights();
    return;
  }
  hint.textContent = "Live from load cells";
  const earthKg = grams / 1000;
  animateHero(earthKg);
  WORLD_META.forEach((w) => {
    const el = worldGrid.querySelector(`[data-id="${w.id}"]`);
    if (el) el.textContent = formatKg((grams * w.g) / 1000);
  });
}

function setCalMsg(text, isError = false) {
  calMsg.textContent = text || "";
  calMsg.classList.toggle("error", !!isError);
}

function openCalModal() {
  calOpen = true;
  calKg.value = "";
  setCalMsg(
    displayedKg != null
      ? `Scale currently shows about ${formatKg(displayedKg)}`
      : "Stand on the scale first so it has a reading"
  );
  calModal.hidden = false;
  calKg.focus();
}

function closeCalModal() {
  calOpen = false;
  calWait = null;
  calModal.hidden = true;
  setCalMsg("");
  if (connected) hint.textContent = "Live from load cells";
}

async function sendLine(text) {
  if (!writer) throw new Error("Not connected");
  await writer.write(new TextEncoder().encode(`${text}\n`));
}

function waitForPrefix(prefix, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (calWait) {
        calWait = null;
        reject(new Error("Timeout — upload the latest firmware first"));
      }
    }, timeoutMs);
    calWait = {
      prefix,
      resolve: (line) => {
        clearTimeout(timer);
        calWait = null;
        resolve(line);
      },
      reject: (err) => {
        clearTimeout(timer);
        calWait = null;
        reject(err);
      },
    };
  });
}

function handleLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;

  if (calWait) {
    if (trimmed.startsWith(calWait.prefix)) {
      calWait.resolve(trimmed);
      return;
    }
    if (trimmed.startsWith("CAL_ERR")) {
      calWait.reject(new Error(trimmed));
      return;
    }
  }

  if (trimmed.startsWith("FIX_OK,")) {
    const parts = trimmed.split(",");
    const check = parseFloat(parts[2]);
    hint.textContent = `Fixed · now ${formatKg(check / 1000)}`;
    return;
  }

  if (trimmed.includes("Empty") && !calOpen) {
    applyEarthGrams(0);
    return;
  }
  if (!trimmed.startsWith("WEIGHT_G,")) return;
  const grams = parseFloat(trimmed.split(",")[1]);
  if (Number.isNaN(grams)) return;
  applyEarthGrams(grams);
}

function setConnected(isOn) {
  connected = isOn;
  connectBtn.textContent = isOn ? "Disconnect" : "Connect";
  tareBtn.disabled = !isOn;
  calBtn.disabled = !isOn;
  setStatus(isOn, isOn ? "Live" : "Offline");
  if (!isOn) {
    closeCalModal();
    hint.textContent = supportsWebSerial()
      ? "Chrome/Edge · plug in ESP8266 · connect"
      : "Web Serial needs Chrome or Edge on desktop.";
    clearWeights();
  }
}

async function disconnect() {
  readAbort?.abort();
  readAbort = null;
  try {
    await reader?.cancel();
  } catch (_) {}
  reader = null;
  try {
    await writer?.close();
  } catch (_) {}
  writer = null;
  try {
    await port?.close();
  } catch (_) {}
  port = null;
  lineBuffer = "";
  setConnected(false);
}

async function readLoop() {
  const decoder = new TextDecoderStream();
  readAbort = new AbortController();
  const inputDone = port.readable.pipeTo(decoder.writable, {
    signal: readAbort.signal,
  });
  reader = decoder.readable.getReader();

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      lineBuffer += value;
      const lines = lineBuffer.split(/\r?\n/);
      lineBuffer = lines.pop() ?? "";
      lines.forEach(handleLine);
    }
  } catch (err) {
    if (err.name !== "AbortError") {
      hint.textContent = err.message || "Serial read error";
    }
  } finally {
    try {
      reader.releaseLock();
    } catch (_) {}
    try {
      await inputDone;
    } catch (_) {}
  }
}

async function connect() {
  if (!supportsWebSerial()) {
    hint.textContent = "Use Chrome or Edge on a desktop (Web Serial required).";
    return;
  }
  try {
    port = await navigator.serial.requestPort();
    await port.open({ baudRate: BAUD });
    writer = port.writable.getWriter();
    setConnected(true);
    hint.textContent = "Connected. If weight is wrong, tap Calibrate.";
    readLoop().then(() => {
      if (connected) disconnect();
    });
  } catch (err) {
    if (err.name === "NotFoundError") {
      hint.textContent = "No port selected.";
      return;
    }
    hint.textContent = err.message || "Could not open serial port.";
    await disconnect();
  }
}

async function toggleConnect() {
  if (connected) await disconnect();
  else await connect();
}

async function tare() {
  try {
    await sendLine("TARE");
    hint.textContent = "Tared";
  } catch (err) {
    hint.textContent = err.message;
  }
}

async function onCalNext() {
  if (!writer) return;
  const kg = parseFloat(calKg.value);
  if (!kg || kg <= 0 || kg > 300) {
    setCalMsg("Enter your real weight in kg (e.g. 75)", true);
    return;
  }

  const grams = Math.round(kg * 1000);
  calNext.disabled = true;
  setCalMsg(`Setting scale to ${kg} kg… stay still`);

  try {
    await sendLine(`FIX,${grams}`);
    const ok = await waitForPrefix("FIX_OK,", 15000);
    const parts = ok.split(",");
    const checkKg = parseFloat(parts[2]) / 1000;
    const wasKg = parseFloat(parts[4]) / 1000;
    setCalMsg(
      `Done · was ~${wasKg.toFixed(1)} kg → now ${checkKg.toFixed(2)} kg`
    );
    hint.textContent = `Calibrated to ${checkKg.toFixed(2)} kg`;
    animateHero(checkKg);
    setTimeout(() => closeCalModal(), 1200);
  } catch (err) {
    const msg = String(err.message || err);
    if (msg.includes("too_small")) {
      setCalMsg("No weight detected — stand on the scale, then try again", true);
    } else {
      setCalMsg(msg, true);
    }
  }

  calNext.disabled = false;
}

buildGrid();
setConnected(false);

if (!supportsWebSerial()) {
  connectBtn.disabled = true;
  hint.textContent = "Web Serial needs Chrome or Edge on desktop.";
}

connectBtn.addEventListener("click", toggleConnect);
tareBtn.addEventListener("click", tare);
calBtn.addEventListener("click", openCalModal);
calCancel.addEventListener("click", closeCalModal);
calNext.addEventListener("click", onCalNext);
calKg.addEventListener("keydown", (e) => {
  if (e.key === "Enter") onCalNext();
});

window.addEventListener("beforeunload", () => {
  disconnect();
});
