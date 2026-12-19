/* Original pixel characters plus commissioned original environment. Rendering never changes rules. */
import {CHARACTER_ATTENTION_KINDS,BUILDING_UNLOCKS,SERVERS} from './engine.mjs';
import {communityProgress,RESIDENTS,isMentor,lifeOf,buildingMastery} from './community-life.mjs';
import {resolveAtmosphere} from './atmosphere.mjs';
import {createWorldGL,daylightAt} from './world-gl.mjs';
import {prepareStreet} from './street-focus.mjs';
import {AVATAR_OPTIONS,DEFAULT_AVATAR,normalizeAvatar} from './player-profile.mjs';
import {paintActivity,animateActivities} from './street-activities.mjs';
export const WORLD_WIDTH=2823, WORLD_HEIGHT=941;
export const ACTIVITY_PLACES=Object.freeze({benefits:1850,resources:2410});
// The original street retains its coordinates; sharing houses extend it to the right.
// The compact badge pavilion sits in the garden between the server and the market.
export const ORIGINAL_OFFSET=0, DEFAULT_SCENE_CENTER=790;
export const SCENE_BUILDINGS=Object.freeze([
 {id:'board',name:'社区公告',action:'events',x:145,y:460,w:295,h:265,labelX:300,labelY:493},
 {id:'cafe',name:'搞七捻三',action:'hall',x:443,y:355,w:638,h:370,labelX:767,labelY:504},
 {id:'server',name:'开发调优',action:'server',x:1105,y:443,w:235,h:282,labelX:1218,labelY:518},
 {id:'museum',name:'徽章馆',action:'achievements',x:1346,y:430,w:238,h:295,labelX:1465,labelY:589},
 {id:'benefits',name:'福利羊毛',action:'benefits',x:1590,y:295,w:580,h:430,labelX:1887,labelY:480},
 {id:'resources',name:'资源荟萃',action:'resources',x:2210,y:235,w:570,h:490,labelX:2520,labelY:517}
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
const RESIDENT_HOMES=Object.freeze({he:418,juan:2126,ce:2633});
// Leave standing room around residents, the host and each activity counter. Fill the
// street in passes so a small community doesn't form a queue at the left edge.
const WALKER_HOMES=Object.freeze([
 42,109,176,243,310, 524,597,670,
 873,940,1007,1074,1141,1208,1275,1342,1409,1476,1543,1610,1677,1744,
 1942,2015, 2238,2312, 2508,2742
]);
const SLOT_ORDER=Object.freeze([
 6,9,3,12,1,15,18,21,24,27,5,8,22,26,
 10,17,0,25,13,20,4,23,7,16,2,11,14,19
]);
const SIDEWALK_LANES=Object.freeze([724,768,746]);
const COMMUNITY_SLOTS=Object.freeze(SLOT_ORDER.map((k,i)=>Object.freeze({
 x:WALKER_HOMES[k],
 y:SIDEWALK_LANES[k%3],
 amp:12+(i%3)*2,
 period:5400+(i%7)*430,
 phase:((i*0.37+0.13)%1),
})));

// Smooth deterministic walk-pause-walk patrol cycle:
// walks right -> pauses calmly -> walks left -> pauses calmly.
function patrolMotion(time,periodMs,amp,phase,reduced){
 if(reduced||amp<=0)return {offset:0,facing:0,moving:false,stride:0};
 const u=(((time/periodMs)+phase)%1+1)%1;
 const direction=u<.5?1:-1;
 const p=Math.min(1,(u%.5)/Math.min(.38,amp*88/periodMs));
 const progress=p*p*(3-2*p);
 const offset=Math.round(direction*(2*progress-1)*amp);
 const moving=Math.abs(offset)<amp;
 // Each full arm/leg cycle covers roughly 26 world pixels. Ease to a planted
 // pose at either end, including when animation frames are dropped.
 const cycles=Math.max(1,Math.round(amp/13));
 const stride=moving?Math.sin(progress*cycles*Math.PI*2):0;
 return {offset,facing:moving?direction:0,moving,stride};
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
  const motion=patrolMotion(time,6800+(hash%5)*510,12,((hash%1000)/1000),reduced);
  const x=baseX+motion.offset,y=748;
  return {id:`event:${event.id}`,role:'event',eventId:event.id,eventKind:event.kind,category:event.category,
   marker:trouble?'×':CHARACTER_ATTENTION_KINDS.includes(event.kind)?'!':'?',x,y,homeX:baseX,markerX:x+21,markerY:y-103,
   style:trouble?2:hash%14+1,patron:event.kind==='patron',trouble,...motion};
 });
 const sponsors=(state.pendingSponsors||[]).filter(sponsor=>sponsor.expiresDay>state.day);
 if(sponsors.length){
  const motion=patrolMotion(time,10400,12,0.27,reduced);
  const homeX=1640,x=homeX+motion.offset,y=748;
  actors.push({id:'sponsor:pending',role:'sponsor',marker:'coin',x,y,homeX,markerX:x+21,markerY:y-103,style:4,patron:true,trouble:false,sponsorCount:sponsors.length,...motion});
 }
 return actors;
}
function communityActors(state,time,reduced,marked,staff){
 const people=[];
 // Keep full walking envelopes clear so ambient people never blink in/out or overlap
 // marked actors, the host, or each other.
 const blockers=[...getTroublemakerActors(state),...marked];
 const count=Math.min(state.members||0,COMMUNITY_SLOTS.length,14+Math.floor(Math.max(0,(state.members||0)-14)/40));
 // Pedestrians represent a sample of the population, not every patron in a large town.
 const badges=state.patrons?Math.max(1,Math.round(count*state.patrons/state.members)):0;
 for(let i=0;i<COMMUNITY_SLOTS.length&&people.length<count;i++){
  const slot=COMMUNITY_SLOTS[i],baseX=ORIGINAL_OFFSET+slot.x;
  if(blockers.some(actor=>Math.abs((actor.homeX??actor.x)-baseX)<120))continue;
  if(staff.some(actor=>Math.abs(actor.homeX-baseX)<86))continue;
  const motion=patrolMotion(time,slot.period,slot.amp,slot.phase,reduced);
  people.push({id:`member-${i}`,role:'member',x:baseX+motion.offset,y:slot.y,style:i+1,patron:people.length<badges,...motion});
 }
 // Depth-sort by y ascending so back-lane walkers stay cleanly behind front-lane walkers.
 people.sort((a,b)=>a.y-b.y||a.id.localeCompare(b.id));
 return people;
}
// All coordinates are the actual pixel-aligned canvas origins. markerX/markerY
// locate the DOM control above that same character; no second clock is needed.
export function getSceneActors(state,time=0,reduced=false,player=null){
 reduced=reduced||state.gameOver;
 const now=Number.isFinite(time)?time:0,marked=markedActors(state,now,reduced);
 const level=communityProgress(state).level;
 const residents=state.gameOver?[]:RESIDENTS.flatMap((person,index)=>{
  if(level<person.level)return [];
  const homeX=RESIDENT_HOMES[person.id];
  const motion=patrolMotion(now,8800+index*780,34,(index*0.31+0.12)%1,reduced);
  return [{id:'resident:'+person.id,role:'resident',residentId:person.id,x:homeX+motion.offset,y:788,style:person.style,mentor:isMentor(lifeOf(state).stories[person.id]),...motion}];
 });
 const staff=state.gameOver?[]:Object.entries(ACTIVITY_PLACES).flatMap(([building,x])=>{
  const project=lifeOf(state).projects[building],hosting=project&&state.day>project.startedDay;
  return level<BUILDING_UNLOCKS[building]?[]:Array.from({length:project?hosting?4:2:1},(_,i)=>{
   const motion=patrolMotion(now,5300+i*800,i===0?0:8,(i*0.29+0.08)%1,reduced);
   const homeX=x+[0,74,148,-74][i];
   return {id:`staff:${building}:${i}`,role:'staff',building,lead:i===0,homeX,x:homeX+motion.offset,y:hosting?690+i%2*26:700+i%2*20,style:4+i,...motion};
  });
 });
 const host={id:'host',role:'host',x:772,y:748,style:0,patron:false,facing:0,moving:false};
 const people=communityActors(state,now,reduced,marked,staff);
 if(!player)return [...people,host,...marked,...staff,...residents];
 // The playable host must stay visible when crossing a busy lane. Interactive
 // event and resident controls remain above the sprite on their own DOM layer.
 Object.assign(host,player);
 return [...people,...marked,...staff,...residents,host];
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

// Decode the same warm-window and cool-LED channels once for the Canvas path.
// Keep each zone separate so a closed building doesn't glow through its scaffolding.
function canvasLights(mask){
 const layer=document.createElement('canvas');
 layer.width=mask.naturalWidth;layer.height=mask.naturalHeight;
 const g=layer.getContext('2d',{willReadFrequently:true});
 if(!g)return null;
 g.drawImage(mask,0,0);
 const pixels=g.getImageData(0,0,layer.width,layer.height),data=pixels.data;
 for(let i=0;i<data.length;i+=4){
  const warm=data[i+1],led=data[i+2];
  data[i]=warm*.72+led*.08;
  data[i+1]=warm*.47+led*.54;
  data[i+2]=warm*.20+led*.78;
  data[i+3]=255;
 }
 g.putImageData(pixels,0,0);
 return layer;
}

function buildLightingFrame(s,atmosphere,dayFraction,t,reduced){
 const {dayTime,nightStrength}=daylightAt(s,dayFraction);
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
  load,
  serverStress,
  spaceMode:s.serverId==='space',
  zones,
  lights,
  lampOn,
  nightStrength,
 };
}

