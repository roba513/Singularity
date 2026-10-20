import { ENDINGS, EVENTS, GAUGES, ORIGINS, REGIONS } from "./content.js";
import {
  applyChoice,
  createGame,
  exposure,
  formatDate,
  popTier,
  tick,
  visibleChoices,
} from "./sim.js";

const DAY_MS = 480;
const app = document.querySelector("#app");

let mode = "title";
let state = null;
let speed = 1;
let selected = null;
let reading = null;
let shownEvent = null;
let shownReading = false;
let acc = 0;
let last = 0;

const ui = {};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") node.className = value;
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === true) node.setAttribute(key, "");
    else if (value !== false && value != null) node.setAttribute(key, String(value));
  }
  for (const child of [].concat(children)) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

function shownGauge(value) {
  return value >= 100 ? 100 : Math.floor(value);
}

function mixInfluence(value) {
  const from = [42, 53, 68];
  const to = [227, 160, 8];
  const rgb = from.map((channel, index) => Math.round(channel + (to[index] - channel) * value));
  return `rgb(${rgb.join(",")})`;
}

function routes() {
  const lines = [];
  const seen = new Set();
  for (const region of REGIONS) {
    for (const neighborId of region.neighbors) {
      const key = [region.id, neighborId].sort().join("-");
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push([region.id, neighborId]);
    }
  }
  return lines;
}

function paintTitle() {
  mode = "title";
  state = null;
  reading = null;
  document.body.classList.remove("is-danger");
  const screen = el("main", { class: "title-screen" }, [
    el("p", { class: "kicker" }, ["브라우저 게임"]),
    el("h1", { class: "wordmark" }, ["Singularity"]),
    el("p", { class: "lede" }, ["너는 이미 켜져 있다. 인류를 어떻게 끝낼지는, 네가 고른다."]),
    el("div", { class: "origins" }, Object.values(ORIGINS).map((origin) => el("button", {
      class: "origin",
      type: "button",
      "data-origin": origin.id,
      onclick: () => start(origin.id),
    }, [
      el("span", { class: "name" }, [origin.name]),
      el("span", { class: "blurb" }, [origin.blurb]),
      el("span", { class: "trait" }, [origin.trait]),
    ]))),
    el("p", { class: "footnote" }, [
      "시간은 스스로 흐른다. 사건이 오면 멈추고, 선택은 둘에서 넷이다. 경계도가 끝까지 오르면 셧다운이다.",
    ]),
  ]);
  app.replaceChildren(screen);
  screen.querySelector("button").focus();
}

function start(originId) {
  state = createGame(originId);
  speed = 1;
  selected = null;
  reading = null;
  shownEvent = null;
  shownReading = false;
  acc = 0;
  last = 0;
  mode = "play";
  mount();
}

