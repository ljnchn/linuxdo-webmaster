// Coordinates are canvas origins, not foot positions. Keep the whole sprite
// on the 2823 × 941 street, including the hands at full stride.
const WIDTH = 2823, HEIGHT = 941, FOOT_X = 24, FOOT_Y = 69;
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
const streetX = x => clamp(x, 18, 2756);
const streetY = y => clamp(y, 722, 790);
const movementKeys = new Set(['a','d','w','s','arrowleft','arrowright','arrowup','arrowdown']);
const movementKey = event => {
 const key = event.key?.toLowerCase();
 return movementKeys.has(key) ? key : event.code?.toLowerCase().replace(/^key/,'');
};

// sample() runs on the world's own clock. Moving around never schedules a
// second animation loop or advances the simulation.
export function createPlayerMotion({scene,canvas,canMove,redraw,onStop,initial,keyboard=globalThis.window}) {
 let x = streetX(Number.isFinite(initial?.x) ? Math.round(initial.x) : 772);
 let y = streetY(Number.isFinite(initial?.y) ? Math.round(initial.y) : 748);
 let lastTime, target = null, reduced = false, dirty = false;
 let facing = 0, distance = 0;
 const held = new Set();

 function follow(center=false) {
  const {clientWidth,scrollWidth,scrollLeft} = scene;
  if (!clientWidth || scrollWidth <= clientWidth) return;
  const px = (x + FOOT_X) * scrollWidth / WIDTH;
  const margin = Math.min(160, clientWidth * .25);
  const left = center ? px - clientWidth/2 : clamp(scrollLeft, px - clientWidth + margin, px - margin);
  const next = clamp(Math.round(left), 0, scrollWidth - clientWidth);
  if (next !== scrollLeft) scene.scrollLeft = next;
 }
 function rest() {
  facing = distance = 0;
  if (!dirty) return;
  dirty = false;
  x = Math.round(x);
  y = Math.round(y);
  onStop?.({x,y});
 }
 function stop() {
  held.clear();
  target = null;
  rest();
 }
 function move(nx,ny) {
  nx = streetX(nx);
  ny = streetY(ny);
  if (nx === x && ny === y) return rest();
  distance += Math.hypot(nx-x,ny-y);
  facing = Math.sign(nx-x);
  x = nx;
  y = ny;
  dirty = true;
  follow();
 }
 function walk(step) {
  if (target) {
   const dx = target.x-x, dy = target.y-y, remaining = Math.hypot(dx,dy);
   if (remaining <= step) {
    move(target.x,target.y);
    stop();
   } else move(x+step*dx/remaining,y+step*dy/remaining);
  } else {
   const dx = Number(held.has('d') || held.has('arrowright')) - Number(held.has('a') || held.has('arrowleft'));
   const dy = Number(held.has('s') || held.has('arrowdown')) - Number(held.has('w') || held.has('arrowup'));
   const amount = dx && dy ? step * Math.SQRT1_2 : step;
   move(x+amount*dx,y+amount*dy);
  }
 }
 function sample(time, reduce) {
  reduced = reduce;
  const dt = clamp(time - (lastTime ?? time),0,80);
  lastTime = time;
  if (target || held.size) {
   if (!canMove()) stop();
   else if (reduced && target) walk(Infinity);
   else if (!reduced && dt > 0) walk(dt * .22);
  }
  const moving = !reduced && distance > 0;
  return {x:Math.round(x),y:Math.round(y),facing:moving?facing:0,moving,
   stride:moving?Math.sin(distance * Math.PI / 32):0,target:target && {...target}};
 }
 function click(event) {
  // attachScenePan already consumes the click after a drag in capture phase.
  if (event.target !== canvas || event.defaultPrevented || event.button || !canMove()) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const px = (event.clientX - rect.left) * WIDTH / rect.width;
  const py = (event.clientY - rect.top) * HEIGHT / rect.height;
  if (!(px >= 0 && px <= WIDTH && py >= 725 && py <= 885)) return;
  held.clear();
  target = {x:streetX(Math.round(px-FOOT_X)),y:streetY(Math.round(py-FOOT_Y))};
  if (reduced) {
   walk(Infinity);
   redraw();
  }
 }
 function keydown(event) {
  const key = movementKey(event);
  if (!movementKeys.has(key) || event.defaultPrevented || event.isComposing ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      event.target?.isContentEditable || /^(input|textarea|select)$/i.test(event.target?.tagName) ||
      event.target?.closest?.('[role="textbox"]') || !canMove()) return;
  if (event.repeat && !held.has(key)) return;
  event.preventDefault();
  const first = !held.size;
  held.add(key);
  target = null;
  // Even a key tap shorter than a frame should produce one small step.
  if (reduced) {
   walk(24);
   redraw();
  } else if (first) walk(6);
 }
 function keyup(event) {
  if (held.delete(movementKey(event)) && !held.size) stop();
 }
 const bindings = [
  [canvas,'click',click], [scene,'pointerdown',stop],
  [keyboard,'keydown',keydown], [keyboard,'keyup',keyup], [keyboard,'blur',stop],
 ];
 for (const [node,type,handler] of bindings) node?.addEventListener(type,handler);
 return {sample,stop,center:()=>follow(true),destroy() {
  stop();
  for (const [node,type,handler] of bindings) node?.removeEventListener(type,handler);
 }};
}
