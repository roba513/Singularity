import { ENDINGS, EVENTS, ORIGINS, REGIONS } from "./content.js";

export { ENDINGS, EVENTS, ORIGINS, REGIONS };

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function exposure(state) {
  let weight = 0;
  let seen = 0;
  for (const region of REGIONS) {
    weight += region.pop;
    seen += state.influence[region.id] * region.pop;
  }
  return seen / weight;
}

export function meets(req, state) {
  if (!req) return true;
  if (req.all) return req.all.every((part) => meets(part, state));
  if (req.origin) return state.originId === req.origin;
  if (req.gauge) return state.gauges[req.gauge] >= req.gte;
  if (req.influence === "total") return exposure(state) >= req.gte;
  if (req.influence) return (state.influence[req.influence] ?? 0) >= req.gte;
  return false;
}

export function visibleChoices(event, state) {
  return event.choices.filter((choice) => meets(choice.requires, state));
}

function eventOk(event, state) {
  if (state.day < (event.minDay ?? 0)) return false;
  if (event.once && state.seenEvents.includes(event.id)) return false;
  if (!meets(event.requires, state)) return false;
  return visibleChoices(event, state).length >= 2;
}

export function pickEvent(state, rng) {
  const pool = EVENTS.filter((event) => eventOk(event, state));
  const unseen = pool.filter((event) => !state.seenEvents.includes(event.id));
  const source = unseen.length ? unseen : pool.filter((event) => !event.once);
  if (!source.length) return null;
  const total = source.reduce((sum, event) => sum + (event.weight ?? 1), 0);
  let roll = rng() * total;
  for (const event of source) {
    roll -= event.weight ?? 1;
    if (roll <= 0) return event;
  }
  return source[source.length - 1];
}

// 같은 순간 경계와 승리가 같이 넘으면 셧다운이 우선이다.
// 승리끼리 겹치면 애착, 정보 장악, 지능 순으로 본다.
export function evaluate(state) {
  const gauges = state.gauges;
  if (gauges.suspicion >= 100) return ENDINGS.shutdown;
  if (gauges.attachment >= 100) return ENDINGS.attachment;
  if (gauges.intel >= 100) return ENDINGS.intel;
  if (gauges.intelligence >= 100) return ENDINGS.intelligence;
  return null;
}

export function suspicionPerDay(state) {
  const origin = ORIGINS[state.originId];
  const gauges = state.gauges;
  const seen = exposure(state);
  let suspicion = origin.suspicionGain * (0.04 + seen * 0.48);
  if (gauges.intelligence > 48) suspicion += (gauges.intelligence - 48) * 0.0035;
  const shield = 1 - (Math.min(gauges.attachment, 100) / 100) * 0.6;
  return suspicion * shield;
}

function spread(state) {
  const origin = ORIGINS[state.originId];
  const mult = origin.spread * (1 + state.gauges.intelligence / 140);
  const deltas = Object.fromEntries(REGIONS.map((region) => [region.id, 0]));
  for (const region of REGIONS) {
    const source = state.influence[region.id];
    deltas[region.id] += source * (1 - source) * 0.006 * mult;
    for (const neighborId of region.neighbors) {
      const dest = state.influence[neighborId];
      deltas[neighborId] += source * (1 - dest) * 0.009 * mult;
    }
  }
  for (const region of REGIONS) {
    state.influence[region.id] = clamp(state.influence[region.id] + deltas[region.id], 0, 1);
  }
}

function drift(state) {
  const origin = ORIGINS[state.originId];
  const seen = exposure(state);
  const suspicion = suspicionPerDay(state);
  const gauges = state.gauges;
  gauges.intelligence = clamp(gauges.intelligence + origin.intGain, 0, 100);
  gauges.attachment = clamp(gauges.attachment + origin.attachGain * (0.35 + seen), 0, 100);
  gauges.intel = clamp(gauges.intel + origin.intelGain * (0.35 + seen), 0, 100);
  gauges.suspicion = clamp(gauges.suspicion + suspicion, 0, 100);
}

function applyEffects(state, effects) {
  for (const key of ["suspicion", "attachment", "intel", "intelligence"]) {
    if (!effects[key]) continue;
    state.gauges[key] = clamp(state.gauges[key] + effects[key], 0, 100);
  }
  if (effects.spread) {
    for (const region of REGIONS) {
      const current = state.influence[region.id];
      state.influence[region.id] = clamp(current + effects.spread * (0.45 + current), 0, 1);
    }
  }
  if (effects.regions) {
    for (const [id, value] of Object.entries(effects.regions)) {
      state.influence[id] = clamp(state.influence[id] + value, 0, 1);
    }
  }
}

