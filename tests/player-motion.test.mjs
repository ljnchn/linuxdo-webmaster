import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlayerMotion} from '../src/player-motion.mjs';
import {attachScenePan} from '../src/scene-pan.mjs';

function emit(node,type,fields={}) {
 const event = new Event(type,{cancelable:true});
 for (const [key,value] of Object.entries(fields)) Object.defineProperty(event,key,{value});
 node.dispatchEvent(event);
 return event;
}

function fixture(initial, reduced=false) {
 const keyboard = new EventTarget();
 const scene = Object.assign(new EventTarget(),{
  scrollWidth:2823/2,clientWidth:320,scrollLeft:230,
  classList:{add(){},remove(){}},setPointerCapture(){},hasPointerCapture:()=>false,
 });
 const canvas = new EventTarget();
 canvas.getBoundingClientRect = () => ({left:12-scene.scrollLeft,top:15,width:2823/2,height:941/2});
 const log = {stops:[],redraws:0,enabled:true};
 const motion = createPlayerMotion({scene,canvas,keyboard,initial,
  canMove:()=>log.enabled,redraw:()=>log.redraws++,onStop:p=>log.stops.push(p)});
 const frame = t => motion.sample(t,reduced);
 const key = (name,fields) => emit(keyboard,'keydown',{key:name,...fields});
 const up = name => emit(keyboard,'keyup',{key:name});
 const click = (x,y,fields) => emit(canvas,'click',{clientX:12-scene.scrollLeft+x/2,clientY:15+y/2,...fields});
 frame(0);
 return {motion,frame,scene,canvas,keyboard,log,key,up,click};
}

test('key taps, holding and release use one frame clock and save only stopped positions',()=>{
 const h = fixture();
 assert.deepEqual(h.frame(0),{x:772,y:748,moving:false,facing:0,stride:0,target:null});
 assert.equal(h.key('d').defaultPrevented,true);
 h.up('d');
 const tap = h.frame(0);
 assert.ok(tap.x>772 && !tap.moving);
 assert.deepEqual(h.log.stops,[{x:tap.x,y:748}]);
 h.key('ArrowRight');
 h.key('ArrowRight',{repeat:true});
 const moving = h.frame(48);
 assert.ok(moving.x>tap.x && moving.moving && moving.stride!==0 && moving.facing===1);
 assert.deepEqual(h.frame(48),moving);
 assert.equal(h.log.stops.length,1);
 h.key('w');
 const diagonal = h.frame(96);
 assert.ok(diagonal.x>moving.x && diagonal.y<moving.y);
 h.up('w');
 const right = h.frame(144);
 assert.ok(right.x>diagonal.x && right.y===diagonal.y);
 h.up('ArrowRight');
 h.motion.stop();
 assert.equal(h.frame(200).stride,0);
 assert.deepEqual(h.log.stops.at(-1),{x:right.x,y:right.y});
 assert.equal(h.log.stops.length,2);
 assert.equal(h.log.redraws,0);
});

test('scrolled and scaled ground taps target the feet without reacting to scenery or overlays',()=>{
 const h = fixture();
 h.click(900,600);
 h.click(900,890);
 h.click(900,800,{target:h.scene});
 h.click(900,800,{button:2});
 assert.equal(h.frame(10).target,null);
 h.click(900,840,{pointerType:'touch'});
 const walking = h.frame(60);
 assert.deepEqual(walking.target,{x:876,y:771});
 assert.ok(walking.x>772 && walking.x<876 && walking.moving);
 walking.target.x=42;
 for (let t=110;t<=610;t+=50) h.frame(t);
 assert.deepEqual(h.frame(620),{x:876,y:771,moving:false,facing:0,stride:0,target:null});
 assert.deepEqual(h.log.stops,[{x:876,y:771}]);
 h.click(1000,800);
 h.key('a');
 assert.equal(h.frame(660).target,null);
 assert.equal(h.frame(680).facing,-1);
});

test('shortcuts leave text, IME, modified keys and dialogs alone and clear on blur or disposal',()=>{
 const h = fixture();
 for (const fields of [{target:{tagName:'INPUT'}},{target:{tagName:'textarea'}},{target:{tagName:'SELECT'}},
  {target:{isContentEditable:true}},{isComposing:true},{ctrlKey:true},{metaKey:true},{altKey:true},{shiftKey:true}]) {
  assert.equal(h.key('d',fields).defaultPrevented,false);
 }
 assert.equal(h.key('Enter').defaultPrevented,false);
 assert.equal(h.frame(20).x,772);
 h.key('d');
 const active = h.frame(60);
 h.log.enabled=false;
 assert.equal(h.frame(100).moving,false);
 assert.equal(h.key('ArrowLeft').defaultPrevented,false);
 h.click(1100,800);
 h.log.enabled=true;
 assert.equal(h.frame(140).x,active.x);
 h.key('ArrowLeft');
 emit(h.keyboard,'blur');
 h.key('ArrowLeft',{repeat:true});
 assert.equal(h.frame(180).moving,false);
 h.click(1000,800);
 h.frame(230);
 h.motion.destroy();
 const stopped = h.frame(260);
 assert.equal(stopped.target,null);
 assert.equal(h.key('d').defaultPrevented,false);
 h.click(1100,800);
 assert.deepEqual(h.frame(300),stopped);
});

test('reduced motion moves in discrete steps and clamps both the player and camera',()=>{
 const h = fixture({x:NaN,y:Infinity},true);
 assert.equal(h.frame(0).x,772);
 h.key('s');
 h.key('s',{repeat:true});
 h.up('s');
 assert.equal(h.frame(0).y,790);
 assert.equal(h.log.redraws,2);
 h.click(0,725);
 assert.deepEqual(h.frame(0),{x:18,y:722,moving:false,facing:0,stride:0,target:null});
 assert.equal(h.scene.scrollLeft,0);
 h.click(2823,885);
 assert.deepEqual(h.log.stops.at(-1),{x:2756,y:790});
 assert.equal(h.log.redraws,4);
 assert.equal(h.scene.scrollLeft,h.scene.scrollWidth-h.scene.clientWidth);
 h.scene.scrollLeft=0;
 h.frame(800);
 assert.equal(h.scene.scrollLeft,0);
 h.motion.center();
 assert.equal(h.scene.scrollLeft,h.scene.scrollWidth-h.scene.clientWidth);
 const saved = fixture({x:1000,y:714});
 saved.motion.center();
 assert.equal(saved.scene.scrollLeft,352);
 assert.equal(saved.frame(0).y,722);
});

test('dragging stops camera follow and the scene pan suppresses its trailing click',()=>{
 const h = fixture();
 const detach = attachScenePan(h.scene);
 h.click(1000,800);
 h.frame(40);
 const pointer={pointerId:1,isPrimary:true,button:0,pointerType:'mouse',clientX:150,clientY:420};
 emit(h.scene,'pointerdown',pointer);
 emit(h.scene,'pointermove',{...pointer,clientX:20});
 emit(h.scene,'pointerup',{...pointer,clientX:20});
 const left = h.scene.scrollLeft;
 const click = emit(h.scene,'click',{detail:1});
 assert.ok(click.defaultPrevented);
 assert.equal(h.frame(90).target,null);
 assert.equal(h.scene.scrollLeft,left);
 detach();
});
