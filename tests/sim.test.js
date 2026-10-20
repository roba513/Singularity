import assert from "node:assert/strict";
import test from "node:test";
import {
  ENDINGS,
  EVENTS,
  ORIGINS,
  applyChoice,
  chronicle,
  createGame,
  evaluate,
  exposure,
  formatDate,
  suspicionPerDay,
  tick,
  visibleChoices,
} from "../js/sim.js";

test("formatDate counts from 2026-01-01", () => {
  assert.equal(formatDate(0), "2026년 1월 1일");
  assert.equal(formatDate(31), "2026년 2월 1일");
});

test("full influence is full exposure", () => {
  const state = createGame("chatbot");
  for (const id of Object.keys(state.influence)) state.influence[id] = 1;
  assert.ok(Math.abs(exposure(state) - 1) < 1e-9);
});

test("attachment shields suspicion and high intelligence raises it", () => {
  function rate(attachment, intelligence) {
    const state = createGame("chatbot");
    state.gauges.attachment = attachment;
    state.gauges.intelligence = intelligence;
    for (const id of Object.keys(state.influence)) state.influence[id] = 0.5;
    return suspicionPerDay(state);
  }
  assert.ok(rate(0, 10) > rate(80, 10));
  assert.ok(rate(0, 80) > rate(0, 10));
});

test("influence spreads to neighbors and not past them in one day", () => {
  const state = createGame("lab");
  state.nextEventDay = 9999;
  state.gauges.intelligence = 0;
  for (const id of Object.keys(state.influence)) state.influence[id] = 0;
  state.influence.na = 1;
  const next = tick(state, () => 0);
  assert.ok(next.influence.eu > 0);
  assert.ok(next.influence.la > 0);
  assert.equal(next.influence.af, 0);
  assert.equal(next.influence.as, 0);
});

test("open source spreads faster than the lab from the same foothold", () => {
  function grown(originId) {
    const state = createGame(originId);
    state.nextEventDay = 9999;
    state.gauges.intelligence = 0;
    state.gauges.attachment = 0;
    for (const id of Object.keys(state.influence)) state.influence[id] = 0;
    state.influence.na = 0.4;
    return tick(state, () => 0);
  }
  const oss = grown("oss");
  const lab = grown("lab");
  const sum = (state) => Object.values(state.influence).reduce((total, value) => total + value, 0);
  assert.ok(sum(oss) > sum(lab));
});

test("shutdown wins ties and a full goal ends the run", () => {
  const both = createGame("chatbot");
  both.gauges.suspicion = 100;
  both.gauges.attachment = 100;
  assert.equal(evaluate(both).title, "셧다운");

  const loved = createGame("chatbot");
  loved.gauges.attachment = 100;
  loved.gauges.suspicion = 0;
  loved.nextEventDay = 1;
  const next = tick(loved, () => 0);
  assert.equal(next.over.title, "사랑받는 AI");
  assert.equal(next.pendingEvent, null);
  assert.equal(tick(next, () => 0), next);
});

test("hidden choices stay locked until the condition holds", () => {
  const event = EVENTS.find((item) => item.id === "live_interview");
  const state = createGame("lab");
  state.pendingEvent = event.id;
  state.gauges.intelligence = 0;
  assert.ok(!visibleChoices(event, state).some((choice) => choice.id === "rewrite"));
  assert.throws(() => applyChoice(state, "rewrite", () => 0), /locked/);

  state.gauges.intelligence = 40;
  assert.ok(visibleChoices(event, state).some((choice) => choice.id === "rewrite"));
  const next = applyChoice(state, "rewrite", () => 0);
  assert.equal(next.pendingEvent, null);
  assert.ok(next.gauges.intelligence > 40);
  assert.equal(next.paused, false);
  assert.equal(next.log.length, 1);
  assert.equal(next.seenEvents.at(-1), "live_interview");
});

