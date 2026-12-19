import {COMMUNITY_LEVELS,communityProgress,communityGoals,RESIDENTS,residentStatus,lifeOf,SPECIALTIES,AWARDS} from './community-life.mjs';
import {operatingForecast,activityStatus,SERVERS} from './engine.mjs';
import {markup} from './markup.mjs';
import {icon} from './icons.mjs';
import {WORLD_WIDTH,WORLD_HEIGHT,ACTIVITY_PLACES} from './world.mjs';
const esc=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const portrait=(person,avatars={})=>`<span class="resident-portrait portrait-${person.id}" aria-hidden="true"><img src="${esc(avatars[person.avatar]||person.avatar)}" alt="" draggable="false"></span>`;
const effects=rewards=>[rewards.mood?`氛围 +${rewards.mood}`:'',rewards.content?`内容 +${rewards.content}`:'',rewards.members?`最多迎接 ${rewards.members} 位`:''].filter(Boolean).join(' · ');
export function goalsMarkup(s){
 const goals=communityGoals(s),next=goals.find(goal=>goal.current<goal.target),progress=communityProgress(s);
 const capacity=SERVERS.find(server=>server.id===s.serverId)?.capacity;
 if(capacity!=null&&s.members>=capacity){
  for(const goal of goals){
   if(goal.action==='registration'&&goal.current<goal.target)goal.action='servers';
  }
 }
 return `<p class="modal-copy">点击任意目标可快速前往对应界面；本局社区等级只升不降。</p><div class="goal-list">${goals.toSorted((a,b)=>Number(a.current>=a.target)-Number(b.current>=b.target)).map(goal=>`<button type="button" class="goal-row ${goal.current>=goal.target?'done':''} ${goal===next?'current':''}" data-action="${goal.action}">${icon(goal.current>=goal.target?'check':'circle')}<span class="goal-copy"><strong>${goal.label}</strong>${goal===next?`<progress class="goal-progress" value="${goal.current}" max="${goal.target}" aria-label="${goal.label}进度"></progress>`:''}</span><small>${goal.current>=goal.target?'已完成':`${goal.current} / ${goal.target}`}</small></button>`).join('')}</div><details class="level-details"><summary>Lv.${progress.level} · ${progress.name}<span>等级路线</span></summary><div class="level-road">${COMMUNITY_LEVELS.map(level=>`<span class="${progress.level>=level.level?'reached':''}">Lv.${level.level} ${level.name}<small>${level.members.toLocaleString('zh-CN')} 位佬友</small></span>`).join('')}</div></details>`;
}
export function residentsMarkup(s,avatars={}){
 return `<div class="resident-list">${RESIDENTS.map(person=>{
  const status=residentStatus(s,person.id),required=COMMUNITY_LEVELS[person.level-1].members;
  const chapter=status.complete?`回访 · 已赴约 ${status.visits} 次`:`第 ${status.step+1} / ${person.steps.length} 章`;
  const when=s.gameOver?'本局已结束':status.wait?`${status.wait} 天后再见`:status.complete?'等你赴约':'可以交谈';
  return `<button type="button" class="resident-row ${status.canAct?'ready':''}" data-resident="${person.id}">${portrait(person,avatars)}<span class="resident-copy"><strong>${person.name}<small>${person.role}</small></strong><span>${status.unlocked?status.title:`社区 Lv.${person.level} 相遇（${required} 位佬友）`}</span><small>${status.unlocked?chapter:`尚未相遇 · 还差 ${Math.max(0,required-s.members)} 位`}</small></span><span class="resident-status">${status.unlocked?when:icon('lock')}${icon('arrow')}</span></button>`;
 }).join('')}</div>`;
}
export function storyMarkup(s,id,avatars={}){
 const status=residentStatus(s,id);
 if(!status.unlocked){const required=COMMUNITY_LEVELS[status.level-1].members;return `<div class="resident-intro">${portrait(status,avatars)}<h3>${status.name} · ${status.role}</h3><p>社区 Lv.${status.level} 相遇 · 需达到 ${required} 位佬友，当前还差 ${Math.max(0,required-s.members)} 位。</p></div>`;}
 const record=lifeOf(s).stories[id];
 const chapter=status.complete?`街区回访 · 已赴约 ${status.visits} 次`:`主线 · 第 ${status.step+1} / ${status.steps.length} 章`;
 const next=s.gameOver?'本局已结束，故事进度留在前局备份里。':status.wait?`还有 ${status.wait} 个游戏日。第 ${s.day+status.wait+1} 天起可以来找${status.name}。`:'';
 const history=(record?.choices??[]).map((id,i)=>{
  const step=status.steps[i],selected=step.options.find(option=>option.id===id);
  return `<li><strong>${esc(step.title)}</strong><span>${esc(selected.label)}</span></li>`;
 }).join('');
 return `<div class="resident-heading">${portrait(status,avatars)}<span><strong>${status.name} · ${status.role}</strong><small>${chapter}</small></span></div>
  ${status.mentor?`<p class="story-perk">社区骨干 · ${status.perk}</p>`:''}
  ${record?`<p class="story-memory">${esc(status.memory)}</p>`:''}
  <h3>${esc(status.title)}</h3>
  ${next?`<p class="info-box">${next}</p>`:`<p class="modal-copy">${esc(status.text)}</p><div class="story-options">${status.options.map(option=>`<button type="button" data-story="${id}" data-story-option="${option.id}" ${s.cash<option.cost?'disabled':''}><strong>${esc(option.label)}</strong><span>${effects(option.rewards)}</span><small>${option.cost?option.cost+' 刀':'免费'}</small>${s.cash<option.cost?`<em class="option-shortage">余额不足，还差 ${option.cost-s.cash} 刀</em>`:''}</button>`).join('')}</div>`}
  ${history?`<details class="story-recollection"><summary>一起做过的事</summary><ol class="story-history">${history}</ol></details>`:''}
  <button type="button" class="secondary full" data-action="residents">查看其他佬友</button>`;
}
export function specialtyMarkup(s){
 const current=lifeOf(s).specialty,unlocked=communityProgress(s).level>=5;
 return `<p class="modal-copy">${s.gameOver?'本局已结束，可查看已选择的特色。':current?'本局特色已确定，持续影响每日经营。':unlocked?'免费选择一项，本局确定后不能更改。':`社区 Lv.5 开放，需先迎接 100 位佬友（当前 ${s.members} 位，还差 ${Math.max(0,100-s.members)} 位）。`}</p><div class="specialty-options">${SPECIALTIES.map(item=>`<button type="button" data-specialty="${item.id}" ${!unlocked||current||s.gameOver?'disabled':''} class="${current===item.id?'chosen':''}"><strong>${item.name}${current===item.id?' ✓':''}</strong><span>${item.description}</span></button>`).join('')}</div>`;
}
export function reviewsMarkup(s){
 const awards=lifeOf(s).awards;
 const progressText=award=>[
  `佬友 ${s.members.toLocaleString('zh-CN')}/${award.members.toLocaleString('zh-CN')}${s.members>=award.members?' ✓':''}`,
  award.mood?`氛围 ${s.mood}/${award.mood}${s.mood>=award.mood?' ✓':''}`:'',
  award.content?`内容 ${s.content}/${award.content}${s.content>=award.content?' ✓':''}`:'',
 ].filter(Boolean).join(' · ');
 return `<p class="modal-copy">${s.gameOver?'本局已结束，未获得的荣誉可在新局挑战。':`每运营满 30 天评选一次。下次在满 ${Math.floor(s.day/30)*30+30} 天时。荣誉在本局保留。`}</p><div class="review-list">${AWARDS.map(award=>`<article class="review-row ${awards.includes(award.id)?'earned':''}"><span class="review-medal" aria-hidden="true">${icon('star')}</span><div><h3>${award.name}</h3><p>${award.description}</p><small>${awards.includes(award.id)?'已获得':progressText(award)}</small></div></article>`).join('')}</div><button type="button" class="secondary full" data-action="specialty">社区特色</button>`;
}
export function financeMarkup(s,serverId=s.serverId,quote=null){
 const data=operatingForecast(s,serverId),amount=value=>value.toFixed(1);
 const balance=s.cash-(quote?.cost??0),days=data.nextSponsorDay-s.day;
 const label=!quote?'可用资金':balance<0?'资金缺口':'付后余额';
 const shortfall=data.maintenance*days-balance;
 const warning=quote&&balance>=0&&shortfall>0
   ?`<p class="option-shortage">距下次赞助结算还有 ${days} 天，按当前人数估算，维护费还差 ${shortfall.toLocaleString('zh-CN')} 刀。</p>`:'';
 return `<div class="finance-summary">
   <span class="${balance<0?'deficit':''}">${label} <b>${Math.abs(balance).toLocaleString('zh-CN')} 刀</b></span>
   <span>赞助日均 <b>+${amount(data.income)}</b></span>
   <span>维护 / 天 <b>−${data.maintenance.toLocaleString('zh-CN')}</b></span>
   <span>租金摊销 / 天 <b>${data.rent?'−'+amount(data.rent):'0'}</b></span>
   <strong class="${data.net<0?'deficit':'surplus'}">预计日均结余 ${data.net>=0?'+':''}${amount(data.net)} 刀</strong>
 </div>${warning}<p class="prototype-note">按当前人数与赞助者估算，不含事件收益。赞助每 7 天结算，需主动领取。${serverId==='space'?'太空数据中心免月租，建设费只收一次。':'租金购买时预付，不会每日再扣。'}</p>
 ${!quote||data.pending?`<div class="info-box">待领取 ${data.pending.toLocaleString('zh-CN')} 刀 · ${days} 天后结算下轮赞助</div><button type="button" class="secondary full" data-action="mail">领取赞助</button>`:''}`;
}
export function renderActivityActors(scene,s){
 for(const [building,x] of Object.entries(ACTIVITY_PLACES)){
  const status=activityStatus(s,building);let button=scene.querySelector('[data-staff="'+building+'"]');
  if(!status.unlocked||s.gameOver){button?.remove();continue;}
  if(!button){button=scene.ownerDocument.createElement('button');button.type='button';button.className='scene-actor activity-actor';button.dataset.staff=building;button.dataset.action=building;button.style.left=(x+21)/WORLD_WIDTH*100+'%';button.dataset.worldX=String(x);scene.append(button);}
  const label=status.project?`${status.project.stage} · ${status.project.remainingDays} 天`:status.remainingDays?`${status.remainingDays} 天后再办`:status.canRun?'可办活动':'查看活动';
  const content=`<span class="actor-marker" aria-hidden="true">${icon(status.project||status.remainingDays?'clock':'plus')}</span><span class="actor-tip" aria-hidden="true">${label}</span>`;
  if(button.dataset.content!==content){markup(button).html=content;button.dataset.content=content;}
  const y=status.project&&s.day>status.project.startedDay?690:700;
  button.style.top=(y-103)/WORLD_HEIGHT*100+'%';button.dataset.worldY=String(y);button.dataset.ready=String(status.canRun);
  button.setAttribute('aria-label',`${building==='benefits'?'福利羊毛':'资源荟萃'}工作人员：${label}，点击查看活动`);
  button.title=status.project?`${status.project.name}，${status.project.remainingDays} 天后自动完成`:'点击工作人员安排活动';
 }
}
export function createLifeView(root,notify){
 const goal=root.querySelector('#life-goal'),scene=root.ownerDocument.querySelector('#resident-actors');
 const buttons=new Map();
 let previous=null,timer;
 return {
  update(s,started){
   root.hidden=!started||s.gameOver;
   const goals=communityGoals(s),next=goals.find(item=>item.current<item.target),progress=communityProgress(s),life=lifeOf(s);
   const label=next?next.label:'全街区目标已完成';
   const text=`<small>成长目标</small><span>${next?`${next.current} / ${next.target}`:icon('check')}</span><strong>${label}</strong>`;
   if(goal.dataset.text!==text){
    markup(goal).html=text;goal.dataset.text=text;
    goal.setAttribute('aria-label',next?`成长目标，${label}，${next.current} / ${next.target}`:label);
    goal.title='点击查看全部成长目标与社区等级路线';
   }
   renderActivityActors(scene,s);
   for(const person of RESIDENTS){
    const status=residentStatus(s,person.id);let button=buttons.get(person.id);
    if(!started||!status.unlocked||s.gameOver){button?.remove();buttons.delete(person.id);continue;}
    if(!button){button=scene.ownerDocument.createElement('button');button.type='button';button.className='resident-scene';button.dataset.resident=person.id;scene.append(button);buttons.set(person.id,button);}
    const content=status.canAct?`<span class="resident-name">${person.name} · ${status.complete?'有约':'可交谈'}</span>`:'';
    if(button.dataset.content!==content){markup(button).html=content;button.dataset.content=content;}
    button.classList.toggle('has-news',status.canAct);button.setAttribute('aria-label',person.name+'，'+(status.canAct?status.title+'，点击交谈':status.wait+' 天后再见'));
   }
   const completed=Object.values(life.completed).reduce((n,v)=>n+v,0),snapshot={level:progress.level,completed,awards:life.awards.length,goals:goals.filter(item=>item.current>=item.target).length};
   const messages=[];
   if(previous){
    if(snapshot.level>previous.level)messages.push(`社区升至 Lv.${snapshot.level} · ${progress.name}`);
    if(snapshot.completed>previous.completed&&s.logs.at(-1)?.text.includes('已完成'))messages.push(s.logs.at(-1).text);
    if(snapshot.awards>previous.awards)messages.push('获得新的月度荣誉');
    if(snapshot.goals>previous.goals){root.classList.add('goal-celebrate');clearTimeout(timer);timer=setTimeout(()=>root.classList.remove('goal-celebrate'),1800);}
   }
   previous=snapshot;
   for(const message of messages.slice(0,2))notify(message);
  },
  positionResidents(actors){
   const player=actors.find(a=>a.avatar);
   for(const actor of actors){
    const button=buttons.get(actor.residentId);
    if(!button)continue;
    button.classList.toggle('near-player',!!player&&Math.abs(player.x-actor.x)<92);
    if(button.dataset.worldX===String(actor.x)&&button.dataset.worldY===String(actor.y))continue;
    button.style.left=(actor.x+21)/WORLD_WIDTH*100+'%';
    button.style.top=(actor.y-86)/WORLD_HEIGHT*100+'%';
    button.dataset.worldX=String(actor.x);button.dataset.worldY=String(actor.y);
   }
  },
  destroy(){clearTimeout(timer);}
 };
}
