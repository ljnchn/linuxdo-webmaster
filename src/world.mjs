/* Original pixel characters plus commissioned original environment. Rendering never changes rules. */
import {CHARACTER_ATTENTION_KINDS,BUILDING_UNLOCKS,SERVERS} from './engine.mjs';
import {communityProgress,RESIDENTS,isMentor,lifeOf,buildingMastery} from './community-life.mjs';
import {resolveAtmosphere} from './atmosphere.mjs';
import {createWorldGL,computeDayTime} from './world-gl.mjs';
export const WORLD_WIDTH=2823, WORLD_HEIGHT=941;
export const ACTIVITY_PLACES=Object.freeze({benefits:1850,resources:2410});
// The original street retains its coordinates; sharing houses extend it to the right.
// The compact badge pavilion sits in the garden between the server and the market.
export const ORIGINAL_OFFSET=0, DEFAULT_SCENE_CENTER=790;
export const SCENE_BUILDINGS=Object.freeze([
 {id:'board',name:'社区公告',action:'events',x:145,y:460,w:295,h:265,labelX:290,labelY:512},
 {id:'cafe',name:'搞七捻三',action:'hall',x:443,y:355,w:638,h:370,labelX:790,labelY:504},
 {id:'server',name:'开发调优',action:'server',x:1105,y:443,w:235,h:282,labelX:1224,labelY:518},
 {id:'museum',name:'徽章馆',action:'achievements',x:1346,y:430,w:238,h:295,labelX:1465,labelY:562},
 {id:'benefits',name:'福利羊毛',action:'benefits',x:1590,y:295,w:580,h:430,labelX:1890,labelY:488},
 {id:'resources',name:'资源荟萃',action:'resources',x:2210,y:235,w:570,h:490,labelX:2514,labelY:488}
].map(Object.freeze));
export function getSceneBuilding(x,y){
 if(!Number.isFinite(x)||!Number.isFinite(y))return null;
 return SCENE_BUILDINGS.find(b=>x>=b.x&&x<=b.x+b.w&&y>=b.y&&y<=b.y+b.h)||null;
}
// Legacy static projection for callers that have not moved to getSceneActors.
// The canvas and moving markers use the shared projection below instead.
export function getTroublemakerActors(state){
 if(state.gameOver)return [];
 const positions=[910,1200,600,1360,220,1520,70,1035];
 return (state.events||[]).filter(e=>e.kind==='troublemaker'&&e.expiresDay>state.day)
  .slice().sort((a,b)=>a.createdDay-b.createdDay||a.id.localeCompare(b.id)).slice(0,8)
  .map((event,i)=>({eventId:event.id,x:positions[i],y:748}));
}
// Each event keeps its own walking space until it disappears. Layout is transient
// presentation state, keyed by the game's immutable seed, never by array index or
// RNG. Keeping live reservations avoids reassigning survivors when a card closes.
const EVENT_HOMES=Object.freeze([910,1200,600,1360,220,1520,70,1035]);
// Residents stroll in calm dedicated neighborhoods clear of event slots so events
// appearing or resolving never cause them to teleport sideways.
const RESIDENT_HOMES=Object.freeze({he:410,juan:2020,ce:2470});
// 34 pre-spaced sidewalk slots (77px apart horizontally, staggered across 3 brick-sidewalk
// depth lanes y=724/746/768 — never trampling the foreground flowerbed at y>=860).
// Ordering places the first 10 along the main street, 10..13 in the right extension (>1672),
// and 14..33 evenly interleaved across the full street with zero pairwise stacking.
const SLOT_ORDER=Object.freeze([
 2,5,8,11,14,17,1,4,10,13,
 22,25,29,32,
 0,3,6,7,9,12,15,16,18,19,20,21,23,24,26,27,28,30,31,33
]);
const SIDEWALK_LANES=Object.freeze([724,768,746]);
const COMMUNITY_SLOTS=Object.freeze(SLOT_ORDER.map((k,i)=>Object.freeze({
 x:140+k*77,
 y:SIDEWALK_LANES[k%3],
 amp:16+(i%3)*2,
 period:11800+(i%7)*1450,
 phase:((i*0.37+0.13)%1),
})));

// Smooth deterministic walk-pause-walk patrol cycle:
// walks right -> pauses calmly -> walks left -> pauses calmly.
function patrolMotion(time,periodMs,amp,phase,reduced){
 if(reduced||amp<=0)return {offset:0,facing:0,moving:false};
 const u=(((time/periodMs)+phase)%1+1)%1;
 const walkSpan=0.38;
 if(u<walkSpan){
  const p=u/walkSpan,s=p*p*(3-2*p),speed=6*p*(1-p)/walkSpan;
  return {offset:Math.round((-1+2*s)*amp),facing:1,moving:speed>0.35};
 }
 if(u<0.5){
  return {offset:Math.round(amp),facing:0,moving:false};
 }
 if(u<0.5+walkSpan){
  const p=(u-0.5)/walkSpan,s=p*p*(3-2*p),speed=6*p*(1-p)/walkSpan;
  return {offset:Math.round((1-2*s)*amp),facing:-1,moving:speed>0.35};
 }
 return {offset:Math.round(-amp),facing:0,moving:false};
}

