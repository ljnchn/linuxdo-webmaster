// Activity props use the same street coordinates as the storefronts. Keep the
// centre aisle free for the staff member and their countdown button.
const palette=['#c15340','#e7a53d','#34807e','#5e759e'];

function block(ctx,x,y,w,h,color){
 ctx.fillStyle=color;
 ctx.fillRect(Math.round(x),Math.round(y),w,h);
}

function parcel(ctx,x,y,index,wrapped){
 const ribbon=wrapped?'#ffd36c':'#efcb92';
 block(ctx,x-2,y+29,47,6,'#34243352');
 block(ctx,x,y,42,31,'#52372d');
 block(ctx,x+3,y+3,36,25,wrapped?palette[index]:'#bb7947');
 block(ctx,x+3,y+4,27,21,wrapped?'#ffffff20':'#d99e60');
 block(ctx,x+2,y+8,38,3,'#5434275c');
 block(ctx,x+15,y+2,7,26,ribbon);
 if(wrapped){
  block(ctx,x+6,y-6,11,7,ribbon);block(ctx,x+20,y-6,11,7,ribbon);
  block(ctx,x+3,y+12,36,5,ribbon);
 }else{
  block(ctx,x+25,y+13,10,10,'#fff0cb');block(ctx,x+27,y+16,6,2,'#9a7754');
 }
}

function table(ctx,x,y,cloth){
 block(ctx,x-4,y+58,119,8,'#34243342');
 for(const leg of [x+8,x+95]){
  block(ctx,leg,y+8,11,55,'#543a2e');block(ctx,leg+3,y+10,4,49,'#b4723f');
 }
 block(ctx,x-3,y,118,16,'#573826');block(ctx,x,y+2,112,8,'#ecaa5a');
 block(ctx,x+8,y+3,96,30,cloth);block(ctx,x+8,y+6,96,4,'#ffffff48');
 block(ctx,x+8,y+24,96,3,'#f6d28d');
 for(let i=0;i<5;i++)block(ctx,x+13+i*20,y+33,6,5,'#ffdf9a');
}

export function paintActivity(ctx,building,project,hosting){
 const benefits=building==='benefits';
 const x=benefits?1662:2632;
 if(!hosting){
  parcel(ctx,x,687,0,false);parcel(ctx,x+47,687,1,false);parcel(ctx,x+22,654,2,false);
  return;
 }
 const market=project.activityId==='benefits-market';
 const cloth=benefits?market?'#b74a37':'#a45a35':'#286762';
 table(ctx,x,659,cloth);
 // Pennants mark the transition from preparation to an open event.
 const start=benefits?1660:2270;
 for(let i=0;i<15;i++){
  const bx=start+i*30,by=benefits?505:538;
  const y=by+Math.sin(i*Math.PI/14)*14;
  block(ctx,bx,y,31,3,'#62402c');
  const color=palette[i%4];
  for(let j=0;j<5;j++)block(ctx,bx+5+j*2,y+3+j*4,20-j*4,4,color);
  block(ctx,bx+7,y+4,15,2,'#ffe4af');
 }
 if(benefits){
  parcel(ctx,x+6,628,0,true);parcel(ctx,x+60,628,2,true);
  if(market)parcel(ctx,x+33,591,3,true);
 }else{
  for(let i=0;i<4;i++){
   block(ctx,x+6,650-i*8,36,9,palette[i]);
   block(ctx,x+12,652-i*8,27,4,'#ffe4ae');
  }
  block(ctx,x+50,606,62,49,'#362f34');block(ctx,x+54,610,54,40,'#163646');
  block(ctx,x+41,654,78,6,'#a0917c');
 }
}

function prizeWheel(ctx,t){
 // Trace the existing market wheel. The pointer stays attached to its post.
 const cx=1828,cy=620,angle=t*.00125;
 for(let i=0;i<8;i++){
  const a=angle+i*Math.PI/4;
  ctx.beginPath();ctx.moveTo(cx,cy);ctx.arc(cx,cy,42,a,a+Math.PI/4);ctx.closePath();
  ctx.fillStyle=palette[i%4];ctx.fill();
  const mid=a+Math.PI/8;
  block(ctx,cx+Math.cos(mid)*31-3,cy+Math.sin(mid)*31-3,6,6,'#fff4bd');
 }
 block(ctx,cx-8,cy-8,16,16,'#744629');block(ctx,cx-5,cy-5,10,10,'#ffc963');
 for(let i=0;i<4;i++)block(ctx,cx-8+i*2,cy-49+4*i,16-i*4,4,'#ffdc6c');
}

export function animateActivities(ctx,projects,day,t){
 const {benefits,resources}=projects;
 if(benefits&&day>benefits.startedDay){
  if(benefits.activityId==='benefits-badge-draw')prizeWheel(ctx,t);
  else{
   for(let i=0;i<3;i++){
    const x=1684+i*31,y=570+Math.sin(t*.003+i)*6;
    block(ctx,x,y,4,15,'#fff4a5');block(ctx,x-5,y+5,14,4,'#ffcb50');
   }
  }
 }
 if(resources&&day>resources.startedDay){
  const x=2692,y=615;
  if(resources.activityId==='resources-course'){
   for(let i=0;i<5;i++)block(ctx,x+14+4*i,y+i*2,4,20-4*i,'#8ce4df');
   block(ctx,x,y+25,41,3,'#55808b');block(ctx,x,y+25,1+Math.floor(t/120)%41,3,'#ffd364');
  }else{
   const lines=1+Math.floor(t/550)%5;
   for(let i=0;i<lines;i++)block(ctx,x+i%2*6,y+i*6,[24,34,30,20,32][i],3,i%2?'#ffe391':'#85dacf');
  }
 }
}
