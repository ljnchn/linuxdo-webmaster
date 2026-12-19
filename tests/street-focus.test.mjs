import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {decodePNG} from '../scripts/build-light-masks.mjs';
import {splitStreet} from '../src/street-focus.mjs';
import {SCENE_BUILDINGS, WORLD_WIDTH, WORLD_HEIGHT} from '../src/world.mjs';

test('street focus preserves roofs and paving while softening the skyline more than the garden', () => {
 const depths = [0, 76, 96, 112, 220];
 const far = new Uint8ClampedArray(depths.flatMap(z => [128,128,z,220]));
 const data = new Uint8ClampedArray(depths.flatMap(() => [80,155,190,255]));
 splitStreet({data, width:5, height:1}, far);
 assert.ok(data[3] < data[7] && data[7] < data[11] && data[11] < 255);
 assert.deepEqual([...far.slice(4,8)], [80,155,190,255]);
 for (const p of [12,16]) {
  assert.equal(data[p+3], 255);
  assert.equal(far[p+3], 0, 'keep foreground colors out of the blur kernel');
 }
});

test('a missing depth map keeps the street opaque with bounded, neutral edge enhancement', () => {
 const data = new Uint8ClampedArray(5*5*4).fill(255);
 data.set([96,128,160,255], 48);
 splitStreet({data, width:5, height:5});
 const [r,g,b] = data.slice(48,51);
 assert.ok(r < 96 && r >= 76);
 assert.equal(g-r, 32);
 assert.equal(b-g, 32);
 assert.ok(data.every((value,i) => i%4!==3 || value===255));
});

test('the shipped geometry separates the six buildings and market pillars from their surroundings', async () => {
 const {data,width,height} = decodePNG(await readFile(new URL('../public/assets/scene-geom-mask.png', import.meta.url)));
 const depth = (x,y) => data[(Math.floor(y*height/WORLD_HEIGHT)*width + Math.floor(x*width/WORLD_WIDTH))*4+2];
 for (const building of SCENE_BUILDINGS) {
  assert.ok(depth(building.labelX,building.labelY)>110, building.name);
 }
 for (const [x,y] of [[81,465],[1704,570],[1805,556],[1970,556],[2070,560],[1828,618],[2228,688],[800,770]]) {
  assert.ok(depth(x,y)>=110, `sharp street at ${x},${y}`);
 }
 for (const [x,y] of [[450,100],[38,411],[1495,410],[1885,594],[2188,622]]) {
  assert.ok(depth(x,y)<110, `distant scenery at ${x},${y}`);
 }
});