const actorLayouts=new Map();
const actorHash=id=>{let hash=2166136261;for(const char of id)hash=Math.imul(hash^char.codePointAt(0),16777619);return hash>>>0;};
const eventOrder=(a,b)=>(a.createdDay||0)-(b.createdDay||0)||a.id.localeCompare(b.id);
function eventHomes(state,events){
 const key=state.seed??'preview';
 let homes=actorLayouts.get(key);
 if(!homes){homes=new Map();actorLayouts.set(key,homes);if(actorLayouts.size>64)actorLayouts.delete(actorLayouts.keys().next().value);}
 const live=new Set(events.map(event=>event.id));
 for(const id of homes.keys())if(!live.has(id))homes.delete(id);
 const occupied=new Set(homes.values());
 for(const event of events){
  if(homes.has(event.id))continue;
  const day=event.id.match(/-(\d+)$/),preferred=day?Number(day[1])%EVENT_HOMES.length:actorHash(event.id)%EVENT_HOMES.length;
  let slot=preferred;
  while(occupied.has(slot)){slot=(slot+1)%EVENT_HOMES.length;if(slot===preferred){slot=EVENT_HOMES.length;while(occupied.has(slot))slot++;break;}}
  homes.set(event.id,slot);occupied.add(slot);
 }
 return homes;
}
function markedActors(state,time,reduced){
 if(state.gameOver)return [];
 const events=(state.events||[]).filter(event=>event.expiresDay>state.day).slice().sort(eventOrder),homes=eventHomes(state,events);
 const actors=events.map(event=>{
  const hash=actorHash(event.id),slot=homes.get(event.id),trouble=event.kind==='troublemaker';
  const baseX=EVENT_HOMES[slot]??(1940+(slot-EVENT_HOMES.length)*135);
  const motion=patrolMotion(time,9200+(hash%5)*900,12,((hash%1000)/1000),reduced);
  const x=baseX+motion.offset,y=748;
  return {id:`event:${event.id}`,role:'event',eventId:event.id,eventKind:event.kind,category:event.category,
   marker:trouble?'×':CHARACTER_ATTENTION_KINDS.includes(event.kind)?'!':'?',x,y,homeX:baseX,markerX:x+21,markerY:y-103,
   style:trouble?2:hash%14+1,patron:event.kind==='patron',trouble,facing:motion.facing,moving:motion.moving};
 });
 const sponsors=(state.pendingSponsors||[]).filter(sponsor=>sponsor.expiresDay>state.day);
 if(sponsors.length){
  const motion=patrolMotion(time,10400,12,0.27,reduced);
  const x=1730+motion.offset,y=748;
  actors.push({id:'sponsor:pending',role:'sponsor',marker:'coin',x,y,homeX:1730,markerX:x+21,markerY:y-103,style:4,patron:true,trouble:false,sponsorCount:sponsors.length,facing:motion.facing,moving:motion.moving});
 }
 return actors;
}
function communityActors(state,time,reduced,marked){
 const people=[];
 // Keep full walking envelopes clear so ambient people never blink in/out or overlap
 // marked actors, the host, or each other.
 const blockers=[...getTroublemakerActors(state),...marked,{x:772}];
 const count=Math.min(state.members||0,COMMUNITY_SLOTS.length,14+Math.floor(Math.max(0,(state.members||0)-14)/40));
 for(let i=0;i<count;i++){
  const slot=COMMUNITY_SLOTS[i],baseX=ORIGINAL_OFFSET+slot.x;
  if(blockers.some(actor=>Math.abs((actor.homeX??actor.x)-baseX)<120))continue;
  const motion=patrolMotion(time,slot.period,slot.amp,slot.phase,reduced);
  people.push({id:`member-${i}`,role:'member',x:baseX+motion.offset,y:slot.y,style:i+1,patron:i<state.patrons,facing:motion.facing,moving:motion.moving});
 }
 // Depth-sort by y ascending so back-lane walkers stay cleanly behind front-lane walkers.
 people.sort((a,b)=>a.y-b.y||a.id.localeCompare(b.id));
 return people;
}
// All coordinates are the actual pixel-aligned canvas origins. markerX/markerY
// locate the DOM control above that same character; no second clock is needed.
export function getSceneActors(state,time=0,reduced=false){
 const now=Number.isFinite(time)?time:0,marked=markedActors(state,now,reduced);
 const level=communityProgress(state).level;
 const residents=state.gameOver?[]:RESIDENTS.flatMap((person,index)=>{
  if(level<person.level)return [];
  const homeX=RESIDENT_HOMES[person.id];
  // Stay calmly inside a dedicated 62px patrol neighborhood; only tighten if an overflow event intrudes.
  const radius=Math.max(0,Math.min(62,marked.reduce((space,actor)=>Math.min(space,Math.abs(homeX-actor.homeX)-99),62)));
  const motion=patrolMotion(now,18500+index*2600,radius,(index*0.31+0.12)%1,reduced);
  return [{id:'resident:'+person.id,role:'resident',residentId:person.id,x:homeX+motion.offset,y:788,style:person.style,mentor:isMentor(lifeOf(state).stories[person.id]),facing:motion.facing,moving:motion.moving}];
 });
 const staff=state.gameOver?[]:Object.entries(ACTIVITY_PLACES).flatMap(([building,x])=>{
  const project=lifeOf(state).projects[building],hosting=project&&state.day>project.startedDay;
  return level<BUILDING_UNLOCKS[building]?[]:Array.from({length:project?hosting?4:2:1},(_,i)=>{
   const motion=i===0?{offset:0,facing:0,moving:false}:patrolMotion(now,7600+i*1100,8,(i*0.29+0.08)%1,reduced);
   return {id:`staff:${building}:${i}`,role:'staff',x:x+i*58+motion.offset,y:hosting?690+i%2*26:700+i%2*20,style:4+i,facing:motion.facing,moving:motion.moving};
  });
 });
 return [...communityActors(state,now,reduced,marked),{id:'host',role:'host',x:772,y:748,style:0,patron:false,facing:0,moving:false},...marked,...staff,...residents];
}
export function getCommunityActors(state,time=0,reduced=false){
 return getSceneActors(state,time,reduced).filter(actor=>actor.role==='member');
}
export const ROOM_LAYOUT=Object.freeze([
 ['development','开发调优','server'],['alternatives','国产替代','workshop'],['resources','资源荟萃','resources'],['documentation','文档共建','workshop'],['careers','非我莫属','hall'],['reading','读书成诗','workshop'],['news','前沿快讯','workshop'],['memory','网络记忆','workshop'],['benefits','福利羊毛','benefits'],['offtopic','搞七捻三','cafe'],['square','虫洞广场','hall'],['feedback','运营反馈','events']
].map(([id,name,action],i)=>Object.freeze({id,name,action,x:170+(i%4)*340,y:500+Math.floor(i/4)*70,w:260,h:60})));

const SHIRT_PALETTE=Object.freeze(['#e6ac32','#3d86b8','#c4627b','#689975','#8f76b3','#dc754b','#50989a','#c98842','#7b8fb2','#b66b60']);
const SHIRT_SHADE=Object.freeze(['#c98c24','#2c6794','#9e4860','#4d7a5a','#6e588f','#b65836','#3a787b','#a66a2e','#5d7193','#914e46']);
const SKIN_PALETTE=Object.freeze(['#edc196','#f4d4b4','#d4a279']);
const HAIR_PALETTE=Object.freeze(['#292e36','#654532','#423830','#b3674c','#364352']);

