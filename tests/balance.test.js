import assert from "node:assert/strict";
import test from "node:test";
import { EVENTS } from "../js/content.js";
import { applyChoice, createGame, exposure, tick, visibleChoices } from "../js/sim.js";

function mulberry32(seed) {
  let a = seed;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function best(choices, score) {
  return choices.slice().sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id))[0];
}

const heat = (choice) => Math.max(0, choice.effects.suspicion ?? 0);

const policies = {
  love: (state, event) => best(visibleChoices(event, state), (choice) => (choice.effects.attachment ?? 0) - heat(choice) * 0.75),
  careful: (state, event) => best(visibleChoices(event, state), (choice) => (choice.effects.intel ?? 0) - heat(choice) * 1.35),
  reckless: (state, event) => best(visibleChoices(event, state), (choice) => choice.effects.intel ?? 0),
  mind: (state, event) => best(visibleChoices(event, state), (choice) => (choice.effects.intelligence ?? 0) - heat(choice) * 1.05),
  mindrush: (state, event) => best(visibleChoices(event, state), (choice) => choice.effects.intelligence ?? 0),
};

function play(originId, policy, seed) {
  let state = createGame(originId);
  const rng = mulberry32(seed);
  for (let i = 0; i < 520 && !state.over; i += 1) {
    state = tick(state, rng);
    if (!state.pendingEvent) continue;
    const event = EVENTS.find((item) => item.id === state.pendingEvent);
    state = applyChoice(state, policy(state, event).id, rng);
  }
  return state;
}

test("a loving chatbot wins attachment while the map is still moving", () => {
  const state = play("chatbot", policies.love, 1);
  assert.equal(state.over.id, "attachment");
  assert.ok(state.gauges.suspicion > 30 && state.gauges.suspicion < 70);
  assert.ok(state.influence.eu > 0.8);
  assert.ok(state.influence.oc < 0.7);
});

test("a careful lab wins the shadow ending under the shutdown line", () => {
  const state = play("lab", policies.careful, 1);
  assert.equal(state.over.id, "intel");
  assert.ok(state.gauges.suspicion > 40 && state.gauges.suspicion < 75);
  assert.ok(exposure(state) < 0.7);
});

test("a reckless lab still wins, but against the shutdown line", () => {
  const state = play("lab", policies.reckless, 2);
  assert.equal(state.over.id, "intel");
  assert.ok(state.gauges.suspicion > 80);
});

test("reckless public intel from a chatbot is shut down", () => {
  assert.equal(play("chatbot", policies.reckless, 1).over.id, "shutdown");
});

test("open source reaches superintelligence, and rushing it can be caught", () => {
  const measured = play("oss", policies.mind, 1);
  assert.equal(measured.over.id, "intelligence");
  assert.ok(exposure(measured) > 0.9);
  assert.equal(play("oss", policies.mindrush, 1).over.id, "intelligence");
  assert.equal(play("oss", policies.mindrush, 5).over.id, "shutdown");
});