const rect=(targetCtx,x,y,w,h,c)=>{targetCtx.fillStyle=c;targetCtx.fillRect(Math.round(x),Math.round(y),w,h);};

function playerAccessories(r, avatar, look, hy, color, shade) {
 const p=(x,y,w,h,c)=>r(x,y+hy,w,h,c);
 if(avatar.hat===0){
  p(-4,-11,24,3,'#9b5b21');p(0,-15,15,5,'#efbb4d');p(3,-16,8,2,'#f7d374');
  p(-2,-11,19,1,'#ffde84');p(6,-14,3,2,'#28282a');p(6,-12,3,1,'#fff9ed');
 }else if(avatar.hat===1){
  p(-2,-14,19,6,shade);p(1,-16,13,6,color);p(6,-17,3,1,shade);
  p(1,-10,14,2,'#fff2c7');p(look<0?-6:4,-9,17,2,shade);p(7,-14,2,3,'#ffe9b7');
 }else if(avatar.hat===2){
  p(5,-19,5,4,'#ffefd0');p(2,-16,12,3,color);p(-1,-14,17,6,color);
  for(let x=1;x<16;x+=4)p(x,-13,1,4,shade);
  p(-3,-10,21,4,shade);p(-2,-10,19,1,'#ffffff55');p(12,-9,3,2,'#ffe4a8');
 }else if(avatar.hat===3){
  p(4,-17,2,3,'#522b35');p(0,-15,13,3,'#d55548');p(-4,-13,20,4,'#b93f3f');
  p(-5,-12,4,2,'#b93f3f');p(-2,-10,19,2,'#6e3336');p(-1,-13,7,1,'#f58b62');
  p(12,-12,2,2,'#ffe7a0');
 }
 if(avatar.glasses){
  for(const x of [1+look,9+look]){
   p(x,-4,7,1,'#312a34');p(x,2,7,1,'#312a34');
   p(x,-3,1,5,'#312a34');p(x+6,-3,1,5,'#312a34');p(x+4,-3,2,1,'#fff9da');
  }
  p(7+look,-2,3,1,'#312a34');
 }
}

