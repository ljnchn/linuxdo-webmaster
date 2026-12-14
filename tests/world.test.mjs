import test from 'node:test';import assert from 'node:assert/strict';
import {ROOM_LAYOUT,createWorld,getSceneActors,getCommunityActors,WORLD_WIDTH,WORLD_HEIGHT} from '../src/world.mjs';
import {computeDayTime} from '../src/world-gl.mjs';
import {createGame,createChallengeGame,applyAction} from '../src/engine.mjs';
const names=['开发调优','国产替代','资源荟萃','文档共建','非我莫属','读书成诗','前沿快讯','网络记忆','福利羊毛','搞七捻三','虫洞广场','运营反馈'];
test('Side view preserves twelve verified community names and one flat world',()=>{assert.deepEqual(ROOM_LAYOUT.map(r=>r.name),names);assert.equal(new Set(ROOM_LAYOUT.map(r=>r.id)).size,12);assert.equal(WORLD_WIDTH,2823);assert.equal(WORLD_HEIGHT,941);});
test('Art rendering is inert, zero-member start is respected, reduced motion and cleanup work',()=>{const media={matches:true,addEventListener(t,f){this.listener=f},removeEventListener(t,f){assert.equal(f,this.listener);this.listener=null}};const originals={matchMedia:globalThis.matchMedia,requestAnimationFrame:globalThis.requestAnimationFrame,cancelAnimationFrame:globalThis.cancelAnimationFrame};let scheduled=0,cancelled=0,draws=0;globalThis.matchMedia=()=>media;globalThis.requestAnimationFrame=()=>++scheduled;globalThis.cancelAnimationFrame=()=>cancelled++;const ctx=new Proxy({},{get(t,p){return t[p]||(()=>draws++)},set(t,p,v){t[p]=v;return true}});const handlers=new Map();const canvas={style:{},getContext:()=>ctx,getBoundingClientRect:()=>({left:0,top:0,width:WORLD_WIDTH,height:WORLD_HEIGHT}),addEventListener:(n,f)=>handlers.set(n,f),removeEventListener:(n,f)=>{assert.equal(handlers.get(n),f);handlers.delete(n)}};const state=createGame(),before=structuredClone(state),visits=[];try{const world=createWorld(canvas,()=>state,(action,name)=>visits.push({action,name}));assert.ok(draws>10);assert.equal(state.members,0);assert.equal(scheduled,0);handlers.get('click')({clientX:1200,clientY:600});assert.deepEqual(visits,[{action:'server',name:'开发调优'}]);world.redraw();assert.deepEqual(state,before);for(const timeSlot of[0,1,2]){state.timeSlot=timeSlot;const copy=structuredClone(state);world.redraw();assert.deepEqual(state,copy);}media.matches=false;media.listener();assert.equal(scheduled,1);world.destroy();assert.equal(handlers.size,0);assert.equal(media.listener,null);assert.ok(cancelled>=2);}finally{Object.assign(globalThis,originals)}});

test('Ambient walkers never stack on the same lane, stay on the brick sidewalk, and are depth-sorted',()=>{
 const busy={...createGame('热闹社区',77),day:12,members:5000,patrons:20,communityLevel:10,events:[],pendingSponsors:[]};
 for(const time of [0,1800,5200,11500,24700,49000]){
  const members=getCommunityActors(busy,time,false);
  assert.ok(members.length>=28,'high-population community populates the full street');
  for(let i=1;i<members.length;i++){
   assert.ok(members[i].y>=members[i-1].y,'members are depth-sorted by y ascending');
  }
  for(const m of members){
   assert.ok(m.y>=720&&m.y<=780,`member ${m.id} stays on brick sidewalk (y=${m.y})`);
  }
  for(let i=0;i<members.length;i++){
   for(let j=i+1;j<members.length;j++){
    const a=members[i],b=members[j];
    const dx=Math.abs(a.x-b.x),dy=Math.abs(a.y-b.y);
    if(dy===0)assert.ok(dx>=150,`same-lane walkers ${a.id} and ${b.id} stay well separated (${dx}px at t=${time})`);
    else assert.ok(dx>=32,`cross-lane walkers ${a.id} and ${b.id} do not stack (${dx}px at t=${time})`);
   }
  }
 }
});

test('Residents do not teleport when events spawn or resolve, and stationary actors do not march in place',()=>{
 const base={...createGame('稳定街区',88),day:6,members:80,communityLevel:5,events:[],pendingSponsors:[]};
 const withEvents={...base,events:[
  {id:'ev-1',kind:'welcome',category:'character',createdDay:1,expiresDay:10},
  {id:'ev-2',kind:'article',category:'character',createdDay:2,expiresDay:10},
  {id:'ev-3',kind:'troublemaker',category:'character',createdDay:3,expiresDay:10},
  {id:'ev-4',kind:'model',category:'world',createdDay:4,expiresDay:10},
  {id:'ev-5',kind:'patron',category:'character',createdDay:5,expiresDay:10},
 ],pendingSponsors:[{id:'sp-1',createdDay:7,expiresDay:14,amount:100,patron:1}]};
 for(const time of [0,3500,9000,15000]){
  const before=getSceneActors(base,time,false).filter(a=>a.role==='resident');
  const after=getSceneActors(withEvents,time,false).filter(a=>a.role==='resident');
  assert.equal(before.length,3);
  assert.deepEqual(after.map(a=>[a.residentId,a.x,a.y]),before.map(a=>[a.residentId,a.x,a.y]),`residents keep exact position at t=${time} when events change`);
 }
 const frame=getSceneActors(base,4500,false);
 const host=frame.find(a=>a.role==='host');
 assert.equal(host.moving,false,'stationary host does not march in place');
 assert.equal(host.facing,0);
 const leadStaff=frame.find(a=>a.id==='staff:benefits:0');
 assert.equal(leadStaff.moving,false,'stationary lead staff does not march in place');
});