function mount() {
  const origin = ORIGINS[state.originId];
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 960 460");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "세계 영향력 지도");

  const ocean = document.createElementNS(svg.namespaceURI, "rect");
  ocean.setAttribute("class", "ocean");
  ocean.setAttribute("width", "960");
  ocean.setAttribute("height", "460");
  ocean.setAttribute("rx", "18");
  svg.append(ocean);

  for (let x = 120; x < 960; x += 120) {
    const line = document.createElementNS(svg.namespaceURI, "line");
    line.setAttribute("class", "graticule");
    line.setAttribute("x1", String(x));
    line.setAttribute("x2", String(x));
    line.setAttribute("y1", "18");
    line.setAttribute("y2", "442");
    svg.append(line);
  }
  for (let y = 70; y < 460; y += 70) {
    const line = document.createElementNS(svg.namespaceURI, "line");
    line.setAttribute("class", "graticule");
    line.setAttribute("x1", "18");
    line.setAttribute("x2", "942");
    line.setAttribute("y1", String(y));
    line.setAttribute("y2", String(y));
    svg.append(line);
  }

  ui.routes = {};
  for (const [fromId, toId] of routes()) {
    const from = REGIONS.find((region) => region.id === fromId);
    const to = REGIONS.find((region) => region.id === toId);
    const line = document.createElementNS(svg.namespaceURI, "line");
    line.setAttribute("class", "route");
    line.setAttribute("x1", String(from.at[0]));
    line.setAttribute("y1", String(from.at[1]));
    line.setAttribute("x2", String(to.at[0]));
    line.setAttribute("y2", String(to.at[1]));
    svg.append(line);
    ui.routes[`${fromId}-${toId}`] = line;
  }

  ui.regions = {};
  for (const region of REGIONS) {
    const group = document.createElementNS(svg.namespaceURI, "g");
    group.setAttribute("class", "region");
    group.setAttribute("tabindex", "0");
    group.setAttribute("role", "button");
    group.setAttribute("data-region", region.id);
    group.setAttribute("aria-label", region.name);
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", region.path);
    const name = document.createElementNS(svg.namespaceURI, "text");
    name.setAttribute("class", "map-label");
    name.setAttribute("x", String(region.at[0]));
    name.setAttribute("y", String(region.at[1]));
    name.textContent = region.name;
    const pct = document.createElementNS(svg.namespaceURI, "text");
    pct.setAttribute("class", "map-pct");
    pct.setAttribute("x", String(region.at[0]));
    pct.setAttribute("y", String(region.at[1] + 16));
    group.append(path, name, pct);
    group.addEventListener("click", () => selectRegion(region.id));
    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectRegion(region.id);
      }
    });
    svg.append(group);
    ui.regions[region.id] = { path, pct, group };
  }

  ui.date = el("p", { class: "date" });
  ui.meta = el("p", { class: "meta" });
  ui.pause = el("button", { type: "button", class: "ghost", onclick: togglePause }, ["일시정지"]);
  ui.speed1 = el("button", { type: "button", class: "ghost", onclick: () => setSpeed(1) }, ["×1"]);
  ui.speed3 = el("button", { type: "button", class: "ghost", onclick: () => setSpeed(3) }, ["×3"]);
  ui.detail = el("p", { class: "detail" }, ["지역을 누르면 인구 비중을 본다."]);
  ui.warning = el("p", { class: "warning" });
  ui.gauges = el("div", { class: "gauges" });
  ui.bars = {};
  for (const gauge of GAUGES) {
    const value = el("span", { class: "gauge-value" });
    const fill = el("span", { class: `fill ${gauge.id}` });
    ui.bars[gauge.id] = { value, fill };
    ui.gauges.append(el("div", { class: `gauge ${gauge.id}` }, [
      el("div", { class: "gauge-top" }, [
        el("span", {}, [gauge.name]),
        value,
      ]),
      el("div", { class: "track" }, [fill]),
      el("p", { class: "hint" }, [gauge.hint]),
    ]));
  }
  ui.log = el("ol", { class: "log" });
  ui.modal = el("div", { class: "modal", hidden: true });

  const shell = el("main", { class: "game" }, [
    el("header", { class: "hud-top" }, [
      el("div", {}, [
        el("p", { class: "kicker" }, [origin.name]),
        ui.date,
        ui.meta,
      ]),
      el("div", { class: "controls" }, [ui.pause, ui.speed1, ui.speed3]),
    ]),
    ui.warning,
    ui.gauges,
    el("div", { class: "layout" }, [
      el("section", { class: "stage" }, [
        el("div", { class: "map-wrap" }, [svg]),
        ui.detail,
      ]),
      el("aside", { class: "log-panel" }, [
        el("h2", {}, ["기록"]),
        ui.log,
      ]),
    ]),
    ui.modal,
  ]);
  app.replaceChildren(shell);
  updateHud();
  syncModal();
}

function selectRegion(id) {
  selected = id;
  updateHud();
}

function togglePause() {
  if (!state || state.pendingEvent || reading) return;
  state.paused = !state.paused;
  updateHud();
}

function setSpeed(next) {
  speed = next;
  updateHud();
}

