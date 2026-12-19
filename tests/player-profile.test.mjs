import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame} from '../src/engine.mjs';
import {getSceneActors} from '../src/world.mjs';
import {createPlayerProfile, DEFAULT_AVATAR, normalizeAvatar} from '../src/player-profile.mjs';

test('a player keeps their outfit and final position independently of other accounts and runs',()=>{
 const entries=new Map([['little-community-story:v4','original']]);
 const storage={getItem:key=>entries.get(key),setItem:(key,value)=>entries.set(key,value)};
 const player=createPlayerProfile(storage,'one');
 assert.deepEqual(player.avatar,DEFAULT_AVATAR);
 const outfit={name:'春风',skin:2,hair:1,style:3,shirt:2,hat:4,glasses:true};
 assert.ok(player.dress(outfit));
 assert.ok(player.move({x:2410,y:765,moving:true,target:{x:2120,y:762}}));
 const other=createPlayerProfile(storage,'two');
 assert.deepEqual(other.avatar,DEFAULT_AVATAR);
 assert.equal(other.position,undefined);
 assert.ok(other.dress({name:'夏日'}));
 const restored=createPlayerProfile(storage,'one');
 assert.deepEqual(restored.avatar,outfit);
 assert.deepEqual(restored.position,{x:2410,y:765});
 assert.equal(entries.get('little-community-story:v4'),'original');
});

test('old placeholder names follow the current account without pinning its username on movement or outfit changes',()=>{
 const position={x:780,y:725};
 let record=JSON.stringify({avatar:{...DEFAULT_AVATAR,hat:2},position});
 const storage={getItem:()=>record,setItem:(_,s)=>{record=s;}};
 const username='winter_sunshine';
 const player=createPlayerProfile(storage,'one',username);
 assert.equal(player.avatar.name,username);
 assert.equal(player.avatar.hat,2);
 assert.deepEqual(player.position,position);
 player.move({x:810,y:735});
 player.dress({...player.avatar,shirt:3});
 assert.equal(player.avatar.name,username);
 assert.ok(!record.includes(username));
 const renamed=createPlayerProfile(storage,'one','new_username');
 assert.equal(renamed.avatar.name,'new_username');
 assert.equal(renamed.avatar.shirt,3);
 assert.deepEqual(renamed.position,{x:810,y:735});
});

test('custom names win over the username until reset, including an explicit 站长',()=>{
 let record=JSON.stringify({avatar:{name:'小麦'}});
 const storage={getItem:()=>record,setItem:(_,s)=>{record=s;}};
 const player=createPlayerProfile(storage,'one','alice');
 assert.equal(player.avatar.name,'小麦');
 player.dress({...player.avatar,name:'站长'});
 createPlayerProfile(storage,'one').move({x:920,y:760});
 const next=createPlayerProfile(storage,'one','alice');
 assert.equal(next.avatar.name,'站长');
 next.dress({...DEFAULT_AVATAR,name:next.defaultName});
 assert.equal(createPlayerProfile(storage,'one','alice').avatar.name,'alice');
 for(const name of [undefined,null,'  ','bad\u202e',{}])
  assert.equal(createPlayerProfile(storage,'one',name).avatar.name,DEFAULT_AVATAR.name);
});

test('invalid preferences fall back field by field and storage failures still allow temporary play',()=>{
 const invalid={skin:2.5,hair:99,hat:-1,style:'3',name:'\u202e',glasses:'on',shirt:4,other:'ignored'};
 assert.deepEqual(normalizeAvatar(invalid),{...DEFAULT_AVATAR,shirt:4});
 const player=createPlayerProfile({getItem:()=>'{',setItem(){throw Error('quota');}},'local');
 assert.deepEqual(player.avatar,DEFAULT_AVATAR);
 assert.equal(player.dress({name:'旅人',hat:1}),false);
 assert.equal(player.move({x:1500,y:740}),false);
 assert.equal(player.avatar.name,'旅人');
 assert.deepEqual(player.position,{x:1500,y:740});
});

test('a platform session without a player id never reads or writes shared preferences',()=>{
 const entries=[];
 const profile=createPlayerProfile({getItem:key=>entries.push(key),setItem:key=>entries.push(key)},null);
 assert.equal(profile.dress({name:'访客'}),false);
 assert.equal(profile.move({x:42,y:740}),false);
 assert.deepEqual(entries,[]);
});

test('the controlled sprite replaces the host without changing game state or moving any other actors',()=>{
 const state={...createGame('街角',37),members:70,communityLevel:4};
 const before=structuredClone(state);
 const pose={x:1420,y:750,facing:-1,moving:true,stride:-.5,avatar:normalizeAvatar({style:3,hat:1})};
 const frame=getSceneActors(state,1560,false,pose);
 const host=frame.at(-1);
 assert.equal(host.id,'host');
 assert.equal(frame.filter(a=>a.role==='host').length,1);
 for(const [key,value] of Object.entries(pose))assert.deepEqual(host[key],value);
 assert.deepEqual(frame.slice(0,-1),getSceneActors(state,1560,false).filter(a=>a.role!=='host'));
 assert.deepEqual(state,before);
});
