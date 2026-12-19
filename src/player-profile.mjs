// Cosmetic preferences belong to the player, independently of any one run.
export const DEFAULT_AVATAR = Object.freeze({
 name:'站长', skin:0, hair:0, style:0, shirt:0, hat:0, glasses:false,
});

export const AVATAR_OPTIONS = {
 skin:[
  {name:'杏仁',color:'#edc196'}, {name:'蜜桃',color:'#f9d6bb'},
  {name:'小麦',color:'#d99f72'}, {name:'焦糖',color:'#b77b54'},
  {name:'可可',color:'#8b543e'}, {name:'咖啡',color:'#633d32'},
 ],
 hair:[
  {name:'墨黑',color:'#292e36'}, {name:'栗棕',color:'#704536'},
  {name:'赤陶',color:'#a44931'}, {name:'蜂蜜',color:'#c78b38'},
  {name:'蓝紫',color:'#514674'}, {name:'雾银',color:'#a3a8b1'},
 ],
 style:[{name:'短发'},{name:'侧分'},{name:'长发'},{name:'丸子'}],
 shirt:[
  {name:'日光黄',color:'#e89a2c',shade:'#c4781c'},
  {name:'番茄红',color:'#d75b45',shade:'#a03932'},
  {name:'松石绿',color:'#429e89',shade:'#24695e'},
  {name:'湖水蓝',color:'#418ac1',shade:'#2b5b95'},
  {name:'紫藤',color:'#9875ca',shade:'#664d90'},
  {name:'玫瑰',color:'#db799b',shade:'#aa466e'},
 ],
 hat:[{name:'站长帽'},{name:'棒球帽'},{name:'毛线帽'},{name:'贝雷帽'},{name:'不戴'}],
};

function safeName(name) {
 return typeof name==='string' && name.trim().length>0 &&
  !/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(name);
}

export function validPlayerName(name, defaultName) {
 return safeName(name) && (name===defaultName || [...name].length<=10);
}

export function normalizeAvatar(value, defaultName=DEFAULT_AVATAR.name) {
 const avatar = {...DEFAULT_AVATAR, name:defaultName};
 if (validPlayerName(value?.name,defaultName)) avatar.name = value.name.trim();
 for (const [field, choices] of Object.entries(AVATAR_OPTIONS)) {
  const index = value?.[field];
  if (Number.isInteger(index) && index>=0 && index<choices.length) avatar[field] = index;
 }
 avatar.glasses = value?.glasses===true;
 return avatar;
}

export function createPlayerProfile(storage, owner, username) {
 const defaultName = safeName(username) ? username.trim() : DEFAULT_AVATAR.name;
 // Older platform servers lack a player id. Keep those sessions in memory.
 const key = owner && 'little-community-story:player:v1:' + owner;
 let saved;
 try { if(key)saved = JSON.parse(storage.getItem(key)); } catch {}
 // Old profiles wrote the placeholder even when the player only walked.
 const previousName = saved?.avatar?.name;
 let customName = validPlayerName(previousName) && (saved.customName ?? previousName!==DEFAULT_AVATAR.name);
 let avatar = normalizeAvatar(saved?.avatar, defaultName);
 if (!customName) avatar.name=defaultName;
 const point = saved?.position;
 let position = Number.isFinite(point?.x)&&Number.isFinite(point?.y)?{x:point.x,y:point.y}:undefined;
 function write() {
  if(!key)return false;
  // Keep the live account name out of preferences so it can change on the forum.
  const outfit = customName ? avatar : {...avatar,name:undefined};
  try { storage.setItem(key,JSON.stringify({avatar:outfit,position,customName})); return true; }
  catch { return false; }
 }
 return {
  defaultName,
  get avatar() { return avatar; },
  get position() { return position; },
  dress(value) {
   avatar = normalizeAvatar(value, defaultName);
   customName = avatar.name!==defaultName;
   return write();
  },
  move({x,y}) {
   if (position?.x===x && position?.y===y) return true;
   position = {x,y};
   return write();
  },
 };
}
