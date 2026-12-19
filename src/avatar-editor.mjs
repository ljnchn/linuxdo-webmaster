import {AVATAR_OPTIONS, DEFAULT_AVATAR, normalizeAvatar, validPlayerName} from './player-profile.mjs';
import {drawAvatarPreview} from './world.mjs';

const fields = {skin:'肤色', hair:'发色', style:'发型', shirt:'上衣', hat:'帽子', glasses:'眼镜'};
const glasses = [{name:'不戴'}, {name:'佩戴'}];

function optionRow(key, selected) {
 const options = key === 'glasses' ? glasses : AVATAR_OPTIONS[key];
 const choices = options.map(({name, color}, i) => {
  const label = color
   ? `<i class="avatar-swatch" aria-hidden="true" style="--swatch:${color}"></i><span class="avatar-color-name">${name}</span>`
   : name;
  return `<label class="avatar-option" title="${name}">
   <input type="radio" name="avatar-${key}" value="${i}" aria-label="${name}"${i===Number(selected)?' checked':''}>
   <span>${label}</span>
  </label>`;
 }).join('');
 return `<div class="avatar-field" data-avatar-field="${key}">
  <span class="field-label" id="avatar-label-${key}">${fields[key]}</span>
  <div class="avatar-options" role="group" aria-labelledby="avatar-label-${key}">${choices}</div>
 </div>`;
}

export function avatarEditorMarkup(avatar) {
 const current = normalizeAvatar(avatar);
 return `<form class="avatar-editor">
  <div class="avatar-preview">
   <canvas width="108" height="144" data-avatar-preview role="img" aria-label="站长外观预览"></canvas>
   <div class="avatar-guide">
    <label class="field-label" for="avatar-name">角色昵称 · 自填 1–10 字</label>
    <input id="avatar-name" type="text" autocomplete="off" required>
    <button class="text-link" type="button" data-avatar-reset>恢复默认</button>
   </div>
  </div>
  <div class="avatar-fields">${Object.keys(fields).map(key=>optionRow(key,current[key])).join('')}</div>
  <p class="prototype-note">点按路面移动，也可以使用 WASD 或方向键。</p>
  <div class="confirm-actions">
   <button class="secondary" type="button" data-avatar-cancel>取消</button>
   <button class="primary" type="button" data-avatar-save>保存角色</button>
  </div>
 </form>`;
}

export function bindAvatarEditor(root, avatar, {onSave, onCancel, defaultName=DEFAULT_AVATAR.name}) {
 const form = root.querySelector('.avatar-editor');
 const canvas = form.querySelector('[data-avatar-preview]');
 const name = form.querySelector('#avatar-name');
 const save = form.querySelector('[data-avatar-save]');
 const draft = normalizeAvatar(avatar, defaultName);
 // User text stays out of the HTML template and is committed only on save.
 name.value = draft.name;
 const preview = () => drawAvatarPreview(canvas, draft);
 const radios = [...form.querySelectorAll('input[type="radio"]')];
 for (const radio of radios) {
  const key = radio.name.slice('avatar-'.length);
  radio.onchange = () => {
   draft[key] = key==='glasses' ? radio.value==='1' : Number(radio.value);
   preview();
  };
 }
 name.oninput = () => name.setCustomValidity('');
 form.querySelector('[data-avatar-reset]').onclick = () => {
  Object.assign(draft, DEFAULT_AVATAR, {name:defaultName});
  name.value = draft.name;
  name.setCustomValidity('');
  for (const radio of radios) {
   radio.checked = Number(draft[radio.name.slice('avatar-'.length)]) === Number(radio.value);
  }
  preview();
 };
 form.querySelector('[data-avatar-cancel]').onclick = () => onCancel();
 // The platform iframe allows script-driven clicks but blocks native form submission.
 name.onkeydown = event => {
  if (event.key==='Enter' && !event.isComposing) {
   event.preventDefault();
   save.click();
  }
 };
 form.onsubmit = save.onclick = event => {
  event.preventDefault();
  const nickname = name.value.trim();
  name.setCustomValidity(validPlayerName(nickname,defaultName) ? '' : '请输入 1–10 个字符的昵称，不能包含控制字符。');
  if (name.reportValidity()) onSave({...draft, name:nickname});
 };
 preview();
}