test('occupied counters and residents retain clear walking and interaction space during events',()=>{
 let state={...createChallengeGame('街区',919),members:1500,serverId:'city',cash:10000};
 const idle=state;
 for(const activityId of ['benefits-badge-draw','resources-repository']){
  state=applyAction(state,{type:'activity',activityId});
 }
 for(let i=0;i<3;i++)state=applyAction(state,{type:'tick',periods:1});
 for(const s of [idle,state]){
  for(let t=0;t<24000;t+=100){
   const actors=getSceneActors(s,t);
   for(const actor of actors){
    if(actor.role==='member')assert.ok(actor.x>=12&&actor.x+60<=WORLD_WIDTH);
    if(!actor.lead&&actor.role!=='resident')continue;
    for(const other of actors){
     if(other===actor||Math.abs(actor.y-other.y)>90)continue;
     assert.ok(Math.abs(actor.x-other.x)>=56,`${actor.id} and ${other.id} at ${t}ms`);
    }
   }
  }
 }
});

test('a walking cycle alternates strides, plants both feet on pauses and has a stable reduced pose',()=>{
 const s={...createGame(),members:1};
 const steps=Array.from({length:300},(_,i)=>getCommunityActors(s,i*20)[0]);
 for(const direction of [-1,1]){
  const moving=steps.filter(a=>a.facing===direction);
  assert.ok(moving.some(a=>a.stride>.8)&&moving.some(a=>a.stride<-.8));
 }
 assert.ok(steps.some(a=>!a.moving));
 assert.ok(steps.filter(a=>!a.moving).every(a=>a.stride===0));
 assert.deepEqual(getSceneActors(s,0,true),getSceneActors(s,4200,true));
});

test('large communities retain ordinary walkers and the end scene stops their patrols',()=>{
 const busy={...createGame(),members:5000,patrons:250};
 const members=getCommunityActors(busy,1000);
 const patrons=members.filter(person=>person.patron);
 assert.ok(patrons.length>0&&patrons.length<members.length);
 const ended={...busy,gameOver:true};
 assert.deepEqual(getSceneActors(ended,0),getSceneActors(ended,9000));
});

test('computeDayTime maps three game periods continuously from dawn to deep night',()=>{
 const samples=[
  computeDayTime({timeSlot:0},0),
  computeDayTime({timeSlot:0},0.5),
  computeDayTime({timeSlot:0},1),
  computeDayTime({timeSlot:1},0.5),
  computeDayTime({timeSlot:1},1),
  computeDayTime({timeSlot:2},0.5),
  computeDayTime({timeSlot:2},1),
 ];
 for(let i=1;i<samples.length;i++)assert.ok(samples[i]>=samples[i-1],`dayTime must be monotonic (${samples[i-1]} -> ${samples[i]})`);
 assert.ok(samples[0]<0.1,'slot 0 starts near dawn');
 assert.ok(samples[4]>0.6&&samples[4]<0.72,'slot 1 ends around golden sunset');
 assert.ok(samples[6]>0.9,'slot 2 ends in deep night');
});

test('createWorld exposes safe setViewCenter parallax hook without mutating state',()=>{
 const media={matches:true,addEventListener(){},removeEventListener(){}};
 const originals={matchMedia:globalThis.matchMedia,requestAnimationFrame:globalThis.requestAnimationFrame,cancelAnimationFrame:globalThis.cancelAnimationFrame};
 globalThis.matchMedia=()=>media;globalThis.requestAnimationFrame=()=>1;globalThis.cancelAnimationFrame=()=>{};
 const ctx=new Proxy({},{get(t,p){return t[p]||(()=>{})},set(t,p,v){t[p]=v;return true}});
 const canvas={style:{},getContext:()=>ctx,addEventListener(){},removeEventListener(){}};
 const state=createGame(),before=structuredClone(state);
 try{
  const world=createWorld(canvas,()=>state,()=>{},null,undefined,()=>[],undefined,null,{getViewCenter:()=>0.45});
  assert.equal(typeof world.setViewCenter,'function');
  world.setViewCenter(0.1);
  world.setViewCenter(0.85);
  world.setViewCenter(NaN);
  assert.deepEqual(state,before);
  world.destroy();
 }finally{Object.assign(globalThis,originals);}
});