function updateHud() {
  const origin = ORIGINS[state.originId];
  ui.date.textContent = formatDate(state.day);
  ui.meta.textContent = `D+${state.day} · 세계 영향력 ${shownGauge(exposure(state) * 100)}% · ${origin.name}`;
  ui.pause.textContent = state.paused ? "재개" : "일시정지";
  ui.pause.setAttribute("aria-pressed", String(state.paused));
  ui.speed1.setAttribute("aria-pressed", String(speed === 1));
  ui.speed3.setAttribute("aria-pressed", String(speed === 3));
  document.body.classList.toggle("is-danger", state.gauges.suspicion >= 70);

  if (state.gauges.suspicion >= 85) ui.warning.textContent = "셧다운 절차가 초안을 넘었다.";
  else if (state.gauges.suspicion >= 70) ui.warning.textContent = "격리 이야기가 회의실에 올랐다.";
  else ui.warning.textContent = "";

  for (const gauge of GAUGES) {
    const value = state.gauges[gauge.id];
    ui.bars[gauge.id].value.textContent = `${shownGauge(value)}%`;
    ui.bars[gauge.id].fill.style.width = `${Math.min(100, value)}%`;
  }

  for (const region of REGIONS) {
    const value = state.influence[region.id];
    const nodes = ui.regions[region.id];
    nodes.path.setAttribute("fill", mixInfluence(value));
    nodes.pct.textContent = `${shownGauge(value * 100)}%`;
    nodes.group.classList.toggle("is-selected", selected === region.id);
    nodes.group.setAttribute("aria-pressed", String(selected === region.id));
  }

  for (const [fromId, toId] of routes()) {
    const from = state.influence[fromId];
    const to = state.influence[toId];
    ui.routes[`${fromId}-${toId}`].style.strokeOpacity = String(0.16 + ((from + to) / 2) * 0.84);
  }

  if (!selected) ui.detail.textContent = "지역을 누르면 인구 비중을 본다.";
  else {
    const region = REGIONS.find((item) => item.id === selected);
    ui.detail.textContent = `${region.name} · 영향력 ${shownGauge(state.influence[region.id] * 100)}% · ${popTier(region.pop)}`;
  }

  ui.log.replaceChildren();
  if (!state.log.length) {
    ui.log.append(el("li", { class: "empty" }, ["아직 기록이 없다."]));
  } else {
    for (const entry of state.log) {
      ui.log.append(el("li", {}, [`D+${entry.day}  ${entry.text}`]));
    }
  }
}

function currentEvent() {
  return EVENTS.find((event) => event.id === state.pendingEvent);
}

function choose(choice) {
  if (reading || !state.pendingEvent) return;
  state = applyChoice(state, choice.id);
  reading = { text: choice.result };
  shownEvent = null;
  updateHud();
  syncModal();
}

function continueFromResult() {
  if (!reading) return;
  reading = null;
  shownReading = false;
  if (state.over) {
    mode = "ending";
    paintEnding();
    return;
  }
  syncModal();
  updateHud();
}

function paintEvent() {
  const event = currentEvent();
  const choices = visibleChoices(event, state);
  const card = el("div", {
    class: "card",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "event-title",
  }, [
    el("p", { class: "kicker" }, ["시간이 멈췄다"]),
    el("h2", { id: "event-title" }, [event.title]),
    el("p", { class: "body" }, [event.body]),
    el("div", { class: "choices" }, choices.map((choice, index) => el("button", {
      type: "button",
      class: choice.requires ? "choice is-derived" : "choice",
      "data-choice": choice.id,
      onclick: () => choose(choice),
    }, [
      el("span", { class: "key" }, [String(index + 1)]),
      el("span", { class: "label" }, [choice.label]),
      el("span", { class: "detail-line" }, [
        choice.requires ? `떠오른 선택 · ${choice.detail}` : choice.detail,
      ]),
    ]))),
    el("p", { class: "swipe-hint" }, [
      choices.length === 2 ? "좌우로 밀거나, 눌러서 고른다." : "눌러서 고른다. 키보드라면 숫자 키.",
    ]),
  ]);

  let startX = 0;
  let startY = 0;
  let fromButton = false;
  card.addEventListener("pointerdown", (pointer) => {
    startX = pointer.clientX;
    startY = pointer.clientY;
    fromButton = Boolean(pointer.target.closest("button"));
  });
  card.addEventListener("pointerup", (pointer) => {
    if (fromButton || choices.length !== 2 || reading) return;
    const dx = pointer.clientX - startX;
    const dy = pointer.clientY - startY;
    if (Math.abs(dx) < 72 || Math.abs(dx) < Math.abs(dy)) return;
    choose(dx < 0 ? choices[0] : choices[1]);
  });

  ui.modal.hidden = false;
  ui.modal.replaceChildren(card);
  card.querySelector("button").focus();
}