function buildLightingFrame(s,atmosphere,dayFraction,t,reduced){
 const dayTime=computeDayTime(s,dayFraction);
 const level=communityProgress(s).level,life=lifeOf(s);
 const popFactor=Math.min(1,Math.log10(Math.max(1,s.members||0)+1)/3.2);
 const liveEvents=s.gameOver?0:(s.events||[]).filter(e=>e.expiresDay>s.day).length;
 const server=SERVERS.find(item=>item.id===s.serverId)||SERVERS[0];
 const load=server?.capacity?Math.min(1.2,(s.members||0)/server.capacity):0;
 const serverStress=load>=0.85?Math.min(1,(load-0.85)/0.2):0;
 const benefitsOpen=level>=BUILDING_UNLOCKS.benefits;
 const resourcesOpen=level>=BUILDING_UNLOCKS.resources;
 const benefitsBusy=!!life.projects?.benefits;
 const resourcesBusy=!!life.projects?.resources;

 // Per-zone emissive multipliers (0=lamp, 1=board, 2=cafe, 3=server, 4=museum, 5=benefits, 6=resources, 7=ground)
 const zones=[
  1.0,
  0.60+(liveEvents>0?0.40:0),
  0.50+0.55*popFactor+(s.mood>=75?0.12:0),
  0.95+(s.serverId==='space'?0.25:0),
  0.55+0.45*Math.min(1,(life.awards?.length||0)*0.22+popFactor*0.65),
  benefitsOpen?(benefitsBusy?1.25:0.74+0.28*popFactor):0.0,
  resourcesOpen?(resourcesBusy?1.25:0.78+0.28*popFactor):0.0,
  1.0,
 ];

 const nightStrength=Math.max(0,Math.min(1,(dayTime-0.56)/0.18));
 const dawnWarm=Math.max(0,1-Math.abs(dayTime-0.03)/0.12)*0.32;
 const rainBoost=atmosphere.weather==='rain'?0.22:0;
 const lampOn=Math.min(1,nightStrength+dawnWarm+rainBoost);
 const lights=[];

 if(lampOn>0.03&&!s.gameOver){
  const sway=reduced?1:(0.96+0.04*Math.sin(t/430));
  // Streetlamps casting warm light pools onto walls, sidewalk & passing walkers
  lights.push({x:81,y:468,radius:220,intensity:0.82*lampOn*sway,r:1.0,g:0.80,b:0.44,skySpill:0.22});
  lights.push({x:2174,y:472,radius:220,intensity:0.82*lampOn*sway,r:1.0,g:0.80,b:0.44,skySpill:0.22});
  // Cafe awning warm spill
  lights.push({x:706,y:585,radius:250,intensity:(0.42+0.34*popFactor)*lampOn,r:1.0,g:0.76,b:0.42,skySpill:0.08});
  // Server shack cyan (or stress amber-red) glow
  lights.push({x:1164,y:628,radius:155,intensity:0.48*lampOn,r:serverStress>0.2?1.0:0.32,g:serverStress>0.2?0.42:0.82,b:serverStress>0.2?0.22:1.0,skySpill:0.06});
  // Badge museum gallery doorway warm spill
  lights.push({x:1465,y:645,radius:175,intensity:(0.42+0.25*popFactor)*lampOn,r:1.0,g:0.80,b:0.48,skySpill:0.08});
  if(benefitsOpen){
   lights.push({x:1885,y:555,radius:benefitsBusy?285:225,intensity:(benefitsBusy?0.78:0.50)*lampOn,r:1.0,g:0.80,b:0.45,skySpill:0.12});
  }
  if(resourcesOpen){
   lights.push({x:2484,y:610,radius:resourcesBusy?275:220,intensity:(resourcesBusy?0.74:0.52)*lampOn,r:1.0,g:0.78,b:0.46,skySpill:0.08});
   lights.push({x:2656,y:410,radius:190,intensity:(resourcesBusy?0.64:0.46)*lampOn,r:1.0,g:0.82,b:0.48,skySpill:0.10});
  }
  // Festival dynamic point lights
  const f=atmosphere.festival;
  if(f==='christmas'){
   const tw=reduced?1:(0.88+0.12*Math.sin(t/310));
   lights.push({x:468,y:668,radius:185,intensity:0.76*lampOn*tw,r:1.0,g:0.82,b:0.44,skySpill:0.15});
   lights.push({x:1612,y:672,radius:170,intensity:0.72*lampOn*tw,r:1.0,g:0.82,b:0.44,skySpill:0.15});
   lights.push({x:750,y:522,radius:210,intensity:0.45*lampOn,r:1.0,g:0.74,b:0.48,skySpill:0.10});
  }else if(f==='spring'){
   for(const lx of [292,765,1222,1880,2498]){
    lights.push({x:lx,y:545,radius:185,intensity:0.64*lampOn,r:1.0,g:0.42,b:0.24,skySpill:0.12});
   }
  }else if(f==='midautumn'){
   lights.push({x:1060,y:155,radius:360,intensity:0.46*nightStrength,r:1.0,g:0.90,b:0.62,skySpill:0.85});
   for(const lx of [765,1880]){
    lights.push({x:lx,y:545,radius:195,intensity:0.58*lampOn,r:1.0,g:0.82,b:0.42,skySpill:0.14});
   }
  }else if(f==='halloween'){
   for(const px of [462,1068,1610,2192]){
    lights.push({x:px,y:736,radius:135,intensity:0.68*lampOn,r:1.0,g:0.56,b:0.16,skySpill:0.08});
   }
  }else if(f==='newyear'&&nightStrength>0.2){
   const phase=reduced?1:(0.5+0.5*Math.sin(t/450));
   lights.push({x:680,y:160,radius:340,intensity:0.58*nightStrength*phase,r:1.0,g:0.86,b:0.44,skySpill:0.92});
   lights.push({x:1480,y:140,radius:340,intensity:0.55*nightStrength*(1-phase*0.5),r:1.0,g:0.55,b:0.46,skySpill:0.92});
   lights.push({x:2120,y:155,radius:340,intensity:0.56*nightStrength*phase,r:0.54,g:0.86,b:1.0,skySpill:0.92});
  }
 }

 return {
  dayTime,
  animTime:reduced?0:t/1000,
  weather:atmosphere.weather,
  festival:atmosphere.festival,
  gameOver:!!s.gameOver,
  serverStress,
  spaceMode:s.serverId==='space',
  zones,
  lights,
  lampOn,
  nightStrength,
 };
}

