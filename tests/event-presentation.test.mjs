import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { EVENTS, createGame, validateState, migrateState, applyAction, eventChoice } from '../src/engine.mjs';
import { oldEvents } from './fixtures/legacy-events.mjs';

const app = await readFile(new URL('../src/app.mjs', import.meta.url), 'utf8');
const line = name => {
  const found = app.split('\n').find(value => new RegExp(`^\\s*(?:async )?function ${name}\\(`).test(value));
  assert.ok(found, `missing ${name}`);
  return found;
};
const communityText = renderFunction(`${app.split('\n').find(value => value.startsWith('const communityText='))};return communityText;`)();
const esc = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const snapshot = (definition, day = 12) => ({ id: `event-${definition.category}-${day}`, kind: definition.id,
  category: definition.category, createdDay: day, expiresDay: day + 6, title: definition.title,
  description: definition.description, options: structuredClone(definition.options) });
const saved = definition => ({ ...createGame('虚构二字是我自己起的站名', 9583), day: 12, nextEventDay: 14,
  nextWorldEventDay: 24, members: 20, cash: 1000, events: [snapshot(definition)] });

test('successful event choices notify their actual event outcome; rejected choices never report success', async () => {
  const actSource=app.slice(app.indexOf(' async function act(action,message)'),app.indexOf('\n async function setClockActive'));
  const run=new Function('initial','action','applyAction','validateState','communityText',`
    let state=structuredClone(initial),busy=false;const local=true,transport=null,messages=[];
    const ownsSave=()=>true,save=()=>{},redraw=()=>{},notify=text=>messages.push(text);
    ${app.split('\n').find(value=>value.startsWith('const logText='))}
    ${actSource}
    return act(action).then(success=>({success,state,messages}));
  `);
  for(const definition of EVENTS)for(const option of definition.options){
    const initial=saved(definition),action={type:'resolve',eventId:initial.events[0].id,optionId:option.id};
    const result=await run(initial,action,applyAction,validateState,communityText);
    assert.equal(result.success,true,`${definition.id}/${option.id}`);
    assert.equal(result.messages.length,1);
    assert.ok(result.messages[0].includes(communityText(definition.title)));
    assert.ok(result.messages[0].includes(option.label));
    assert.doesNotMatch(result.messages[0],/注册状态、名额、容量及身份上限限制/);
    const rejected=await run(initial,{...action,optionId:'missing'},applyAction,validateState,communityText);
    assert.equal(rejected.success,false);
    assert.deepEqual(rejected.state,initial);
    assert.ok(rejected.messages.every(text=>!text.includes('已完成')));
  }
});
const display = (state, id = null) => {
  const opened = [];
  renderFunction('state', 'id', 'communityText', 'esc', 'icon', 'open', 'eventChoice', `
    let selectedEvent=null;
    const notify=()=>{throw Error('unexpected stale event');},redraw=()=>{},endGame=()=>{throw Error('unexpected end');};
    ${line('eventMarkup')}${line('events')};events(id);
  `)(state, id, communityText, esc, () => '', (...args) => opened.push(args), eventChoice);
  assert.equal(opened.length, 1);
  return opened[0].join(' ');
};

test('event previews reflect capacity and quality caps without mutating saved options', () => {
  const welcome = EVENTS.find(event => event.id === 'welcome');
  for (const [patch, warning, result] of [
    [{ members: 58, mood: 99 }, /实际入站 2 位佬友，氛围 \+1/, /实际入站 2 位佬友，氛围 \+1，花费 20 刀/],
    [{ members: 60, mood: 100 }, /本次无新增收益，仍扣 20 刀/, /实际入站 0 位佬友，氛围已满，花费 20 刀/],
    [{ registration: 'invite', admissionsToday: 1, communityLevel: 7 }, /实际入站 1 位佬友/, /实际入站 1 位佬友，氛围 \+8，花费 40 刀/],
  ]) {
    const s = { ...saved(welcome), ...patch }, before = structuredClone(s);
    assert.match(display(s), warning);
    assert.deepEqual(s, before);
    const next = applyAction(s, { type: 'resolve', eventId: s.events[0].id, optionId: 'host' });
    assert.match(next.logs.at(-1).text, result);
    assert.ok(next.logs.at(-1).text.includes(`实际入站 ${next.members - s.members} 位佬友`));
    assert.ok(next.logs.at(-1).text.includes(`花费 ${s.cash - next.cash} 刀`));
  }
});

test('an individual event offers one relevant admission fix and survives the detour', async () => {
  const welcome = EVENTS.find(event => event.id === 'welcome');
  const route = renderFunction('action', 'ownsSave', 'servers', 'registration', `${line('dispatch')};return dispatch(action);`);
  for (const [patch, reason, action] of [
    [{ members: 60 }, '服务器容量已满', 'servers'],
    [{ members: 58 }, '服务器仅剩 2 个空位', 'servers'],
    [{ registration: 'closed' }, '当前关闭注册', 'registration'],
    [{ registration: 'invite', admissionsToday: 2 }, '今日邀请名额已用完', 'registration'],
    [{ registration: 'invite', admissionsToday: 1 }, '今日邀请名额仅剩 1 位', 'registration'],
  ]) {
    const s = { ...saved(welcome), ...patch }, before = structuredClone(s), id = s.events[0].id;
    const html = display(s, id);
    assert.equal(html.split(reason).length - 1, 1);
    const links = [...html.matchAll(/data-action="(servers|registration)"/g)];
    assert.deepEqual(links.map(link => link[1]), [action]);
    assert.equal(await route(links[0][1], () => true, () => 'servers', () => 'registration'), action);
    assert.deepEqual(s, before);
    const ready = applyAction(s, action === 'servers'
      ? { type: 'rent', serverId: 'block', months: 1 }
      : { type: 'registration', value: 'open' });
    assert.deepEqual(ready.events, s.events);
    assert.doesNotMatch(display(ready, id), /admission-remedy/);
    const result = applyAction(ready, { type: 'resolve', eventId: id, optionId: 'host' });
    assert.equal(result.members, ready.members + 6);
    assert.equal(result.events.length, 0);
  }
});