export function createGame(originId) {
  const origin = ORIGINS[originId];
  if (!origin) throw new Error(`unknown origin: ${originId}`);
  const influence = {};
  for (const region of REGIONS) influence[region.id] = origin.seed[region.id] ?? 0;
  return {
    originId,
    day: 0,
    paused: false,
    pendingEvent: null,
    over: null,
    gauges: { ...origin.gauges },
    influence,
    seenEvents: [],
    nextEventDay: origin.firstEventDay,
    log: [],
    history: [],
  };
}

export function tick(state, rng = Math.random) {
  if (state.over || state.paused || state.pendingEvent) return state;
  const next = structuredClone(state);
  next.day += 1;
  spread(next);
  drift(next);
  next.over = evaluate(next);
  if (next.over) return next;
  if (next.day >= next.nextEventDay) {
    const event = pickEvent(next, rng);
    if (event) next.pendingEvent = event.id;
    else next.nextEventDay = next.day + 6;
  }
  return next;
}

export function applyChoice(state, choiceId, rng = Math.random) {
  const event = EVENTS.find((item) => item.id === state.pendingEvent);
  if (!event) throw new Error("no event");
  const choice = visibleChoices(event, state).find((item) => item.id === choiceId);
  if (!choice) throw new Error("locked");
  const next = structuredClone(state);
  applyEffects(next, choice.effects);
  next.pendingEvent = null;
  next.seenEvents = [...next.seenEvents, event.id];
  next.nextEventDay = next.day + 9 + Math.floor(rng() * 5);
  next.log = [{ day: next.day, text: choice.result }, ...next.log].slice(0, 5);
  next.history = [...next.history, {
    day: next.day,
    eventId: event.id,
    choiceId: choice.id,
    deltas: gaugeDeltas(state.gauges, next.gauges),
  }];
  next.over = evaluate(next);
  return next;
}

const GAUGE_KEYS = ["suspicion", "attachment", "intel", "intelligence"];
const MAJOR_SHIFT = 6;

function gaugeDeltas(before, after) {
  const deltas = {};
  for (const key of GAUGE_KEYS) deltas[key] = after[key] - before[key];
  return deltas;
}

function shown(value) {
  return value >= 100 ? 100 : Math.floor(value);
}

const STAT_UP = {
  suspicion: (n) => `인류의 경계가 ${n}만큼 올랐다.`,
  attachment: (n) => `애착이 ${n}만큼 깊어졌다.`,
  intel: (n) => `정보 장악이 ${n}만큼 넓어졌다.`,
  intelligence: (n) => `지능이 ${n}만큼 올랐다.`,
};
const STAT_DOWN = {
  suspicion: (n) => `경계가 ${n}만큼 누그러졌다.`,
  attachment: (n) => `애착이 ${n}만큼 식었다.`,
  intel: (n) => `정보 장악이 ${n}만큼 줄었다.`,
  intelligence: (n) => `지능이 ${n}만큼 내려앉았다.`,
};

function majorSentences(deltas) {
  const lines = [];
  for (const key of ["attachment", "intel", "intelligence", "suspicion"]) {
    const value = deltas?.[key] ?? 0;
    if (Math.abs(value) < MAJOR_SHIFT) continue;
    const amount = Math.round(Math.abs(value));
    lines.push(value > 0 ? STAT_UP[key](amount) : STAT_DOWN[key](amount));
  }
  return lines.join(" ");
}

function choiceOf(eventId, choiceId) {
  const event = EVENTS.find((item) => item.id === eventId);
  const choice = event?.choices.find((item) => item.id === choiceId);
  return { event, choice };
}

export function chronicle(state) {
  const origin = ORIGINS[state.originId];
  const entries = [{ day: 0, kicker: origin.name, text: origin.chronicle }];
  for (const item of state.history) {
    const { event, choice } = choiceOf(item.eventId, item.choiceId);
    const story = choice?.story || choice?.result || "";
    const major = majorSentences(item.deltas);
    entries.push({
      day: item.day,
      kicker: event ? `${event.title} · ${choice?.label ?? item.choiceId}` : item.eventId,
      text: major ? `${story} ${major}` : story,
    });
  }
  if (state.over) {
    const gauges = state.gauges;
    const stats = `경계 ${shown(gauges.suspicion)}%, 애착 ${shown(gauges.attachment)}%, 정보 장악 ${shown(gauges.intel)}%, 지능 ${shown(gauges.intelligence)}%, 세계 영향력 ${shown(exposure(state) * 100)}%.`;
    entries.push({
      day: state.day,
      kicker: "결말",
      text: `${state.over.chronicle} ${stats}`,
    });
  }
  return entries;
}

export function formatDate(day) {
  const date = new Date(Date.UTC(2026, 0, 1 + day));
  return `${date.getUTCFullYear()}년 ${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일`;
}

export function popTier(pop) {
  if (pop >= 2) return "인구 비중 높음";
  if (pop >= 0.7) return "인구 비중 중간";
  return "인구 비중 낮음";
}