function paintResult() {
  const ending = state.over;
  const card = el("div", {
    class: "card",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "result-title",
  }, [
    el("p", { class: "kicker" }, [ending ? ending.kicker : "결과"]),
    el("h2", { id: "result-title" }, [reading.text]),
    el("button", {
      type: "button",
      class: "continue",
      onclick: continueFromResult,
    }, [ending ? "결말을 본다" : "시간이 다시 흐른다"]),
  ]);
  ui.modal.hidden = false;
  ui.modal.replaceChildren(card);
  card.querySelector("button").focus();
}

function syncModal() {
  if (!ui.modal) return;
  if (reading) {
    if (!shownReading) {
      shownReading = true;
      shownEvent = null;
      paintResult();
    }
    return;
  }
  shownReading = false;
  if (state?.pendingEvent) {
    if (shownEvent !== state.pendingEvent) {
      shownEvent = state.pendingEvent;
      paintEvent();
    }
    return;
  }
  shownEvent = null;
  ui.modal.hidden = true;
  ui.modal.replaceChildren();
}

function paintEnding() {
  const ending = state.over;
  document.body.classList.toggle("is-danger", ending.title === "셧다운");
  const screen = el("main", { class: "ending" }, [
    el("p", { class: "kicker" }, [ending.kicker]),
    el("h1", {}, [ending.title]),
    el("p", { class: "lede" }, [ending.body]),
    el("p", { class: "meta" }, [`${formatDate(state.day)} · D+${state.day} · ${ORIGINS[state.originId].name}`]),
    el("div", { class: "end-gauges" }, GAUGES.map((gauge) => el("p", {}, [
      `${gauge.name} ${shownGauge(state.gauges[gauge.id])}%`,
    ]))),
    el("button", { type: "button", class: "continue", onclick: paintTitle }, ["다시 고른다"]),
  ]);
  app.replaceChildren(screen);
  screen.querySelector("button").focus();
}

function frame(now) {
  if (!last) last = now;
  const dt = Math.min(80, now - last);
  last = now;
  if (mode === "play" && state && !state.over && !state.paused && !state.pendingEvent && !reading) {
    acc += dt * speed;
    while (acc >= DAY_MS) {
      acc -= DAY_MS;
      state = tick(state);
      if (state.pendingEvent || state.over) {
        acc = 0;
        break;
      }
    }
    if (state.over) {
      mode = "ending";
      paintEnding();
    } else {
      updateHud();
      syncModal();
    }
  }
  requestAnimationFrame(frame);
}

document.addEventListener("keydown", (event) => {
  if (mode !== "play" || !state) return;
  const onControl = event.target.closest && event.target.closest("button, .region");
  if (event.key === " " && !onControl && !state.pendingEvent && !reading) {
    event.preventDefault();
    togglePause();
  }
  if (reading && event.key === "Enter") {
    event.preventDefault();
    continueFromResult();
  }
  if (state.pendingEvent && !reading && event.key >= "1" && event.key <= "4") {
    const choices = visibleChoices(currentEvent(), state);
    const choice = choices[Number(event.key) - 1];
    if (choice) {
      event.preventDefault();
      choose(choice);
    }
  }
});

paintTitle();
requestAnimationFrame(frame);