test('admission links avoid duplicates and do not promise to fix unrelated restrictions', () => {
  const s = { ...saved(EVENTS.find(event => event.id === 'welcome')), members: 60, registration: 'closed' };
  s.events.push(snapshot(EVENTS.find(event => event.id === 'model')));
  const list = display(s), detail = display(s, s.events[0].id);
  assert.match(list, /服务器容量已满/);
  assert.doesNotMatch(list, /admission-remedy/);
  assert.equal([...detail.matchAll(/admission-remedy/g)].length, 1);
  assert.match(detail, /data-action="servers"/);
  const expanded = applyAction(s, { type: 'rent', serverId: 'block', months: 1 });
  assert.match(display(expanded, s.events[0].id), /data-action="registration"/);
  for (const [kind, patch] of [
    ['patron', { patrons: 1, registration: 'closed' }],
    ['comet', { cash: 0, members: 60 }],
    ['article', { mood: 100, content: 100 }],
  ]) {
    const state = { ...saved(EVENTS.find(event => event.id === kind)), ...patch };
    assert.doesNotMatch(display(state, state.events[0].id), /admission-remedy/);
  }
});

test('a full sponsor quota prevents a phantom admission and losing a member can reduce sponsorship', () => {
  const s = { ...saved(EVENTS.find(event => event.id === 'patron')), patrons: 1 };
  assert.match(display(s), /实际入站 0 位佬友.*已达赞助者上限/);
  const stayed = applyAction(s, { type: 'resolve', eventId: s.events[0].id, optionId: 'welcome' });
  assert.equal(stayed.members, 20);
  assert.equal(stayed.patrons, 1);
  const dispute = { ...saved(EVENTS.find(event => event.id === 'troublemaker')), patrons: 1 };
  assert.match(display(dispute), /赞助者减少 1 位/);
  const removed = applyAction(dispute, { type: 'resolve', eventId: dispute.events[0].id, optionId: 'remove' });
  assert.equal(removed.members, 19);
  assert.equal(removed.patrons, 0);
  assert.match(removed.logs.at(-1).text, /赞助者减少 1 位/);
});

test('all twenty current events display clean copy without mutating any trusted snapshot or economy', () => {
  assert.equal(EVENTS.length, 20);
  assert.equal(EVENTS.filter(event => event.category === 'world').length, 10);
  for (const definition of EVENTS) {
    const state = saved(definition), before = structuredClone(state);
    assert.equal(validateState(state), true, definition.id);
    for (const id of [null, state.events[0].id]) {
      const html = display(state, id);
      assert.doesNotMatch(html, /虚构|模拟/, definition.id);
      assert.ok(html.includes(esc(definition.title)));
      assert.match(html, /再过 6 天失效/);
      assert.deepEqual([...html.matchAll(/data-option="([^"]+)"/g)].map(match => match[1]), definition.options.map(option => option.id));
      for (const option of definition.options) {
        assert.ok(html.includes(esc(option.label)), `${definition.id}/${option.id}`);
        assert.ok(html.includes(esc(communityText(option.description))));
      }
    }
    assert.deepEqual(state, before, definition.id);
    assert.equal(state.name, '虚构二字是我自己起的站名', 'authored community names are never sanitized in the save');
    assert.equal(validateState(state), true);
    assert.deepEqual(migrateState(state), state);
    const next = applyAction(state, { type: 'resolve', eventId: state.events[0].id, optionId: definition.options[1].id });
    assert.equal(validateState(next), true);
    assert.equal(next.cash, state.cash - definition.options[1].cost + definition.options[1].rewards.cash);
  }
  assert.ok(EVENTS.filter(event => event.category === 'world').every(event => !/虚构|模拟/.test(event.description)),
    'canonical event copy stays in-world and keeps the reader in the fiction');
});

test('all five historical v4/v3 snapshots retain validation and exact outcomes while using clean event display copy', () => {
  assert.equal(oldEvents.length, 5);
  for (const definition of oldEvents) for (const version of [4, 3]) {
    const state = { ...saved(definition), version };
    if (version === 3) { delete state.serverDaysRemaining; state.serverPeriodsRemaining = 71; state.timeSlot = 2; }
    const before = structuredClone(state);
    if (version === 4) {
      assert.equal(validateState(state), true, definition.id);
      assert.doesNotMatch(display(state, state.events[0].id), /虚构|模拟/);
    }
    const current = migrateState(state);
    assert.equal(validateState(current), true, `${version}/${definition.id}`);
    assert.doesNotMatch(display(current, current.events[0].id), /虚构|模拟/);
    assert.deepEqual(state, before, 'rendering and migration must leave the source save intact');
    for (const key of ['name', 'seed', 'rngState', 'cash', 'members', 'patrons', 'mood', 'content', 'revision', 'pendingSponsors'])
      assert.deepEqual(current[key], state[key], `${version}/${definition.id}/${key}`);
    for (const option of definition.options) {
      const action = { type: 'resolve', eventId: current.events[0].id, optionId: option.id };
      const result = applyAction(current, action);
      assert.equal(validateState(result), true);
      if (version === 4) assert.deepEqual(applyAction(state, action), result, 'legacy and migrated choices have identical outcomes');
    }
  }
});
import {renderFunction} from './fixtures/render-function.mjs';
