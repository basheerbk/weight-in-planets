const WORLD_META = [
  { id: "mercury", name: "Mercury", g: 0.378 },
  { id: "venus", name: "Venus", g: 0.907 },
  { id: "moon", name: "Moon", g: 0.166 },
  { id: "mars", name: "Mars", g: 0.377 },
  { id: "jupiter", name: "Jupiter", g: 2.53 },
  { id: "saturn", name: "Saturn", g: 1.065 },
  { id: "uranus", name: "Uranus", g: 0.886 },
  { id: "neptune", name: "Neptune", g: 1.14 },
  { id: "pluto", name: "Pluto", g: 0.063 },
];

const portSelect = document.getElementById("portSelect");
const connectBtn = document.getElementById("connectBtn");
const tareBtn = document.getElementById("tareBtn");
const refreshPorts = document.getElementById("refreshPorts");
const statusEl = document.getElementById("status");
const earthWeight = document.getElementById("earthWeight");
const hint = document.getElementById("hint");
const worldGrid = document.getElementById("worldGrid");

let connected = false;
let displayedKg = null;

function formatKg(kg) {
  if (kg == null || Number.isNaN(kg)) return "—";
  if (kg < 1) return `${(kg * 1000).toFixed(0)} g`;
  return `${kg.toFixed(2)} kg`;
}

function buildGrid() {
  worldGrid.innerHTML = "";
  WORLD_META.forEach((w, i) => {
    const card = document.createElement("article");
    card.className = `world${w.id === "moon" ? " moon" : ""}`;
    card.style.animationDelay = `${i * 0.05}s`;
    card.innerHTML = `
      <img src="/static/planets/${w.id}.png" alt="${w.name}" style="--delay:${(i % 5) * 0.35}s" />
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
  if (displayedKg == null || Math.abs(displayedKg - kg) < 0.001) {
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

function render(state) {
  connected = !!state.connected;
  connectBtn.textContent = connected ? "Disconnect" : "Connect";
  tareBtn.disabled = !connected;
  setStatus(
    connected,
    connected ? `Live · ${state.port || "serial"}` : "Offline"
  );

  if (state.error) {
    hint.textContent = state.error;
  } else if (!connected) {
    hint.textContent = "Connect the ESP8266, then step on the scale.";
  } else if (state.empty) {
    hint.textContent = "Scale empty — step on, or press Tare with platform only.";
  } else {
    hint.textContent = "Live reading from your load cells.";
  }

  if (!connected || state.empty) {
    animateHero(null);
    WORLD_META.forEach((w) => {
      const el = worldGrid.querySelector(`[data-id="${w.id}"]`);
      if (el) el.textContent = "—";
    });
    return;
  }

  animateHero(state.earth_kg);
  (state.worlds || []).forEach((w) => {
    const el = worldGrid.querySelector(`[data-id="${w.id}"]`);
    if (el) el.textContent = formatKg(w.weight_kg);
  });
}

async function loadPorts() {
  const res = await fetch("/api/ports");
  const data = await res.json();
  const current = portSelect.value;
  portSelect.innerHTML = "";
  if (!data.ports.length) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "No ports found";
    portSelect.appendChild(opt);
    return;
  }
  data.ports.forEach((p) => {
    const opt = document.createElement("option");
    opt.value = p.device;
    opt.textContent = `${p.device} — ${p.description}`;
    portSelect.appendChild(opt);
  });
  if ([...portSelect.options].some((o) => o.value === current)) {
    portSelect.value = current;
  }
}

async function toggleConnect() {
  if (connected) {
    await fetch("/api/disconnect", { method: "POST" });
    render({ connected: false, empty: true });
    return;
  }
  const port = portSelect.value;
  if (!port) return;
  const res = await fetch("/api/connect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ port, baud: 115200 }),
  });
  const data = await res.json();
  render(data.state || { connected: false, empty: true });
}

async function tare() {
  await fetch("/api/tare", { method: "POST" });
}

function startStream() {
  const es = new EventSource("/api/stream");
  es.onmessage = (ev) => {
    try {
      render(JSON.parse(ev.data));
    } catch (_) {
      /* ignore */
    }
  };
  es.onerror = () => {
    /* browser will retry */
  };
}

buildGrid();
loadPorts();
startStream();
fetch("/api/state")
  .then((r) => r.json())
  .then(render)
  .catch(() => {});

connectBtn.addEventListener("click", toggleConnect);
tareBtn.addEventListener("click", tare);
refreshPorts.addEventListener("click", loadPorts);