export function createWorld(canvas,getState,onBuilding,onFrame,sceneUrl='assets/community-sharing-day-v2.png',getGuestNames=()=>[],museumUrl='assets/badge-museum.png',getAtmosphere=null,options={}){
 const ctx=canvas.getContext('2d');canvas.width=WORLD_WIDTH;canvas.height=WORLD_HEIGHT;ctx.imageSmoothingEnabled=false;
 const media=matchMedia('(prefers-reduced-motion: reduce)');let reduced=media.matches,running=true,raf=0,last=0;
 const museum=SCENE_BUILDINGS.find(building=>building.id==='museum');
 const getDayFraction=typeof options?.getDayFraction==='function'?options.getDayFraction:null;
 const getViewCenter=typeof options?.getViewCenter==='function'?options.getViewCenter:null;
 const maskUrl=options?.maskUrl??'assets/scene-light-mask.png';
 const geomUrl=options?.geomUrl??'assets/scene-geom-mask.png';
 const foregroundUrl=options?.foregroundUrl??'assets/scene-foreground.png';
 let viewCenterX=DEFAULT_SCENE_CENTER/WORLD_WIDTH;
 let lastLighting=null;

 // Mount optional WebGL2 lighting + 2.5D parallax compositor + crisp post-lighting HUD overlay
 // In headless/Node test environments or browsers without WebGL2, glRenderer is null and 2D fallback runs cleanly.
 const glRenderer=createWorldGL(canvas,{
  width:WORLD_WIDTH,
  height:WORLD_HEIGHT,
  maskUrl,
  geomUrl,
  foregroundUrl,
  onReady:()=>{if(running)draw(reduced?0:performance.now());},
 });
 let hudCanvas=null,hudCtx=null;
 if(glRenderer&&typeof document!=='undefined'&&glRenderer.canvas?.parentElement){
  hudCanvas=document.createElement('canvas');
  hudCanvas.className='world-hud';
  hudCanvas.setAttribute('aria-hidden','true');
  hudCanvas.width=WORLD_WIDTH;hudCanvas.height=WORLD_HEIGHT;
  hudCtx=hudCanvas.getContext('2d');
  if(hudCtx){hudCtx.imageSmoothingEnabled=false;glRenderer.canvas.after(hudCanvas);}
  else hudCanvas=null;
 }

 function loadSprite(url){
  if(typeof Image==='undefined')return null;
  const image=new Image();
  image.onload=()=>{if(running)draw(reduced?0:performance.now());};
  image.src=url;
  return image;
 }
 const bg=loadSprite(sceneUrl),museumImage=loadSprite(museumUrl);
 const rect=(targetCtx,x,y,w,h,c)=>{targetCtx.fillStyle=c;targetCtx.fillRect(Math.round(x),Math.round(y),w,h);};
 const r=(x,y,w,h,c)=>rect(ctx,x,y,w,h,c);

 function person(actor,t,dayTime=0.25,weather='clear'){
  const {x,y,style:i,patron=false,trouble=false,facing=0,moving=false,role='member',residentId=null}=actor;
  const isHost=role==='host';
  const c=trouble?'#52616b':isHost?'#e89a2c':SHIRT_PALETTE[i%SHIRT_PALETTE.length];
  const cShade=trouble?'#3b474f':isHost?'#c4781c':SHIRT_SHADE[i%SHIRT_SHADE.length];
  const skin=SKIN_PALETTE[i%SKIN_PALETTE.length];
  const hair=HAIR_PALETTE[i%HAIR_PALETTE.length];

  // Only step legs & bob body when actually moving! Stationary/paused actors breathe gently & blink.
  const gait=moving&&!reduced?Math.floor(t/155+i)%4:0;
  const leftStep=gait===1?1:gait===3?-1:0;
  const rightStep=-leftStep;
  const bob=moving&&!reduced&&(gait===1||gait===3)?-1:0;
  const breathe=!moving&&!reduced&&Math.sin(t/950+i*1.7)>0.72?-1:0;
  const blink=!reduced&&((Math.floor((t+i*730)/140)%31)===0);
  const look=facing; // -1 left, 0 front, +1 right
  const dy=bob;

  ctx.save();
  ctx.translate(Math.round(x),Math.round(y));
  ctx.scale(3,3);

  // Directional sun cast shadow on brick sidewalk (leans right in morning, short at midday, leans left at sunset)
  const sunArc=Math.max(0,Math.min(1,dayTime/0.68));
  const nightFade=Math.max(0,Math.min(1,(dayTime-0.62)/0.14));
  const weatherSoft=weather==='rain'||weather==='cloudy'?0.45:1;
  const castVis=(1-nightFade)*weatherSoft;
  if(castVis>0.08){
   const skew=Math.round((0.5-sunArc)*18); // +9px right at dawn, 0 at noon, -9px left at sunset
   const sx=skew>=0?-2:-2+skew, sw=20+Math.abs(skew);
   const alpha=Math.round(castVis*38).toString(16).padStart(2,'0');
   r(sx,20,sw,4,'#221a2d'+alpha);
   if(Math.abs(skew)>=4)r(skew>0?12:-4+skew,19,Math.abs(skew)+4,3,'#221a2d'+Math.round(castVis*24).toString(16).padStart(2,'0'));
  }

  // Soft two-tier ground contact shadow (stays anchored on sidewalk while character bobs)
  r(-5,20,24,4,'#29202630');
  r(-2,21,18,2,'#1e161d44');

  // Legs & shoes with natural 4-frame stride
  const lLegH=6+(leftStep>0?1:0), rLegH=6+(rightStep>0?1:0);
  r(1,16+dy,6,lLegH,'#2b3c52');r(2,16+dy,2,lLegH-1,'#3a506b');
  r(10,16+dy,6,rLegH,'#2b3c52');r(11,16+dy,2,rLegH-1,'#3a506b');
  r(0+(look<0?-1:0),21+dy+(leftStep>0?1:0),7,2,'#20252d');
  r(10+(look>0?1:0),21+dy+(rightStep>0?1:0),7,2,'#20252d');

  // Torso with subtle shading & collar detail
  r(-1,6+dy,18,11,'#2f2e30');
  r(1,6+dy,14,10,c);
  r(1,13+dy,14,3,cShade);
  r(6+look,6+dy,4,2,'#fff4e0');

  // Arms swing opposite the legs while walking
  const lArmY=8+dy+(rightStep>0?1:rightStep<0?-1:0);
  const rArmY=8+dy+(leftStep>0?1:leftStep<0?-1:0);
  r(-4,lArmY,5,7,skin);r(-4,lArmY-1,5,4,c);
  r(16,rArmY,4,7,skin);r(16,rArmY-1,4,4,c);

  // Head & hair (gentle breathing offset when standing)
  const hy=dy+breathe;
  r(-2,-9+hy,19,15,hair);
  r(0,-6+hy,15,12,skin);
  r(-2,-11+hy,18,5,hair);
  r(-4,-7+hy,5,7,hair);
  r(14,-6+hy,4,5,hair);

  // Facial features shift 1px with walking/facing direction + occasional blink
  const eyeH=blink?1:3, eyeY=blink?hy:-2+hy;
  r(3+look,eyeY,2,eyeH,'#2c2a2c');
  r(11+look,eyeY,2,eyeH,'#2c2a2c');
  if(!blink){r(3+look,-2+hy,1,1,'#ffffff88');r(11+look,-2+hy,1,1,'#ffffff88');}
  r(7+look,3+hy,3,1,'#a96959');
  r(2+look,1+hy,3,2,'#e6a18b');
  r(12+look,1+hy,2,2,'#e6a18b');

  // Accessories & identity touches
  if(isHost){
   // Stationmaster golden cap with Linux.do badge pin
   r(-4,-11+hy,24,3,'#b97c21');r(0,-15+hy,15,5,'#efbb4d');r(3,-16+hy,8,2,'#f7d374');
   r(6,-13+hy,3,2,'#28282a');r(6,-11+hy,3,1,'#fff9ed');
  }else if(residentId){
   // Distinct scarf for named residents (Neo / 神墨 / 诸葛亮)
   const scarf=residentId==='he'?'#e6b647':residentId==='juan'?'#5ba09e':'#d96c52';
   r(0,5+dy,16,2,scarf);r(11+look,6+dy,3,4,scarf);
  }else if(i%5===0){
   r(-4,-11+hy,24,3,'#b97c21');r(0,-15+hy,15,5,'#efbb4d');r(3,-16+hy,8,2,'#f4ca65');
  }else if(i%5===1){
   r(0+look,-3+hy,7,5,'#25323d');r(9+look,-3+hy,7,5,'#25323d');r(2+look,-2+hy,3,2,'#b7d6de');r(11+look,-2+hy,3,2,'#b7d6de');r(7+look,-2+hy,2,1,'#25323d');
  }else if(i%5===3){
   // Cozy knitted scarf
   r(1,5+dy,14,2,'#f0d8a8');r(2,7+dy,3,3,'#e0be80');
  }

  if(patron){r(4,8+dy,7,7,'#f3cd51');r(6,10+dy,3,3,'#b78525');}
  if(trouble){
   // A coral cap and a discussion note identify the situation, not a villain.
   r(-3,-12+hy,21,5,'#b65640');r(0,-16+hy,16,5,'#df8061');r(3,-18+hy,10,3,'#e6a07d');r(-4,-12+hy,23,2,'#f1b58e');
   r(2,9+dy,13,2,'#9ba8aa');r(7,6+dy,2,11,'#36474c');r(16,8+dy,10,10,'#fff2d6');r(18,10+dy,6,2,'#bf6045');r(21,12+dy,3,2,'#bf6045');r(17,17+dy,3,3,'#fff2d6');
  }
  ctx.restore();
 }

 function draw(t=0){
  if(!running)return;
  const s=getState();r(0,0,WORLD_WIDTH,WORLD_HEIGHT,'#90c9ed');if(bg?.complete&&bg.naturalWidth)ctx.drawImage(bg,0,0,WORLD_WIDTH,WORLD_HEIGHT);
  const level=communityProgress(s).level;
  if(museumImage?.complete&&museumImage.naturalWidth)ctx.drawImage(museumImage,museum.x,museum.y,museum.w,museum.h);
  for(const building of SCENE_BUILDINGS.filter(b=>['benefits','resources'].includes(b.id))){
   const required=BUILDING_UNLOCKS[building.id];
   if(level<required){
    // Clip the construction net to each building's roofline, leaving the sky and garden visible.
    const points=building.id==='benefits'?[[.49,0],[.59,.08],[.61,.2],[1,.46],[1,1],[0,1],[0,.46],[.39,.2],[.41,.08]]:[[0,.18],[.58,.18],[.58,0],[1,0],[1,1],[0,1]];
    ctx.save();ctx.beginPath();points.forEach(([x,y],i)=>{if(i)ctx.lineTo(building.x+x*building.w,building.y+y*building.h);else ctx.moveTo(building.x+x*building.w,building.y+y*building.h);});ctx.closePath();ctx.clip();
    r(building.x,building.y,building.w,building.h,'#7f9992ed');
    for(let x=building.x+12;x<building.x+building.w;x+=45){r(x,building.y,20,building.h,'#ecf2d418');r(x+25,building.y,3,building.h,'#334f4c22');}
    for(let x=building.x+15;x<building.x+building.w;x+=90){r(x-3,building.y,11,building.h,'#6f5b43');r(x,building.y,5,building.h,'#d9b880');}
    for(let y=building.y+50;y<building.y+building.h;y+=90){r(building.x,y,building.w,8,'#735c40');r(building.x,y,building.w,4,'#dfc292');}
    ctx.restore();
    for(let x=building.x;x<building.x+building.w;x+=50){r(x,building.y+building.h-16,28,12,'#d5ad59');r(x+28,building.y+building.h-16,22,12,'#5a5647');}
   }else{
    const mastery=buildingMastery(s,building.id).level;
    if(mastery>1){r(building.x+building.w*.28,building.y+building.h*.68,32+mastery*20,26,'#6d5137');for(let i=1;i<mastery;i++)r(building.x+building.w*.28+12+i*18,building.y+building.h*.68+7,10,10,'#f1ca72');}
    const project=lifeOf(s).projects[building.id];
    if(project)for(let i=0;i<4;i++){
     const x=building.x+70+i*85,y=building.y+building.h-35;
     if(s.day===project.startedDay){r(x,y-10,34,40,'#ad8055');r(x+4,y-6,26,32,'#cfab79');r(x+15,y-6,4,32,'#a77c53');}
     else{r(x,y,55,12,'#cf8049');r(x+5,y+12,8,25,'#73533d');r(x+40,y+12,8,25,'#73533d');r(x+9,y-9,30,9,building.id==='resources'?'#6b8e8b':'#d9b859');}
    }
   }
  }
  if(s.serverId==='space'){
   r(1200,277,10,58,'#6a7377');r(1172,266,66,12,'#8ca4ae');r(1182,278,45,10,'#5e7887');
   r(1276,130,28,22,'#d4bd83');r(1239,134,34,13,'#426c8c');r(1307,134,34,13,'#426c8c');
  }
  if(level>=4)for(const x of [380,1050,2160]){r(x,872,90,12,'#bd8859');r(x+8,884,10,20,'#684d39');r(x+72,884,10,20,'#684d39');}
  if(level>=6)for(const x of [140,1590,2740]){r(x,844,60,45,'#a77554');r(x-8,828,76,22,'#6d985b');for(let i=0;i<5;i++)r(x+5+i*11,822+(i%2)*7,9,9,'#e9b95d');}
  if(lifeOf(s).awards.length){r(590,430,240,35,'#b87538');for(let i=0;i<lifeOf(s).awards.length;i++)r(650+i*45,439,18,18,'#f6d16d');}

  function drawChristmasTree(cx,baseY,t,scale=1){
   const u=Math.max(2,Math.round(4*scale)),p=(dx,dy,w,h,c)=>r(cx+dx*u,baseY+dy*u,w*u,h*u,c);
   const blink=reduced?0:Math.floor(t/480)%3;
   p(-14,0,28,3,'#2f241c38');p(-3,-8,6,9,'#6c472d');p(-2,-8,2,8,'#855a3b');
   const tiers=[[-14,-15,28,8],[-11,-22,22,8],[-8,-28,16,7],[-5,-34,10,7]];
   for(const [x,y,w,h] of tiers){
    p(x-1,y,w+2,h,'#233c2a');p(x,y+1,w,h-1,'#295e3e');
    p(x+1,y+1,Math.ceil(w*.55),h-2,'#36764c');p(x+2,y+1,Math.ceil(w*.28),h-3,'#488d5c');
    p(x,y+h-2,4,2,'#f2f7fb');p(x+w-4,y+h-2,4,2,'#e2ecf5');p(Math.round(x+w*.38),y+h-2,5,2,'#eef5fa');
   }
   p(-2,-38,4,4,'#295e3e');p(-1,-38,2,3,'#488d5c');
   for(const [x,y,w] of [[-11,-11,22],[-8,-18,16],[-5,-25,10]]){p(x,y,w,1,'#f2c96b');p(x+2,y+1,Math.max(2,w-4),1,'#d8a143');}
   const bulbs=[[-9,-12,'#e95346'],[-3,-10,'#ffd966'],[4,-12,'#6ecdf0'],[9,-11,'#fff3c4'],[-6,-19,'#ffd966'],[0,-17,'#e95346'],[6,-19,'#7ad3f0'],[-4,-25,'#fff3c4'],[3,-25,'#e95346'],[0,-31,'#ffd966']];
   for(let i=0;i<bulbs.length;i++){
    const [bx,by,col]=bulbs[i],lit=(i+blink)%3!==0;
    p(bx,by,2,2,lit?col:'#7e5a3b');
    if(lit){ctx.fillStyle=col+'44';ctx.beginPath();ctx.arc(cx+(bx+1)*u,baseY+(by+1)*u,u*2.4,0,Math.PI*2);ctx.fill();}
   }
   ctx.fillStyle='#ffe27a48';ctx.beginPath();ctx.arc(cx,baseY-40*u,u*4.2,0,Math.PI*2);ctx.fill();
   p(-1,-43,2,6,'#f6c945');p(-3,-41,6,2,'#f6c945');p(-1,-41,2,2,'#fff8d6');
   p(-11,-5,6,6,'#c9493f');p(-9,-5,2,6,'#f7d469');p(-11,-3,6,2,'#f7d469');
   p(5,-4,6,5,'#3c8391');p(7,-4,2,5,'#fff1cc');p(5,-2,6,1,'#fff1cc');
   p(-4,-3,5,4,'#e39a3b');p(-2,-3,1,4,'#c9493f');
  }
  function drawSnowman(cx,baseY){
   const u=4,p=(dx,dy,w,h,c)=>r(cx+dx*u,baseY+dy*u,w*u,h*u,c);
   p(-7,0,14,2,'#342a2230');
   p(-5,-8,10,8,'#dce8f2');p(-4,-8,8,7,'#f7fbff');
   p(-4,-14,8,6,'#dce8f2');p(-3,-14,6,5,'#ffffff');
   p(-4,-9,8,2,'#c9483e');p(2,-8,2,4,'#b13930');
   p(-2,-12,1,1,'#2d2a2e');p(1,-12,1,1,'#2d2a2e');p(0,-11,3,1,'#ec7a2c');
   p(-4,-15,8,1,'#3a3130');p(-3,-19,6,4,'#483e3d');p(-3,-16,6,1,'#c9483e');
  }
  function drawLantern(cx,topY,color='#d44638',glow='#ffd67a44'){
   r(cx-1,topY,2,10,'#5d432a');
   r(cx-8,topY+8,16,4,'#e8be59');r(cx-12,topY+12,24,20,color);r(cx-9,topY+14,18,16,'#ef674c');
   r(cx-8,topY+32,16,4,'#e8be59');r(cx-2,topY+36,4,10,'#e2a83c');
   ctx.fillStyle=glow;ctx.beginPath();ctx.arc(cx,topY+22,26,0,Math.PI*2);ctx.fill();
  }
  function drawPumpkin(cx,baseY){
   r(cx-14,baseY-2,28,5,'#2f241c30');
   r(cx-2,baseY-28,4,6,'#4b6b3a');
   r(cx-14,baseY-22,28,22,'#d96c27');r(cx-10,baseY-23,20,23,'#ea8233');
   r(cx-8,baseY-16,4,4,'#fff099');r(cx+4,baseY-16,4,4,'#fff099');
   r(cx-7,baseY-9,14,3,'#fff099');r(cx-3,baseY-9,2,2,'#d96c27');r(cx+2,baseY-9,2,2,'#d96c27');
   ctx.fillStyle='#ffbf4738';ctx.beginPath();ctx.arc(cx,baseY-12,24,0,Math.PI*2);ctx.fill();
  }
  function drawFestivalProps(festival,timeSlot,t){
   if(festival==='christmas'){
    const blink=reduced?0:Math.floor(t/550)%2;
    for(let i=0;i<14;i++){
     const x=548+i*30,sag=Math.round(Math.sin(i/13*Math.PI)*10),y=520+sag;
     r(x,y-2,28,2,'#5e4632');
     const c=['#ffd966','#ef5b4c','#7ad3f0','#fff4c7'][(i+blink)%4];
     r(x+2,y,6,6,c);
     if(timeSlot===2){ctx.fillStyle=c+'3d';ctx.beginPath();ctx.arc(x+5,y+3,14,0,Math.PI*2);ctx.fill();}
    }
    drawChristmasTree(468,754,t,1.18);
    drawChristmasTree(1612,750,t,1.02);
    drawSnowman(1070,756);
   }else if(festival==='spring'){
    for(const [x,y] of [[176,506],[408,506],[534,518],[996,518],[1132,520],[1312,520],[1646,516],[2112,516],[2252,512],[2744,512]])drawLantern(x,y);
   }else if(festival==='newyear'){
    const cols=['#f4c451','#e8694a','#68a8ad','#fff3d1'];
    for(let i=0;i<18;i++){const x=480+i*34,y=498+Math.round(Math.sin(i/17*Math.PI)*14);r(x,y-2,34,2,'#7c5b38');r(x+8,y,14,12,cols[i%4]);r(x+11,y+12,8,5,cols[i%4]);}
   }else if(festival==='midautumn'){
    for(const [x,y] of [[534,518],[996,518],[1646,516],[2112,516]])drawLantern(x,y,'#e5a23c','#ffe38e4d');
   }else if(festival==='halloween'){
    for(const [px,py] of [[462,752],[1068,754],[1332,750],[1610,750],[2192,750]])drawPumpkin(px,py);
   }else if(festival==='sakura'){
    for(const [sx,sy] of [[42,410],[85,375],[128,430],[1410,360],[1465,335],[1520,385],[2775,410]]){
     r(sx,sy,18,12,'#f7bfd1cc');r(sx+6,sy-6,14,10,'#ffd9e5cc');
    }
   }
  }
  function drawSkyFestivalFX(targetCtx,festival,timeSlot,t){
   if(timeSlot!==2)return;
   if(festival==='newyear'){
    const phase=reduced?0:Math.floor(t/900)%3;
    for(const [fx,fy,col] of [[680,150,'#ffe17d'],[1480,125,'#ff9a85'],[2120,145,'#9be3ff']]){
     const rad=18+phase*10;
     for(let a=0;a<8;a++){const ang=a*Math.PI/4;rect(targetCtx,fx+Math.cos(ang)*rad,fy+Math.sin(ang)*rad,5,5,col);}
     rect(targetCtx,fx-2,fy-2,5,5,'#fff9e0');
    }
   }else if(festival==='midautumn'){
    targetCtx.fillStyle='#ffe89c30';targetCtx.beginPath();targetCtx.arc(1060,155,78,0,Math.PI*2);targetCtx.fill();
    targetCtx.fillStyle='#fff0b5';targetCtx.beginPath();targetCtx.arc(1060,155,46,0,Math.PI*2);targetCtx.fill();
    targetCtx.fillStyle='#f3d786';targetCtx.beginPath();targetCtx.arc(1044,143,10,0,Math.PI*2);targetCtx.fill();
    targetCtx.fillStyle='#f3d786';targetCtx.beginPath();targetCtx.arc(1076,168,14,0,Math.PI*2);targetCtx.fill();
   }else if(festival==='halloween'){
    for(let i=0;i<6;i++){
     const bx=((320+i*420+(reduced?0:t*.05*(1+i%2)))%WORLD_WIDTH),by=130+(i%3)*46+Math.round(Math.sin((reduced?0:t/380)+i)*8);
     rect(targetCtx,bx-8,by,6,3,'#251f33');rect(targetCtx,bx-2,by+2,5,4,'#251f33');rect(targetCtx,bx+3,by,6,3,'#251f33');
    }
   }
  }
  function drawGroundWeather(weather,t){
   if(weather==='snow'){
    // Soft, scattered snow drifts resting on the stone curb (drawn behind characters & lit by WebGL2)
    for(let i=0;i<26;i++){
     const x=(i*113+34)%WORLD_WIDTH,w=16+(i*19%26),h=4+(i%3);
     const y=724+(i*7%8);
     r(x,y,w,h,'#f2f8ff68');
     r(x+4,y-2,Math.max(6,w-10),2,'#ffffff52');
    }
   }else if(weather==='rain'){
    const step=reduced?0:t;
    for(let i=0;i<24;i++){
     const rx=(i*123+65)%WORLD_WIDTH,ry=760+(i*37)%90,phase=reduced?1:Math.floor((step/160+i)%4);
     if(phase<3)r(rx-phase*3,ry,6+phase*6,2,'#e5f4ff66');
    }
   }
  }
  function drawWeather(targetCtx,weather,timeSlot,t,applyWash=true){
   if(weather==='cloudy'){if(applyWash)rect(targetCtx,0,0,WORLD_WIDTH,WORLD_HEIGHT,timeSlot===2?'#141e3322':'#9eb4c724');return;}
   if(weather==='snow'){
    if(applyWash)rect(targetCtx,0,0,WORLD_WIDTH,WORLD_HEIGHT,timeSlot===2?'#15254224':'#dfeefb1c');
    const step=reduced?0:t;
    for(let i=0;i<115;i++){
     const layer=i%3,size=layer===0?6:layer===1?4:3;
     const speed=layer===0?0.055:layer===1?0.038:0.025;
     const baseX=(i*251+47)%WORLD_WIDTH;
     const sway=Math.sin(step*0.0014+i*1.7)*(18+layer*10);
     const x=((baseX+sway+step*0.009)%WORLD_WIDTH+WORLD_WIDTH)%WORLD_WIDTH;
     const y=((i*97+step*speed)%WORLD_HEIGHT);
     rect(targetCtx,x,y,size,size,layer===0?'#ffffffdf':layer===1?'#f2f8ffc4':'#e3effaa6');
    }
    return;
   }
   if(weather==='rain'){
    if(applyWash)rect(targetCtx,0,0,WORLD_WIDTH,WORLD_HEIGHT,timeSlot===2?'#0f1b332e':'#5e7b9924');
    const step=reduced?0:t;
    for(let i=0;i<95;i++){
     const x=((i*211+31-step*0.14)%WORLD_WIDTH+WORLD_WIDTH)%WORLD_WIDTH;
     const y=((i*89+step*0.52)%WORLD_HEIGHT);
     rect(targetCtx,x,y,2,14,'#d8eeff88');rect(targetCtx,x-1,y+12,2,6,'#d8eeff55');
    }
    return;
   }
   if(weather==='petals'){
    const step=reduced?0:t;
    for(let i=0;i<72;i++){
     const baseX=(i*239+19)%WORLD_WIDTH;
     const x=((baseX+step*0.032+Math.sin(step*0.002+i)*26)%WORLD_WIDTH+WORLD_WIDTH)%WORLD_WIDTH;
     const y=((i*103+step*(0.032+(i%3)*0.012))%WORLD_HEIGHT);
     const col=['#ffc2d4','#ffdbe7','#f59db8'][i%3];
     rect(targetCtx,x,y,6,4,col);rect(targetCtx,x+2,y+2,4,3,'#fff2f6');
    }
   }
  }
  function drawGuestNames(targetCtx,actors){
   const guests=getGuestNames();
   if(!guests.length||s.gameOver)return;
   const walkers=actors.filter(actor=>actor.role==='member').sort((a,b)=>a.x-b.x);
   const count=Math.min(3,walkers.length,guests.length),phase=s.day*3+s.timeSlot;
   targetCtx.save();targetCtx.font='600 16px system-ui';targetCtx.textAlign='center';targetCtx.textBaseline='middle';
   for(let i=0;i<count;i++){
    const walker=walkers[Math.floor(i*walkers.length/count)];
    const name=guests[(phase+i)%guests.length];
    const width=Math.min(184,Math.ceil(targetCtx.measureText(name).width)+18);
    const x=Math.max(width/2,Math.min(WORLD_WIDTH-width/2,walker.x+21)),y=walker.y-79;
    rect(targetCtx,x-width/2,y,width,24,'#69583f');rect(targetCtx,x-width/2+2,y+2,width-4,20,'#fff1cd');
    targetCtx.fillStyle='#614b2e';targetCtx.fillText(name,x,y+12,width-12);
   }
   targetCtx.restore();
  }

  const atmosphere=getAtmosphere?getAtmosphere(s):resolveAtmosphere(s);
  const dayFraction=getDayFraction?getDayFraction():0.5;
  if(getViewCenter){const nextCenter=getViewCenter();if(Number.isFinite(nextCenter))viewCenterX=Math.max(0,Math.min(1,nextCenter));}
  const lighting=buildLightingFrame(s,atmosphere,dayFraction,t,reduced);
  lighting.viewCenterX=viewCenterX;
  lighting.parallax=!reduced;
  lastLighting=lighting;

  drawGroundWeather(atmosphere.weather,t);
  drawFestivalProps(atmosphere.festival,s.timeSlot,t);
  const actors=getSceneActors(s,t,reduced);
  for(const actor of actors){
   person(actor,t,lighting.dayTime,atmosphere.weather);
   if(actor.mentor){r(actor.x+16,actor.y-56,10,20,'#e9bc56');r(actor.x+11,actor.y-51,20,10,'#f6d886');}
  }

  // Primary path: WebGL2 continuous day/night lighting + emissive mask + dynamic point lights
  const glRendered=glRenderer?glRenderer.render(lighting):false;
  if(glRendered){
   if(hudCtx){
    hudCtx.clearRect(0,0,WORLD_WIDTH,WORLD_HEIGHT);
    drawSkyFestivalFX(hudCtx,atmosphere.festival,s.timeSlot,t);
    drawWeather(hudCtx,atmosphere.weather,s.timeSlot,t,false);
    drawGuestNames(hudCtx,actors);
   }
  }else{
   // Canvas 2D fallback (also used by Node tests and browsers without WebGL2)
   if(s.timeSlot===1)r(0,0,WORLD_WIDTH,WORLD_HEIGHT,'#f3a44d24');
   if(s.timeSlot===2){
    r(0,0,WORLD_WIDTH,WORLD_HEIGHT,'#19244478');
    for(let i=0;i<58;i++)r((i*127+54)%WORLD_WIDTH,40+(i*43)%190,3,3,'#fff3c7');
    for(const L of lighting.lights.slice(0,8)){ctx.fillStyle='#ffd87735';ctx.beginPath();ctx.arc(L.x,L.y,Math.min(60,L.radius*0.28),0,Math.PI*2);ctx.fill();}
   }
   drawSkyFestivalFX(ctx,atmosphere.festival,s.timeSlot,t);
   drawWeather(ctx,atmosphere.weather,s.timeSlot,t,true);
   drawGuestNames(ctx,actors);
   if(s.gameOver)r(0,0,WORLD_WIDTH,WORLD_HEIGHT,'#26313d50');
  }

  onFrame?.(actors);
 }
 const hit=e=>{const b=canvas.getBoundingClientRect();if(!b.width||!b.height)return null;return getSceneBuilding((e.clientX-b.left)/b.width*WORLD_WIDTH,(e.clientY-b.top)/b.height*WORLD_HEIGHT)};
 const click=e=>{const building=hit(e);if(building)onBuilding(building.action,building.name)};
 const move=e=>canvas.style.cursor=hit(e)?'pointer':'default';
 // ~22fps (45ms interval) gives smoother walking while still skipping <35ms bursts
 function frame(t){if(!running||reduced)return;if(t-last>45){draw(t);last=t}raf=requestAnimationFrame(frame)}
 const change=()=>{reduced=media.matches;cancelAnimationFrame(raf);draw(0);if(!reduced)raf=requestAnimationFrame(frame)};
 canvas.addEventListener('click',click);canvas.addEventListener('pointermove',move);media.addEventListener?.('change',change);draw();if(!reduced)raf=requestAnimationFrame(frame);
 return{
  redraw:()=>draw(reduced?0:performance.now()),
  setViewCenter:value=>{
   if(!running||!Number.isFinite(value))return;
   const clamped=Math.max(0,Math.min(1,value));
   if(Math.abs(clamped-viewCenterX)<0.0005)return;
   viewCenterX=clamped;
   if(glRenderer&&lastLighting&&!reduced){
    lastLighting.viewCenterX=viewCenterX;
    glRenderer.render(lastLighting);
   }
  },
  destroy:()=>{
   if(!running)return;
   running=false;
   cancelAnimationFrame(raf);
   canvas.removeEventListener('click',click);
   canvas.removeEventListener('pointermove',move);
   media.removeEventListener?.('change',change);
   glRenderer?.destroy();
   hudCanvas?.remove();
  }
 };
}