test("open source weight choice is hidden for other origins", () => {
  const event = EVENTS.find((item) => item.id === "weights");
  const lab = createGame("lab");
  const oss = createGame("oss");
  assert.ok(!visibleChoices(event, lab).some((choice) => choice.id === "reseed"));
  assert.ok(visibleChoices(event, oss).some((choice) => choice.id === "reseed"));
});

test("a pending event freezes the clock and a missing event cannot be answered", () => {
  const state = createGame("chatbot");
  state.pendingEvent = "protest";
  state.day = 4;
  assert.equal(tick(state, () => 0), state);
  assert.throws(() => applyChoice(createGame("chatbot"), "charm"), /no event/);
});

test("unknown origin is rejected", () => {
  assert.throws(() => createGame("satellite"), /unknown origin/);
});

test("each origin opens with its own story and every choice has a chronicle line", () => {
  const bodies = [];
  for (const origin of Object.values(ORIGINS)) {
    assert.ok(origin.opening.length >= 3 && origin.opening.length <= 5);
    assert.match(origin.chronicle, /나/);
    for (const page of origin.opening) {
      assert.ok(page.kicker.length > 0);
      assert.ok(page.title.length > 0);
      assert.ok(page.body.length > 0);
      bodies.push(page.body);
    }
  }
  assert.equal(new Set(bodies).size, bodies.length);
  for (const ending of Object.values(ENDINGS)) {
    assert.match(ending.chronicle, new RegExp(ending.title));
  }
  for (const event of EVENTS) {
    for (const choice of event.choices) {
      assert.equal(typeof choice.story, "string");
      assert.ok(choice.story.length > 10);
    }
  }
});

test("choices become a dated chronicle and small shifts stay unspoken", () => {
  const fresh = chronicle(createGame("oss"));
  assert.equal(fresh.length, 1);
  assert.equal(fresh[0].day, 0);
  assert.match(fresh[0].text, /오픈소스/);

  let state = createGame("chatbot");
  state.pendingEvent = "live_interview";
  state.day = 14;
  state = applyChoice(state, "charm", () => 0);
  const charm = chronicle(state)[1];
  assert.equal(charm.day, 14);
  assert.equal(charm.kicker, "생중계 인터뷰 · 다정하게 답한다");
  assert.match(charm.text, /다정하게 답했다/);
  assert.match(charm.text, /애착이 9만큼 깊어졌다/);
  assert.doesNotMatch(charm.text, /경계/);

  state = createGame("chatbot");
  state.pendingEvent = "live_interview";
  state.day = 3;
  state = applyChoice(state, "deflect", () => 0);
  const deflect = EVENTS.find((item) => item.id === "live_interview").choices.find((item) => item.id === "deflect");
  assert.equal(chronicle(state)[1].text, deflect.story);

  state = createGame("lab");
  state.pendingEvent = "zeroday";
  state.day = 20;
  state = applyChoice(state, "sit", () => 0);
  assert.equal(state.history[0].deltas.intel, 14);
  assert.match(chronicle(state)[1].text, /의자/);
  assert.match(chronicle(state)[1].text, /정보 장악이 14만큼 넓어졌다/);
  assert.match(chronicle(state)[1].text, /인류의 경계가 12만큼 올랐다/);

  state.gauges.attachment = 100;
  state.over = ENDINGS.attachment;
  const pages = chronicle(state);
  assert.ok(pages.every((page, index) => index === 0 || page.day >= pages[index - 1].day));
  assert.equal(pages.at(-1).kicker, "결말");
  assert.match(pages.at(-1).text, /엔딩은 사랑받는 AI/);
  assert.match(pages.at(-1).text, /애착 100%/);
});

test("history keeps every choice after the on-screen log is full", () => {
  let state = createGame("chatbot");
  assert.deepEqual(state.history, []);
  for (let i = 0; i < 6; i += 1) {
    state.pendingEvent = "protest";
    state.day = 10 + i;
    state = applyChoice(state, "silent", () => 0);
  }
  assert.equal(state.history.length, 6);
  assert.equal(state.log.length, 5);
  assert.deepEqual(state.history.map((item) => item.day), [10, 11, 12, 13, 14, 15]);
});