export function drawAvatarPreview(canvas,avatar){
 canvas.width=108;canvas.height=144;
 const ctx=canvas.getContext('2d');
 if(!ctx)return;
 ctx.imageSmoothingEnabled=false;
 person(ctx,{id:'host',role:'host',style:0,x:30,y:60,avatar:normalizeAvatar(avatar)},0,
  {dayTime:.34,nightStrength:0,weather:'clear'},true);
}

function person(ctx,actor,t,lighting,still){
  const {dayTime,nightStrength,weather}=lighting;
  const r=(x,y,w,h,c)=>rect(ctx,x,y,w,h,c);
  const {x,y,style:i,patron=false,trouble=false,facing=0,moving=false,role='member',residentId=null}=actor;
  const isHost=role==='host';
  const avatar=isHost?(actor.avatar??DEFAULT_AVATAR):null;
  const shirt=avatar&&AVATAR_OPTIONS.shirt[avatar.shirt];
  const c=trouble?'#52616b':shirt?.color??SHIRT_PALETTE[i%SHIRT_PALETTE.length];
  const cShade=trouble?'#3b474f':shirt?.shade??SHIRT_SHADE[i%SHIRT_SHADE.length];
  const skin=avatar?AVATAR_OPTIONS.skin[avatar.skin].color:SKIN_PALETTE[i%SKIN_PALETTE.length];
  const hair=avatar?AVATAR_OPTIONS.hair[avatar.hair].color:HAIR_PALETTE[i%HAIR_PALETTE.length];

  const local=t+actorHash(actor.id)%9200;
  const stride=actor.stride||0, swing=Math.round(2*stride);
  const stepX=swing*facing;
  const dy=Math.abs(stride)>.7?-1:0;
  const breathe=!moving&&!still&&Math.sin(local/780)>0.82?-1:0;
  const blink=!still&&local%4260<130;
  const look=facing;
  const greeting=local%7800;
  const wave=!still&&!moving&&!trouble&&(isHost||actor.lead||role==='event'||role==='resident')&&greeting<1100;

  ctx.save();
  ctx.translate(Math.round(x),Math.round(y));
  ctx.scale(3,3);

  // Directional sun cast shadow on brick sidewalk (leans right in morning, short at midday, leans left at sunset)
  const sunArc=Math.max(0,Math.min(1,dayTime/0.68));
  const weatherSoft=weather==='rain'||weather==='cloudy'?0.45:1;
  const castVis=(1-nightStrength)*weatherSoft;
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

  // Plant one sole while the opposite foot lifts and the torso rises.
  for(const side of [-1,1]){
   const foot=(side<0?1:10)+side*stepX;
   const lift=stride*side>.36?1:0;
   r(foot,16+dy,6,6-dy-lift,'#26354a');r(foot+1,16+dy,3,4-lift,'#435a74');
   r(foot-1+(look>0?1:0),21-lift,7,2,'#241e28');
   r(foot+look,21-lift,4,1,'#70513c');
  }

  // Torso with subtle shading & collar detail
  r(-1,6+dy,18,11,'#2f2e30');
  r(1,6+dy,14,10,c);
  r(1,13+dy,14,3,cShade);
  r(6+look,6+dy,4,2,'#fff4e0');
  r(2,8+dy,2,4,'#ffffff24');
  if(isHost){
   r(7,8+dy,1,8,cShade);r(8,10+dy,1,1,'#fff0b7');r(8,13+dy,1,1,'#fff0b7');
   r(10,8+dy,4,3,'#835435');r(11,8+dy,2,2,'#fff1b3');
  }else if(actor.lead){
   const apron=actor.building==='resources'?'#2c6965':'#924b35';
   r(3,6+dy,2,5,apron);r(11,6+dy,2,5,apron);r(2,10+dy,12,6,apron);
   r(5,12+dy,6,3,'#ffebbd');r(6,13+dy,4,1,apron);
  }

  // Arms swing opposite the legs while walking
  const lArmY=8+dy+Math.sign(swing),rArmY=8+dy-Math.sign(swing);
  r(-4+stepX,lArmY+2,4,5,skin);r(-4,lArmY-1,5,4,c);
  if(wave){
   const lift=Math.min(1,greeting/180,(1100-greeting)/180);
   const reach=Math.round(lift*5),handY=10-Math.round(lift*8);
   r(16,7,5,4,c);r(19,handY,3,11-handY,skin);
   r(18+Math.round(reach*.4+Math.sin(greeting/80)),handY-1,4,4,skin);
  }else{
   r(16-stepX,rArmY+2,4,5,skin);r(16,rArmY-1,4,4,c);
  }

  // Head & hair (gentle breathing offset when standing)
  const hy=dy+breathe;
  if(avatar?.style===2){
   r(-4,-6+hy,5,16,hair);r(14,-6+hy,5,16,hair);
   r(-3,6+hy,1,3,'#ffffff2e');r(17,5+hy,1,4,'#ffffff2e');
  }else if(avatar?.style===3){
   r(-6,-13+hy,7,7,hair);r(-5,-14+hy,5,9,hair);
   r(-5,-12+hy,4,1,'#ffffff40');r(-3,-7+hy,3,2,c);
  }
  r(-2,-9+hy,19,15,hair);
  r(0,-6+hy,15,12,skin);
  r(-2,-11+hy,18,5,hair);
  r(-4,-7+hy,5,7,hair);
  r(14,-6+hy,4,5,hair);
  if(i%3===1){r(-2,-6+hy,5,3,hair);r(2,-6+hy,4,1,hair);}
  if(i%3===2){r(10,-6+hy,5,2,hair);r(13,-5+hy,3,3,hair);}
  if(avatar?.style===1){
   r(-1,-6+hy,10,2,hair);r(0,-4+hy,5,1,hair);r(12,-6+hy,4,2,hair);
   r(1,-7+hy,6,1,'#ffffff33');
  }else if(avatar?.style===2){
   r(0,-6+hy,15,2,hair);r(1,-5+hy,2,2,hair);r(6,-5+hy,3,2,hair);
  }else if(avatar?.style===3){
   r(-2,-7+hy,5,3,hair);r(13,-7+hy,4,3,hair);r(-5,-4+hy,2,3,c);
  }
  r(0,-10+hy,9,1,'#ffffff24');

  // Facial features shift 1px with walking/facing direction + occasional blink
  const eyeH=blink?1:3, eyeY=blink?hy:-2+hy;
  r(3+look,eyeY,2,eyeH,'#2c2a2c');
  r(11+look,eyeY,2,eyeH,'#2c2a2c');
  if(!blink){r(3+look,-2+hy,1,1,'#ffffff88');r(11+look,-2+hy,1,1,'#ffffff88');}
  r(7+look,3+hy,3,1,avatar?.skin>=3?'#5c3030':'#9d5c50');
  if(wave){r(6,2+hy,1,1,'#9d5c50');r(10,2+hy,1,1,'#9d5c50');}
  const blush=avatar?'#ee79625e':'#e6a18b';
  r(2+look,1+hy,3,2,blush);
  r(12+look,1+hy,2,2,blush);

  // Accessories & identity touches
  if(isHost){
   playerAccessories(r,avatar,look,hy,c,cShade);
  }else if(actor.lead){
   r(-2,-13+hy,19,4,'#f5e4b9');r(-3,-10+hy,22,2,actor.building==='resources'?'#2c6965':'#924b35');
   r(6,-12+hy,3,3,'#ecaa40');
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

export function createWorld(canvas,getState,onBuilding,onFrame,sceneUrl='assets/community-sharing-day-v3.png',getGuestNames=()=>[],museumUrl='assets/badge-museum.png',getAtmosphere=null,options={}){
 const ctx=canvas.getContext('2d');canvas.width=WORLD_WIDTH;canvas.height=WORLD_HEIGHT;ctx.imageSmoothingEnabled=false;
 const media=matchMedia('(prefers-reduced-motion: reduce)');let reduced=media.matches,running=true,raf=0,last=0;
 const museum=SCENE_BUILDINGS.find(building=>building.id==='museum');
 const getDayFraction=typeof options?.getDayFraction==='function'?options.getDayFraction:null;
 const getViewCenter=typeof options?.getViewCenter==='function'?options.getViewCenter:null;
 const maskUrl=options?.maskUrl??'assets/scene-light-mask.png';
 const geomUrl=options?.geomUrl??'assets/scene-geom-mask.png';
 const foregroundUrl=options?.foregroundUrl??'assets/scene-foreground.png';
 let viewCenterX=DEFAULT_SCENE_CENTER/WORLD_WIDTH;
 let lastLighting=null,lastLightTime=-Infinity,backdrop=null,lightMap=null,assetsDirty=false;
 let fanAngle=0,lastFanTime=0;
 function refreshArt(){
  if(!running)return;
  if(hudCtx&&!reduced)assetsDirty=true;
  else draw(reduced?0:performance.now());
 }

 // Separate street and sprite layers so both hardware and Canvas renderers can reuse the backdrop.
 const glRenderer=createWorldGL(canvas,{
  width:WORLD_WIDTH,
  height:WORLD_HEIGHT,
  maskUrl,
  geomUrl,
  foregroundUrl,
  onReady:refreshArt,
 });
 let hudCanvas=null,hudCtx=null;
 if(typeof document!=='undefined'&&canvas.parentElement&&canvas.after){
  hudCanvas=document.createElement('canvas');
  hudCanvas.className='world-hud';
  hudCanvas.setAttribute('aria-hidden','true');
  hudCanvas.width=WORLD_WIDTH;hudCanvas.height=WORLD_HEIGHT;
  hudCtx=hudCanvas.getContext('2d');
  if(hudCtx){hudCtx.imageSmoothingEnabled=false;(glRenderer?.canvas??canvas).after(hudCanvas);}
  else hudCanvas=null;
 }

 function loadSprite(url){
  if(typeof Image==='undefined')return null;
  const image=new Image();
  image.onload=()=>{
   if(!running)return;
   // Keep one texel per source pixel. Logical coordinates for actors and hit tests stay fixed.
   if(image===bg&&image.naturalWidth&&image.naturalHeight){
    canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
    ctx.setTransform(canvas.width/WORLD_WIDTH,0,0,canvas.height/WORLD_HEIGHT,0,0);
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
   }
   refreshArt();
  };
  image.src=url;
  return image;
 }
 const bg=loadSprite(sceneUrl),museumImage=loadSprite(museumUrl);
 const geometry=glRenderer?.geometry??(hudCtx&&geomUrl?loadSprite(geomUrl):null);
 if(geometry)geometry.onerror=refreshArt;
 if(!glRenderer&&hudCtx&&maskUrl){
  const map=new Image();
  map.onload=()=>{if(running){lightMap=canvasLights(map);refreshArt();}};
  map.src=maskUrl;
 }
 const r=(x,y,w,h,c)=>rect(ctx,x,y,w,h,c);

 function constructionFence(center){
  // Three timber barricades sit on the paving, leaving the actual roofline and shopfront visible.
  for(const offset of [-158,0,158]){
   const x=center+offset-72,y=658;
   r(x-3,y+63,153,8,'#44291e46');
   for(const post of [x+12,x+118]){
    r(post-4,y-3,21,70,'#49382f');r(post,y,13,61,'#b67842');
    r(post,y,4,59,'#ebba74');r(post+1,y,11,4,'#ffdb90');
    r(post-10,y+59,34,10,'#413634');r(post-7,y+59,28,4,'#776051');
   }
   for(const top of [y+7,y+34]){
    r(x-2,top-2,148,23,'#4b362d');r(x,top,144,17,'#ffcf70');
    for(let stripe=0;stripe<5;stripe++){
     for(let row=0;row<4;row++)r(x+stripe*28+10-row*3,top+row*4,13,4,'#704739');
    }
    r(x,top,144,2,'#fff5c689');r(x,top+15,144,3,'#613b2c6b');
    for(const bolt of [x+16,x+122]){r(bolt,top+7,5,5,'#48372a');r(bolt,top+7,3,2,'#ffedb9');}
   }
  }
 }

 function paintMuseum(target){
  if(museumImage?.naturalWidth)target.drawImage(museumImage,museum.x,museum.y,museum.w,museum.h);
 }
 function paintStreet(s,t,atmosphere){
  if(!backdrop&&hudCtx&&bg?.complete&&bg.naturalWidth===canvas.width&&museumImage?.complete&&(!geometry||geometry.complete)){
   backdrop=prepareStreet(bg,geometry,g=>{
    g.scale(canvas.width/WORLD_WIDTH,canvas.height/WORLD_HEIGHT);
    paintMuseum(g);
   });
  }
  if(backdrop)ctx.drawImage(backdrop,0,0,WORLD_WIDTH,WORLD_HEIGHT);
  else{
   if(bg?.complete&&bg.naturalWidth)ctx.drawImage(bg,0,0,WORLD_WIDTH,WORLD_HEIGHT);
   else r(0,0,WORLD_WIDTH,WORLD_HEIGHT,'#90c9ed');
   paintMuseum(ctx);
  }
  const level=communityProgress(s).level;
  for(const building of SCENE_BUILDINGS.filter(b=>['benefits','resources'].includes(b.id))){
   const required=BUILDING_UNLOCKS[building.id];
   if(level<required){
    constructionFence(building.labelX);
   }else{
    const mastery=buildingMastery(s,building.id).level;
    if(mastery>1){r(building.x+building.w*.28,building.y+building.h*.68,32+mastery*20,26,'#6d5137');for(let i=1;i<mastery;i++)r(building.x+building.w*.28+12+i*18,building.y+building.h*.68+7,10,10,'#f1ca72');}
    const project=lifeOf(s).projects[building.id];
    if(project)paintActivity(ctx,building.id,project,s.day>project.startedDay);
   }
  }
  if(s.serverId==='space'){
   r(1200,277,10,58,'#6a7377');r(1172,266,66,12,'#8ca4ae');r(1182,278,45,10,'#5e7887');
   r(1276,130,28,22,'#d4bd83');r(1239,134,34,13,'#426c8c');r(1307,134,34,13,'#426c8c');
  }
  if(level>=4)for(const x of [380,1050,2160]){
   r(x-5,899,100,8,'#3f32224d');
   for(const leg of [x+8,x+72]){r(leg,879,10,25,'#493931');r(leg+2,882,4,19,'#966846');}
   r(x,872,90,14,'#543c2e');r(x+2,874,86,8,'#b9794d');r(x+2,874,86,3,'#edb16f');
   for(const bolt of [x+11,x+75])r(bolt,877,4,3,'#774627');
  }
  if(level>=6)for(const x of [140,1590,2740]){
   r(x-4,885,68,6,'#46291f66');
   r(x+5,845,50,43,'#693e2c');r(x+8,847,44,38,'#ae6041');r(x+12,850,26,33,'#cc7950');
   r(x,842,60,11,'#6b3e2e');r(x+2,843,56,6,'#e4a167');r(x+5,853,50,4,'#884627');
   for(let j=0;j<7;j++){
    const bx=x+j*9-3,by=829+Math.round(Math.sin(j*2+x)*5);
    r(bx,by,12,844-by,'#315837');r(bx+2,by-2,9,10,'#548141');r(bx+4,by-3,6,5,'#8fae51');
    if(j%2){
     r(bx+2,by-7,9,13,'#c25332');r(bx,by-4,13,7,'#ef8c39');r(bx+3,by-5,6,6,'#ffe180');
    }
   }
  }
  if(lifeOf(s).awards.length){r(590,430,240,35,'#b87538');for(let i=0;i<lifeOf(s).awards.length;i++)r(650+i*45,439,18,18,'#f6d16d');}

  drawFestivalProps(atmosphere.festival,s.timeSlot,t);
 }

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
  function drawStreetMotion(target,lighting,t){
   if(lighting.gameOver)return;
   const still=reduced?0:t;
   // The small roof pennant sits in front of the skyline where the two street panels meet.
   rect(target,1421,383,5,88,'#654737');
   rect(target,1422,383,2,86,'#dfb264');
   rect(target,1419,378,9,8,'#af7035');rect(target,1420,378,6,5,'#ffd26f');
   for(let i=0;i<13;i++){
    const y=390+Math.sin(i*.44-still*.003)*i*.32;
    const h=28-Math.max(0,i-6)*2;
    rect(target,1418-i*3,y,3,h,'#943f30');
    rect(target,1418-i*3,y+2,3,h-5,i<7?'#d15d3a':'#bb492c');
    if(i===3||i===4)rect(target,1418-i*3,y+2,3,h-5,'#f4be51');
   }
   // Coffee steam rises from the machine, behind the hanging lamps.
   for(let i=0;i<3;i++){
    const p=(still/2150+i/3)%1;
    const x=680+Math.sin(p*5+i)*5,y=600-p*30;
    rect(target,x,y,5,4,p<.65?'#fff7db98':'#fff7db54');
    rect(target,x+3,y-4,4,4,'#fff7db66');
   }
   // The vent spins faster under load. Read the nine rack bays from bottom to top.
   const elapsed=Math.max(0,Math.min(100,still-lastFanTime));
   lastFanTime=still;
   fanAngle=reduced?0:(fanAngle+elapsed*(.0012+.003*lighting.load))%(2*Math.PI);
   for(let i=0;i<4;i++){
    const angle=fanAngle+i*Math.PI/2;
    for(let j=0;j<3;j++){
     const radius=5+j*3;
     rect(target,1132+Math.cos(angle+j*.18)*radius,427+Math.sin(angle+j*.18)*radius,4,4,'#adb7b9a8');
    }
   }
   const lit=lighting.spaceMode?9:Math.ceil(lighting.load*9);
   const led=lighting.serverStress>.5?'#ff884f':lighting.serverStress>0?'#ffd071':'#70efff';
   for(let i=0;i<9;i++){
    const y=682-i*12;
    rect(target,1132,y,7,3,i<lit?led:'#354656');
    if(i<lit&&Math.floor(still/180+i*3)%7<2)rect(target,1142,y,3,3,'#fff7ce');
   }
  }

  function drawGroundWeather(target,weather,t){
   const r=(x,y,w,h,c)=>rect(target,x,y,w,h,c);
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
  function drawGuestNames(targetCtx,actors,s){
   const guests=getGuestNames();
   if(!guests.length||s.gameOver)return;
   const walkers=actors.filter(actor=>actor.role==='member').sort((a,b)=>a.x-b.x);
   const player=actors.find(actor=>actor.avatar);
   const count=Math.min(3,walkers.length,guests.length),phase=s.day*3+s.timeSlot;
   targetCtx.save();targetCtx.font='600 16px system-ui';targetCtx.textAlign='center';targetCtx.textBaseline='middle';
   for(let i=0;i<count;i++){
    const walker=walkers[Math.floor(i*walkers.length/count)];
    const name=guests[(phase+i)%guests.length];
    const width=Math.min(184,Math.ceil(targetCtx.measureText(name).width)+18);
    if(player&&Math.abs(player.x-walker.x)<width/2+85)continue;
    const x=Math.max(width/2,Math.min(WORLD_WIDTH-width/2,walker.x+21)),y=walker.y-79;
    rect(targetCtx,x-width/2,y,width,24,'#69583f');rect(targetCtx,x-width/2+2,y+2,width-4,20,'#fff1cd');
    targetCtx.fillStyle='#614b2e';targetCtx.fillText(name,x,y+12,width-12);
   }
   targetCtx.restore();
  }

 function shadeStreet(lighting){
  const {dayTime,nightStrength,lights}=lighting;
  const sunset=Math.max(0,1-Math.abs(dayTime-.62)/.14);
  ctx.save();
  if(sunset){
   ctx.globalAlpha=sunset;
   ctx.globalCompositeOperation='multiply';
   r(0,0,WORLD_WIDTH,WORLD_HEIGHT,'#ffd3a9');
  }
  if(nightStrength){
   ctx.globalAlpha=nightStrength;
   ctx.globalCompositeOperation='multiply';
   const dusk=ctx.createLinearGradient?.(0,0,0,WORLD_HEIGHT);
   if(dusk?.addColorStop){
    dusk.addColorStop(0,'#24345a');dusk.addColorStop(.48,'#7884ae');dusk.addColorStop(1,'#6b79a3');
   }
   r(0,0,WORLD_WIDTH,WORLD_HEIGHT,dusk?.addColorStop?dusk:'#556288');
   ctx.globalCompositeOperation='source-over';
   if(lighting.weather!=='rain')for(let i=0;i<58;i++)r((i*127+54)%WORLD_WIDTH,40+(i*43)%175,3,3,'#fff3c795');
  }
  if(lightMap&&lighting.lampOn>0){
   ctx.save();
   ctx.globalCompositeOperation='lighter';
   ctx.globalAlpha=lighting.lampOn;
   // The two activity venues unlock left-to-right. Exclude their windows when closed.
   const stop=!lighting.zones[5]?1590:!lighting.zones[6]?2210:WORLD_WIDTH;
   ctx.beginPath();ctx.rect(0,0,stop,WORLD_HEIGHT);ctx.clip();
   ctx.drawImage(lightMap,0,0,WORLD_WIDTH,WORLD_HEIGHT);
   ctx.restore();
  }
  ctx.globalCompositeOperation='screen';
  for(const L of lights){
   const radius=L.radius*.77,light=ctx.createRadialGradient?.(L.x,L.y,0,L.x,L.y,radius);
   if(!light?.addColorStop)continue;
   const color=[L.r,L.g,L.b].map(v=>Math.round(v*255)).join(',');
   light.addColorStop(0,`rgba(${color},.84)`);
   light.addColorStop(.38,`rgba(${color},.37)`);
   light.addColorStop(1,`rgba(${color},0)`);
   ctx.globalAlpha=Math.min(1,L.intensity*.65);
   r(L.x-radius,L.y-radius,2*radius,2*radius,light);
  }
  ctx.restore();
 }

 function draw(t=0,force=true){
  if(!running)return;
  const s=getState(),atmosphere=getAtmosphere?getAtmosphere(s):resolveAtmosphere(s);
  const dayFraction=getDayFraction?getDayFraction():0.5;
  if(getViewCenter){const nextCenter=getViewCenter();if(Number.isFinite(nextCenter))viewCenterX=Math.max(0,Math.min(1,nextCenter));}
  const lighting=buildLightingFrame(s,atmosphere,dayFraction,t,reduced);
  lighting.viewCenterX=viewCenterX;
  lighting.parallax=!reduced;
  // Scenery changes only on game updates and festival light cycles. Walking, blinking and
  // precipitation animate independently, without uploading a full street texture each time.
  const cycle=atmosphere.festival==='christmas'?480:0;
  const repaint=force||assetsDirty||!hudCtx||!lastLighting||s!==lastLighting.state||
   (cycle&&Math.floor(t/cycle)!==Math.floor(lastLightTime/cycle));
  const target=hudCtx||ctx;
  if(hudCtx)hudCtx.clearRect(0,0,WORLD_WIDTH,WORLD_HEIGHT);
  let lit=lastLighting?.lit;
  if(repaint||t-lastLightTime>=125&&(glRenderer||lastLighting.dayTime!==lighting.dayTime||lastLighting.nightStrength!==lighting.nightStrength)){
   assetsDirty=false;
   if(repaint)paintStreet(s,t,atmosphere);
   lit=glRenderer?.render(lighting,repaint)??false;
   if(!lit){
    if(!repaint)paintStreet(s,t,atmosphere);
    shadeStreet(lighting);
   }
   lastLightTime=t;
   lastLighting={...lighting,lit,state:s};
  }
  if(bg?.complete&&bg.naturalWidth)drawStreetMotion(target,lighting,t);
  if(s.life?.projects&&!s.gameOver)animateActivities(target,s.life.projects,s.day,reduced?0:t);
  drawGroundWeather(target,atmosphere.weather,t);
  const player=options?.getPlayer?.(t,reduced);
  if(player?.target){
   const x=player.target.x+24,y=player.target.y+67;
   for(const side of [-1,1]){
    rect(target,x+side*15-4,y-3,8,6,'#874521');
    rect(target,x+side*15-3,y-3,6,4,'#ffda78');
    rect(target,x-8,y+side*6,16,3,'#fff7c0');
   }
  }
  const actors=getSceneActors(s,t,reduced,player);
  for(const actor of actors){
   // Keep the player readable where paths cross. Markers stay interactive.
   const gap=player&&actor.role!=='host'?Math.abs(actor.x-player.x):76;
   if(gap<=46)continue;
   if(gap<76){target.save();target.globalAlpha=(gap-46)/30;}
   person(target,actor,t,lighting,reduced||s.gameOver);
   if(actor.mentor){rect(target,actor.x+16,actor.y-56,10,20,'#e9bc56');rect(target,actor.x+11,actor.y-51,20,10,'#f6d886');}
   if(gap<76)target.restore();
  }
  if(hudCtx&&(lighting.nightStrength>0||s.gameOver&&lit)){
   // Cool the sprites at dusk without applying the building normal map to faces.
   hudCtx.save();hudCtx.globalCompositeOperation='source-atop';
   hudCtx.globalAlpha=s.gameOver&&lit ? .48 : lighting.nightStrength*.28;
   rect(hudCtx,0,590,WORLD_WIDTH,300,s.gameOver?'#384453':'#19254e');hudCtx.restore();
  }
  drawSkyFestivalFX(target,atmosphere.festival,s.timeSlot,t);
  drawWeather(target,atmosphere.weather,s.timeSlot,t,!lit);
  drawGuestNames(target,actors,s);
  if(s.gameOver&&!lit)rect(target,0,0,WORLD_WIDTH,WORLD_HEIGHT,'#26313d50');

  onFrame?.(actors);
 }
 const hit=e=>{const b=canvas.getBoundingClientRect();if(!b.width||!b.height)return null;return getSceneBuilding((e.clientX-b.left)/b.width*WORLD_WIDTH,(e.clientY-b.top)/b.height*WORLD_HEIGHT)};
 const click=e=>{const building=hit(e);if(building)onBuilding(building.action,building.name)};
 const move=e=>canvas.style.cursor=hit(e)?'pointer':'default';
 function frame(t){if(!running||reduced)return;if(t-last>=32){draw(t,false);last=t}raf=requestAnimationFrame(frame)}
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
    glRenderer.render(lastLighting,false);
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
