// Pure visual weather & calendar festival atmosphere. Never mutates save state or game RNG.

export const WEATHERS = Object.freeze([
  { id: 'clear', name: '晴朗', icon: 'sun', nightIcon: 'moon', descriptions: ['晴 · 适合相遇', '午后 · 来杯咖啡', '晴夜 · 灯火未眠'] },
  { id: 'cloudy', name: '多云', icon: 'cloud', nightIcon: 'cloud', descriptions: ['多云 · 微风正好', '云淡 · 适合逛街', '微云 · 晚风轻拂'] },
  { id: 'rain', name: '小雨', icon: 'rain', nightIcon: 'rain', descriptions: ['小雨 · 听雨写码', '细雨 · 咖啡更香', '夜雨 · 霓虹微亮'] },
  { id: 'snow', name: '下雪', icon: 'snow', nightIcon: 'snow', descriptions: ['初雪 · 围炉煮茶', '飘雪 · 暖灯正好', '雪夜 · 晚安好梦'] },
  { id: 'petals', name: '落樱', icon: 'sparkle', nightIcon: 'sparkle', descriptions: ['落樱 · 春风拂街', '花雨 · 午后小憩', '夜樱 · 微风花落'] },
].map(Object.freeze));

export const FESTIVALS = Object.freeze([
  { id: 'none', name: '日常街区', short: '', badge: '', description: '平淡温馨的日常像素街区，没有额外节日装饰。' },
  { id: 'christmas', name: '圣诞季', short: '圣诞季', badge: '🎄', description: '街区点亮圣诞树、彩灯串与雪人，冬日更容易飘雪。' },
  { id: 'newyear', name: '元旦跨年', short: '元旦', badge: '✨', description: '街区挂起跨年星光彩旗，夜晚天空绽放星火。' },
  { id: 'spring', name: '新春佳节', short: '新春', badge: '🏮', description: '屋檐与路灯挂满喜庆红灯笼，年味满满。' },
  { id: 'sakura', name: '樱花季', short: '樱花季', badge: '🌸', description: '微风吹过花瓣纷飞，街区进入温柔春日。' },
  { id: 'midautumn', name: '中秋赏月', short: '中秋', badge: '🌕', description: '夜晚高悬暖黄满月，街边亮起暖色花灯。' },
  { id: 'halloween', name: '万圣奇妙夜', short: '万圣夜', badge: '🎃', description: '街角点亮南瓜灯与紫橙彩旗，夜晚有小蝙蝠掠过。' },
].map(Object.freeze));

export function festivalForDate(date = new Date()) {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const md = month * 100 + day;
  if (md >= 1201 && md <= 1228) return 'christmas';
  if (md >= 1229 || md <= 105) return 'newyear';
  if (md >= 120 && md <= 220) return 'spring';
  if (md >= 320 && md <= 425) return 'sakura';
  if (md >= 910 && md <= 1008) return 'midautumn';
  if (md >= 1024 && md <= 1102) return 'halloween';
  return 'none';
}

function hashNumber(seed, day, salt) {
  let h = ((seed | 0) ^ Math.imul((day | 0) + 17, 2654435761) ^ Math.imul(salt, 2246822519)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822507) >>> 0;
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

export function weatherForDay({ seed = 1, day = 0, festival = 'none', date = new Date() } = {}) {
  const month = date.getMonth() + 1;
  // On the very first day of Christmas / winter launch, greet the player with gentle snow!
  if (festival === 'christmas' && day === 0) return 'snow';
  if (festival === 'sakura' && day === 0) return 'petals';

  const roll = hashNumber(seed, day, 31);
  if (festival === 'christmas' || month === 12 || month === 1 || month === 2) {
    if (roll < 0.62) return 'snow';
    if (roll < 0.86) return 'clear';
    return 'cloudy';
  }
  if (festival === 'sakura') {
    if (roll < 0.58) return 'petals';
    if (roll < 0.85) return 'clear';
    return 'rain';
  }
  if (month >= 6 && month <= 8) {
    if (roll < 0.52) return 'clear';
    if (roll < 0.78) return 'rain';
    return 'cloudy';
  }
  if (roll < 0.55) return 'clear';
  if (roll < 0.78) return 'cloudy';
  return 'rain';
}

export function resolveAtmosphere(state = {}, preferences = {}, date = new Date()) {
  const autoFestival = festivalForDate(date);
  const festivalId = preferences.festival && preferences.festival !== 'auto' && FESTIVALS.some(f => f.id === preferences.festival)
    ? preferences.festival
    : autoFestival;
  const autoWeather = weatherForDay({
    seed: state.seed ?? 1,
    day: state.day ?? 0,
    festival: festivalId,
    date,
  });
  const weatherId = preferences.weather && preferences.weather !== 'auto' && WEATHERS.some(w => w.id === preferences.weather)
    ? preferences.weather
    : autoWeather;

  const weather = WEATHERS.find(w => w.id === weatherId) || WEATHERS[0];
  const festival = FESTIVALS.find(f => f.id === festivalId) || FESTIVALS[0];
  const slot = Math.min(2, Math.max(0, Number(state.timeSlot) || 0));
  const isNight = slot === 2;
  const iconName = isNight ? weather.nightIcon : weather.icon;
  const weatherShort = weather.id === 'clear'
    ? ['晴', '午后', '晚安'][slot]
    : weather.id === 'snow' && isNight
      ? '雪夜'
      : weather.id === 'rain' && isNight
        ? '夜雨'
        : weather.name;
  const label = festival.short
    ? `${weatherShort} · ${festival.short}`
    : weather.descriptions[slot];
  const detail = festival.short
    ? `${weather.descriptions[slot]}｜${festival.name}：${festival.description}`
    : weather.descriptions[slot];

  return {
    weather: weather.id,
    weatherName: weather.name,
    festival: festival.id,
    festivalName: festival.name,
    festivalShort: festival.short,
    autoFestival,
    autoWeather,
    icon: iconName,
    label,
    detail,
  };
}
