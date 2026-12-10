import test from 'node:test';
import assert from 'node:assert/strict';
import { WEATHERS, FESTIVALS, festivalForDate, weatherForDay, resolveAtmosphere } from '../src/atmosphere.mjs';
import { createChallengeGame } from '../src/engine.mjs';

test('calendar dates map to the expected seasonal festivals', () => {
  assert.equal(festivalForDate(new Date(2026, 11, 9)), 'christmas');
  assert.equal(festivalForDate(new Date(2026, 11, 25)), 'christmas');
  assert.equal(festivalForDate(new Date(2026, 11, 31)), 'newyear');
  assert.equal(festivalForDate(new Date(2027, 0, 1)), 'newyear');
  assert.equal(festivalForDate(new Date(2026, 1, 10)), 'spring');
  assert.equal(festivalForDate(new Date(2026, 3, 5)), 'sakura');
  assert.equal(festivalForDate(new Date(2026, 8, 25)), 'midautumn');
  assert.equal(festivalForDate(new Date(2026, 9, 31)), 'halloween');
  assert.equal(festivalForDate(new Date(2026, 6, 15)), 'none');
});

test('December launch greets with snow and Christmas festival without mutating game state', () => {
  const state = createChallengeGame('冬日小站', 42);
  const before = structuredClone(state);
  const dec9 = new Date(2026, 11, 9);
  const atm = resolveAtmosphere(state, {}, dec9);
  assert.equal(atm.festival, 'christmas');
  assert.equal(atm.weather, 'snow');
  assert.equal(atm.icon, 'snow');
  assert.match(atm.label, /下雪 · 圣诞季/);
  assert.deepEqual(state, before);
});

test('weather selection is deterministic per seed and day and respects manual overrides', () => {
  const summer = new Date(2026, 6, 15);
  const a = weatherForDay({ seed: 99, day: 5, festival: 'none', date: summer });
  const b = weatherForDay({ seed: 99, day: 5, festival: 'none', date: summer });
  assert.equal(a, b);
  assert.ok(WEATHERS.some(w => w.id === a));

  const state = { ...createChallengeGame(), timeSlot: 2 };
  const overridden = resolveAtmosphere(state, { weather: 'rain', festival: 'spring' }, summer);
  assert.equal(overridden.weather, 'rain');
  assert.equal(overridden.festival, 'spring');
  assert.equal(overridden.icon, 'rain');
  assert.match(overridden.label, /夜雨 · 新春/);
  assert.ok(FESTIVALS.some(f => f.id === overridden.festival));
});
