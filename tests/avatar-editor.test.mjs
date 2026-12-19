import test from 'node:test';
import assert from 'node:assert/strict';
import {avatarEditorMarkup, bindAvatarEditor} from '../src/avatar-editor.mjs';
import {AVATAR_OPTIONS, DEFAULT_AVATAR} from '../src/player-profile.mjs';

function openEditor(avatar, defaultName) {
 const html = avatarEditorMarkup(avatar);
 const radios = [...html.matchAll(/<input type="radio" name="avatar-(\w+)" value="(\d+)"([^>]*)>/g)]
  .map(([,key,value,attrs])=>({name:'avatar-'+key,key,value,checked:attrs.includes(' checked')}));
 const saved = [];
 let draws = 0, cancelled = false;
 const ctx = new Proxy({fillRect(){draws++;}}, {get:(target,key)=>target[key]??(()=>{})});
 const canvas = {getContext:()=>ctx};
 const name = {
  setCustomValidity(message){this.error=message;},
  reportValidity(){return !this.error;},
 };
 const reset = {}, cancel = {}, save = {click(){this.onclick({preventDefault(){}});}};
 const elements = {'[data-avatar-preview]':canvas, '#avatar-name':name, '[data-avatar-reset]':reset,
  '[data-avatar-cancel]':cancel, '[data-avatar-save]':save};
 const form = {querySelector:s=>elements[s],querySelectorAll:()=>radios};
 bindAvatarEditor({querySelector:()=>form}, avatar, {
  defaultName, onSave:value=>saved.push(value), onCancel:()=>{cancelled=true;},
 });
 return {html,radios,name,reset,cancel,save,saved,draws:()=>draws,cancelled:()=>cancelled};
}

test('avatar editor uses labelled radio groups, renders changes locally and discards cancelled edits', () => {
 const avatar = Object.freeze({...DEFAULT_AVATAR,name:'<b>我</b>',shirt:1});
 const h = openEditor(avatar);
 assert.equal(h.name.value, avatar.name);
 assert.ok(!h.html.includes(avatar.name));
 for (const key of ['skin','hair','style','shirt','hat','glasses']) {
  const choices = h.radios.filter(r=>r.key===key);
  assert.equal(choices.length, key==='glasses' ? 2 : AVATAR_OPTIONS[key].length);
  assert.deepEqual(choices.filter(r=>r.checked).map(r=>Number(r.value)),[Number(avatar[key])]);
 }
 const initial = h.draws();
 assert.ok(initial>0);
 h.radios.find(r=>r.key==='hat'&&r.value==='1').onchange();
 assert.ok(h.draws()>initial);
 h.cancel.onclick();
 assert.ok(h.cancelled());
 assert.deepEqual(h.saved,[]);
 assert.equal(avatar.hat,DEFAULT_AVATAR.hat);
});

test('avatar save trims the nickname, validates Unicode length and ignores Enter during composition', () => {
 const h = openEditor(DEFAULT_AVATAR);
 for (const value of ['   ','👤'.repeat(11),'名\u0007字']) {
  h.name.value=value;
  h.save.click();
  assert.ok(h.name.error);
 }
 h.radios.find(r=>r.key==='style'&&r.value==='2').onchange();
 h.radios.find(r=>r.key==='glasses'&&r.value==='1').onchange();
 const nickname = '🌸'.repeat(10);
 h.name.value=' ' + nickname + ' ';
 h.name.oninput();
 h.name.onkeydown({key:'Enter',isComposing:true});
 assert.deepEqual(h.saved,[]);
 h.name.onkeydown({key:'Enter',isComposing:false,preventDefault(){}});
 assert.deepEqual(h.saved,[{...DEFAULT_AVATAR,name:nickname,style:2,glasses:true}]);
});

test('restoring the default avatar updates every choice but still requires explicit save', () => {
 const h = openEditor({...DEFAULT_AVATAR,name:'我',skin:1,hair:1,style:1,shirt:1,hat:1,glasses:true});
 const before = h.draws();
 h.reset.onclick();
 assert.ok(h.draws()>before);
 assert.equal(h.name.value, DEFAULT_AVATAR.name);
 assert.deepEqual(h.saved,[]);
 for (const radio of h.radios) assert.equal(radio.checked,Number(DEFAULT_AVATAR[radio.key])===Number(radio.value));
 h.save.click();
 assert.deepEqual(h.saved,[DEFAULT_AVATAR]);
});

test('a long platform username survives outfit changes and reset while custom names stay limited', () => {
 const defaultName = 'linuxdo_webmaster_2026';
 const initial = openEditor(undefined, defaultName);
 assert.equal(initial.name.value, defaultName);
 initial.radios.find(r=>r.key==='shirt'&&r.value==='2').onchange();
 initial.save.click();
 assert.deepEqual(initial.saved,[{...DEFAULT_AVATAR,name:defaultName,shirt:2}]);

 const edited = openEditor({...initial.saved[0],name:'小站'},defaultName);
 assert.equal(edited.name.value,'小站');
 edited.name.value='linuxdo_webmaster_2027';
 edited.name.oninput();
 edited.save.click();
 assert.ok(edited.name.error);
 assert.deepEqual(edited.saved,[]);
 edited.reset.onclick();
 assert.equal(edited.name.value,defaultName);
 assert.equal(edited.name.error,'');
 edited.save.click();
 assert.deepEqual(edited.saved,[{...DEFAULT_AVATAR,name:defaultName}]);
});
