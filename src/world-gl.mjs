/* Zero-dependency WebGL2 2D pixel-art continuous day/night lighting & emissive compositor.
 * Pure visual presentation layer; never mutates game state and falls back cleanly to Canvas 2D. */

const MAX_LIGHTS = 20;

const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uScene;
uniform sampler2D uMask;
uniform vec2 uWorldSize;
uniform float uDayTime;       // 0..1 continuous: 0 dawn, 0.25 morning, 0.50 afternoon, 0.64 sunset, 0.78 dusk, 0.90 night
uniform float uAnimTime;      // seconds for subtle twinkle / flicker / shimmer
uniform float uWeather;       // 0 clear, 1 cloudy, 2 rain, 3 snow, 4 petals
uniform float uFestival;      // 0 none, 1 christmas, 2 newyear, 3 spring, 4 sakura, 5 midautumn, 6 halloween
uniform float uGameOver;      // 0 or 1
uniform float uServerStress;  // 0..1 server capacity load warning
uniform float uSpaceMode;     // 0 or 1
uniform float uHasMask;       // 1 when light mask texture is loaded
uniform vec4 uZoneA;          // zones 0..3: lamp, board, cafe, server
uniform vec4 uZoneB;          // zones 4..7: museum, benefits, resources, ground
uniform int uLightCount;
uniform vec4 uLights[${MAX_LIGHTS}];      // xy = uv, z = radius (uv-y space), w = intensity
uniform vec4 uLightColors[${MAX_LIGHTS}]; // rgb = color, a = spill bias

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

// Smooth bell curve around center c with width w
float bell(float x, float c, float w) {
  float d = abs(x - c);
  d = min(d, 1.0 - d);
  return smoothstep(w, 0.0, d);
}

float zoneWeight(float zoneByte) {
  int id = int(floor(zoneByte * 7.1 + 0.35));
  if (id == 0) return uZoneA.x;
  if (id == 1) return uZoneA.y;
  if (id == 2) return uZoneA.z;
  if (id == 3) return uZoneA.w;
  if (id == 4) return uZoneB.x;
  if (id == 5) return uZoneB.y;
  if (id == 6) return uZoneB.z;
  return uZoneB.w;
}

void main() {
  vec4 sceneTex = texture(uScene, vUv);
  vec3 base = sceneTex.rgb;

  vec4 mask = uHasMask > 0.5 ? texture(uMask, vUv) : vec4(step(vUv.y, 0.38) * 0.85, 0.0, 0.0, 0.0);
  float skyMask = mask.r;
  float warmEmissive = mask.g;
  float techEmissive = mask.b;
  float zoneVal = mask.a;
  bool isGround = zoneVal > 0.90;
  bool isServerZone = abs(zoneVal - 0.4235) < 0.075;

  // Phase weights across continuous day (0..1)
  float t = fract(uDayTime);
  float wDawn      = bell(t, 0.03, 0.14);
  float wAfternoon = bell(t, 0.47, 0.19);
  float wSunset    = bell(t, 0.63, 0.13);
  float wNight     = smoothstep(0.64, 0.76, t) * (1.0 - smoothstep(0.95, 1.01, t));
  float nightRaw   = smoothstep(0.62, 0.75, t);
  float duskGlow   = max(wDawn * 0.55, wSunset);
  float lampFactor = clamp(smoothstep(0.57, 0.72, t) + wDawn * 0.35 + (uWeather > 1.5 && uWeather < 2.5 ? 0.25 : 0.0), 0.0, 1.0);

  // Weather modifiers
  float isCloudy = float(abs(uWeather - 1.0) < 0.25);
  float isRain   = float(abs(uWeather - 2.0) < 0.25);
  float isSnow   = float(abs(uWeather - 3.0) < 0.25);
  float isPetals = float(abs(uWeather - 4.0) < 0.25);

  // 1. Sky Grading (preserves original pixel-art clouds while shifting sky gradient smoothly)
  float skyY = clamp(vUv.y / 0.60, 0.0, 1.0);
  // Estimate cloud luminance from original daytime sky (clouds are warmer/brighter than blue sky)
  float origLum = dot(base, vec3(0.299, 0.587, 0.114));
  float cloudMask = clamp(smoothstep(0.08, -0.015, base.b - base.r) * smoothstep(0.72, 0.88, origLum), 0.0, 1.0);

  // Multi-phase sky zenith & horizon palettes
  vec3 morningTop = vec3(0.52, 0.78, 0.94);
  vec3 morningBot = vec3(0.86, 0.93, 0.96);

  vec3 dawnTop    = vec3(0.36, 0.52, 0.76);
  vec3 dawnBot    = vec3(0.99, 0.73, 0.56);

  vec3 aftTop     = vec3(0.45, 0.72, 0.92);
  vec3 aftBot     = vec3(0.98, 0.87, 0.71);

  vec3 sunsetTop  = vec3(0.24, 0.27, 0.54);
  vec3 sunsetBot  = vec3(0.98, 0.52, 0.33);

  vec3 nightTop   = vec3(0.06, 0.09, 0.22);
  vec3 nightBot   = vec3(0.14, 0.20, 0.37);

  vec3 skyTop = morningTop;
  vec3 skyBot = morningBot;
  skyTop = mix(skyTop, dawnTop, wDawn * 0.85);
  skyBot = mix(skyBot, dawnBot, wDawn * 0.85);
  skyTop = mix(skyTop, aftTop, wAfternoon * 0.70);
  skyBot = mix(skyBot, aftBot, wAfternoon * 0.70);
  skyTop = mix(skyTop, sunsetTop, wSunset * 0.92);
  skyBot = mix(skyBot, sunsetBot, wSunset * 0.92);
  skyTop = mix(skyTop, nightTop, nightRaw);
  skyBot = mix(skyBot, nightBot, nightRaw);

  // Weather sky tone shift
  vec3 stormTint = mix(vec3(0.56, 0.64, 0.74), vec3(0.08, 0.12, 0.22), nightRaw);
  skyTop = mix(skyTop, stormTint * 0.92, isCloudy * 0.38 + isRain * 0.55);
  skyBot = mix(skyBot, stormTint * 1.12, isCloudy * 0.30 + isRain * 0.45);
  skyTop = mix(skyTop, mix(vec3(0.76, 0.84, 0.92), vec3(0.10, 0.16, 0.30), nightRaw), isSnow * 0.35);
  skyBot = mix(skyBot, mix(vec3(0.98, 0.88, 0.91), vec3(0.18, 0.20, 0.36), nightRaw), isPetals * 0.28);

  vec3 targetSky = mix(skyTop, skyBot, pow(skyY, 0.82));

  // Cloud rim lighting (sunrise/sunset warm coral clouds, night moonlight clouds)
  vec3 cloudColor = mix(vec3(1.0, 0.98, 0.95), vec3(1.0, 0.78, 0.62), wDawn * 0.85);
  cloudColor = mix(cloudColor, vec3(1.0, 0.67, 0.48), wSunset * 0.95);
  cloudColor = mix(cloudColor, vec3(0.24, 0.31, 0.48), nightRaw);
  cloudColor = mix(cloudColor, stormTint * 1.05, isRain * 0.50 + isCloudy * 0.32);

  // Blend graded sky with original artwork clouds & distant city haze
  float skyReplace = smoothstep(0.02, 0.95, skyMask);
  // Keep crisp daytime original texture in bright morning, transition progressively at dawn/afternoon/sunset/night
  float skyStrength = clamp(wDawn * 0.78 + wAfternoon * 0.45 + wSunset * 0.92 + nightRaw * 0.96 + isRain * 0.45 + isCloudy * 0.30 + isSnow * 0.25, 0.0, 0.98);
  vec3 litSky = mix(base, mix(targetSky, cloudColor, cloudMask * 0.78), skyStrength);

  // Pixel-aligned twinkling stars (strictly inside clear/snow/petals night sky, never over rooftops!)
  float starVis = smoothstep(0.68, 0.82, t) * (1.0 - isRain * 0.85 - isCloudy * 0.75) * smoothstep(0.70, 0.96, skyMask) * (1.0 - cloudMask * 0.75);
  if (starVis > 0.01 && vUv.y < 0.44) {
    vec2 starGrid = vec2(705.0, 235.0);
    vec2 cell = floor(vUv * starGrid);
    float rnd = hash21(cell);
    if (rnd > 0.9925) {
      float twinkle = 0.55 + 0.45 * sin(uAnimTime * (1.6 + fract(rnd * 73.1) * 2.8) + rnd * 62.8);
      vec3 starCol = mix(vec3(0.82, 0.91, 1.0), vec3(1.0, 0.94, 0.76), fract(rnd * 19.7));
      litSky += starCol * starVis * twinkle * (0.55 + 0.45 * (1.0 - vUv.y / 0.44));
    }
  }

  // Soft horizon atmospheric glow at sunrise/sunset
  float sunX = mix(0.14, 0.86, clamp(t / 0.68, 0.0, 1.0));
  vec2 aspect = vec2(uWorldSize.x / uWorldSize.y, 1.0);
  float sunDist = length((vUv - vec2(sunX, 0.42)) * aspect);
  float sunHalo = exp(-sunDist * 2.1) * duskGlow * (1.0 - isRain * 0.65 - isCloudy * 0.45);
  litSky += mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 0.46, 0.26), wSunset) * sunHalo * 0.38;

  // Mid-Autumn glowing moonlight halo in sky
  if (abs(uFestival - 5.0) < 0.25 && nightRaw > 0.1) {
    float moonDist = length((vUv - vec2(1060.0 / 2823.0, 155.0 / 941.0)) * aspect);
    litSky += vec3(1.0, 0.91, 0.64) * exp(-moonDist * 4.5) * nightRaw * 0.45;
  }

  // 2. Foreground Scene Continuous Ambient & Directional Grading
  vec3 fgMult = vec3(1.0);
  vec3 fgShadowTint = vec3(0.0);

  // Dawn: cool violet-blue shadows + soft golden rose highlights
  fgMult = mix(fgMult, vec3(1.03, 0.93, 0.86), wDawn * 0.55);
  fgShadowTint += vec3(0.02, 0.01, 0.05) * wDawn;

  // Afternoon: warm honey sunlight
  fgMult = mix(fgMult, vec3(1.05, 0.98, 0.88), wAfternoon * 0.52);

  // Golden Sunset: rich warm amber highlights + purple-indigo cool shadows
  fgMult = mix(fgMult, vec3(0.98, 0.72, 0.56), wSunset * 0.78);
  fgShadowTint += vec3(0.05, 0.01, 0.09) * wSunset;

  // Deep Night: crisp moonlit indigo ambient (preserving pixel legibility!)
  vec3 nightAmbient = vec3(0.30, 0.37, 0.56);
  // Snow & Mid-Autumn moonlight brighten night slightly
  nightAmbient += vec3(0.05, 0.06, 0.08) * isSnow;
  nightAmbient += vec3(0.05, 0.04, 0.02) * float(abs(uFestival - 5.0) < 0.25);
  fgMult = mix(fgMult, nightAmbient, nightRaw * 0.96);

  // Weather grading on foreground
  fgMult *= mix(vec3(1.0), vec3(0.88, 0.91, 0.96), isCloudy * 0.45);
  fgMult *= mix(vec3(1.0), vec3(0.76, 0.83, 0.94), isRain * 0.62);
  fgMult *= mix(vec3(1.0), vec3(0.95, 0.98, 1.04), isSnow * 0.30);
  fgMult *= mix(vec3(1.0), vec3(1.02, 0.97, 0.99), isPetals * 0.22);

  // Subtle shadow-vs-highlight split so dark shadows pick up twilight indigo while sunlit parts stay warm
  vec3 litFg = base * fgMult + fgShadowTint * (1.0 - origLum);

  // Combine foreground and sky cleanly along skyMask
  vec3 color = mix(litFg, litSky, skyReplace);

  // 3. Gameplay-Reactive Emissive Windows, Lamps & Tech LEDs
  float zFactor = zoneWeight(zoneVal);
  float flicker = 0.96 + 0.04 * sin(uAnimTime * 4.7 + vUv.x * 41.0);

  // Warm windows & streetlamps bloom smoothly from golden hour into night
  float warmPower = warmEmissive * zFactor * lampFactor * flicker;
  if (warmPower > 0.002) {
    // Restore original warm interior pixels + add warm tungsten bloom
    vec3 warmTone = mix(vec3(1.0, 0.78, 0.42), vec3(1.0, 0.88, 0.62), clamp(warmEmissive, 0.0, 1.0));
    vec3 litInterior = max(base, base * vec3(1.12, 1.02, 0.84)) * warmTone;
    color = mix(color, litInterior, clamp(warmPower * 0.92, 0.0, 0.95));
    color += warmTone * warmPower * (0.28 + 0.34 * nightRaw);
  }

  // Tech emissive: server rack LEDs & library computer monitors (subtle even in daytime, vivid at night!)
  float techBaseVis = 0.25 + 0.85 * lampFactor;
  float techPulse = isServerZone ? (0.82 + 0.18 * sin(uAnimTime * 5.2 + vUv.y * 95.0)) : (0.94 + 0.06 * sin(uAnimTime * 2.1));
  float techPower = techEmissive * zFactor * techBaseVis * techPulse;
  if (techPower > 0.002) {
    vec3 coolCyan = vec3(0.24, 0.84, 1.0);
    vec3 alertRed = vec3(1.0, 0.34, 0.18);
    float stressPulse = isServerZone ? uServerStress * (0.55 + 0.45 * sin(uAnimTime * 7.0)) : 0.0;
    vec3 techColor = mix(coolCyan, alertRed, clamp(stressPulse, 0.0, 1.0));
    color = mix(color, max(base, techColor * 0.75), clamp(techPower * 0.68, 0.0, 0.85));
    color += techColor * techPower * (0.35 + 0.45 * nightRaw);
  }

  // Space Data Center roof dish & orbital satellite beacon
  if (uSpaceMode > 0.5) {
    float beaconPulse = 0.65 + 0.35 * sin(uAnimTime * 3.2);
    float dAnt = length((vUv - vec2(1205.0 / 2823.0, 272.0 / 941.0)) * aspect);
    float dSat = length((vUv - vec2(1290.0 / 2823.0, 141.0 / 941.0)) * aspect);
    float beacon = (exp(-dAnt * 18.0) * 0.55 + exp(-dSat * 14.0) * 0.65) * beaconPulse * (0.35 + 0.75 * lampFactor);
    color += vec3(0.32, 0.84, 1.0) * beacon;
  }

  // 4. Dynamic 2D Point Lights (Streetlamps, Building Spill, Festival Lights)
  // Illuminate walls, brick sidewalks, and passing pixel characters!
  vec3 pointAccum = vec3(0.0);
  float wetReflection = isGround && isRain > 0.5 ? 1.0 : 0.0;
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= uLightCount) break;
    vec4 L = uLights[i];
    vec4 C = uLightColors[i];
    vec2 diff = (vUv - L.xy) * aspect;
    // Slightly flatten downward light pools on the brick sidewalk
    if (isGround && vUv.y > L.y) {
      diff.x *= 0.82;
      diff.y *= 1.15;
    }
    float dist = length(diff);
    float atten = 1.0 / (1.0 + (dist / max(L.z, 0.001)) * (dist / max(L.z, 0.001)) * 3.4);
    float radial = smoothstep(L.z * 2.2, 0.0, dist);
    // Keep sky from getting over-washed by ground lamps unless it's a sky light (like fireworks/moon)
    float skyDamp = mix(1.0, C.a, skyReplace);
    pointAccum += C.rgb * L.w * atten * radial * skyDamp;

    // Rainy-night wet sidewalk vertical reflection shimmer beneath each light source
    if (wetReflection > 0.5 && vUv.y > L.y && vUv.y < 0.92) {
      float dx = abs(vUv.x - L.x) * aspect.x;
      float dy = (vUv.y - L.y);
      float ripple = 0.72 + 0.28 * sin(vUv.y * 220.0 + uAnimTime * 3.8 + float(i) * 2.1);
      float streak = exp(-dx * 16.0) * smoothstep(0.45, 0.04, dy) * ripple;
      pointAccum += C.rgb * L.w * streak * 0.34;
    }
  }

  // Apply dynamic point lighting softly (mix of albedo-modulated diffuse + subtle additive atmospheric halo)
  color += base * pointAccum * 0.78 + pointAccum * 0.22;

  // Game-over gentle dim ("灯先熄一会儿")
  if (uGameOver > 0.5) {
    float gray = dot(color, vec3(0.299, 0.587, 0.114));
    color = mix(color, vec3(gray) * vec3(0.68, 0.74, 0.84), 0.52);
  }

  // Soft highlight compression so stacked warm lights never clip harshly
  color = color / (1.0 + max(vec3(0.0), color - 0.92) * 0.55);

  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

const WEATHER_INDEX = { clear: 0, cloudy: 1, rain: 2, snow: 3, petals: 4 };
const FESTIVAL_INDEX = { none: 0, christmas: 1, newyear: 2, spring: 3, sakura: 4, midautumn: 5, halloween: 6 };

export function computeDayTime(state, dayFraction = 0.5) {
  const slot = Math.min(2, Math.max(0, Number(state?.timeSlot) || 0));
  const f = Math.min(1, Math.max(0, Number.isFinite(dayFraction) ? dayFraction : 0.5));
  // Map 3 game slots onto a rich 24h visual curve:
  // Slot 0 (上午): 0.02 (dawn) -> 0.34 (late morning)
  // Slot 1 (午后): 0.34 (early afternoon) -> 0.68 (golden sunset)
  // Slot 2 (夜晚): 0.68 (blue hour) -> 0.96 (deep night)
  if (slot === 0) return 0.02 + f * 0.32;
  if (slot === 1) return 0.34 + f * 0.34;
  return 0.68 + f * 0.28;
}

export function createWorldGL(baseCanvas, { width, height, maskUrl = 'assets/scene-light-mask.png', onReady } = {}) {
  if (typeof document === 'undefined' || !baseCanvas?.parentElement) return null;
  const glCanvas = document.createElement('canvas');
  glCanvas.className = 'world-gl';
  glCanvas.setAttribute('aria-hidden', 'true');
  glCanvas.width = width;
  glCanvas.height = height;

  const gl = glCanvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    powerPreference: 'default',
    preserveDrawingBuffer: false,
  });
  if (!gl) return null;

  const program = createProgram(gl);
  if (!program) return null;

  const vao = gl.createVertexArray();
  const sceneTex = gl.createTexture();
  const maskTex = gl.createTexture();

  const setupTexture = (tex, filter) => {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  };
  setupTexture(sceneTex, gl.NEAREST);
  setupTexture(maskTex, gl.LINEAR);

  // Initialize 1x1 placeholder mask so shader can run before mask image finishes loading
  gl.bindTexture(gl.TEXTURE_2D, maskTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));

  const loc = name => gl.getUniformLocation(program, name);
  const uniforms = {
    uScene: loc('uScene'),
    uMask: loc('uMask'),
    uWorldSize: loc('uWorldSize'),
    uDayTime: loc('uDayTime'),
    uAnimTime: loc('uAnimTime'),
    uWeather: loc('uWeather'),
    uFestival: loc('uFestival'),
    uGameOver: loc('uGameOver'),
    uServerStress: loc('uServerStress'),
    uSpaceMode: loc('uSpaceMode'),
    uHasMask: loc('uHasMask'),
    uZoneA: loc('uZoneA'),
    uZoneB: loc('uZoneB'),
    uLightCount: loc('uLightCount'),
    uLights: loc('uLights[0]'),
    uLightColors: loc('uLightColors[0]'),
  };

  let destroyed = false, contextLost = false, hasMask = false;
  let maskImage = null;
  if (maskUrl && typeof Image !== 'undefined') {
    maskImage = new Image();
    maskImage.onload = () => {
      if (destroyed || contextLost) return;
      gl.bindTexture(gl.TEXTURE_2D, maskTex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskImage);
      hasMask = true;
      onReady?.();
    };
    maskImage.src = maskUrl;
  }

  const onLost = e => { e.preventDefault(); contextLost = true; glCanvas.hidden = true; };
  const onRestored = () => { contextLost = false; glCanvas.hidden = false; onReady?.(); };
  glCanvas.addEventListener('webglcontextlost', onLost);
  glCanvas.addEventListener('webglcontextrestored', onRestored);

  // Mount right above #world (under .world-tint, actors, and building buttons)
  baseCanvas.after(glCanvas);

  const lightPosBuf = new Float32Array(MAX_LIGHTS * 4);
  const lightColBuf = new Float32Array(MAX_LIGHTS * 4);

  function render({
    dayTime = 0.2,
    animTime = 0,
    weather = 'clear',
    festival = 'none',
    gameOver = false,
    serverStress = 0,
    spaceMode = false,
    zones = [1, 0.8, 0.9, 1, 0.8, 0, 0, 1],
    lights = [],
  } = {}) {
    if (destroyed || contextLost) return false;
    gl.viewport(0, 0, width, height);
    gl.useProgram(program);
    gl.bindVertexArray(vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, baseCanvas);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, maskTex);

    gl.uniform1i(uniforms.uScene, 0);
    gl.uniform1i(uniforms.uMask, 1);
    gl.uniform2f(uniforms.uWorldSize, width, height);
    gl.uniform1f(uniforms.uDayTime, dayTime);
    gl.uniform1f(uniforms.uAnimTime, animTime);
    gl.uniform1f(uniforms.uWeather, WEATHER_INDEX[weather] ?? 0);
    gl.uniform1f(uniforms.uFestival, FESTIVAL_INDEX[festival] ?? 0);
    gl.uniform1f(uniforms.uGameOver, gameOver ? 1 : 0);
    gl.uniform1f(uniforms.uServerStress, serverStress);
    gl.uniform1f(uniforms.uSpaceMode, spaceMode ? 1 : 0);
    gl.uniform1f(uniforms.uHasMask, hasMask ? 1 : 0);
    gl.uniform4f(uniforms.uZoneA, zones[0], zones[1], zones[2], zones[3]);
    gl.uniform4f(uniforms.uZoneB, zones[4], zones[5], zones[6], zones[7]);

    const count = Math.min(MAX_LIGHTS, lights.length);
    gl.uniform1i(uniforms.uLightCount, count);
    for (let i = 0; i < count; i++) {
      const L = lights[i];
      const o = i * 4;
      lightPosBuf[o] = L.x / width;
      lightPosBuf[o + 1] = L.y / height;
      lightPosBuf[o + 2] = L.radius / height;
      lightPosBuf[o + 3] = L.intensity;
      lightColBuf[o] = L.r;
      lightColBuf[o + 1] = L.g;
      lightColBuf[o + 2] = L.b;
      lightColBuf[o + 3] = L.skySpill ?? 0.15;
    }
    if (count > 0) {
      gl.uniform4fv(uniforms.uLights, lightPosBuf);
      gl.uniform4fv(uniforms.uLightColors, lightColBuf);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    glCanvas.removeEventListener('webglcontextlost', onLost);
    glCanvas.removeEventListener('webglcontextrestored', onRestored);
    if (!contextLost) {
      gl.deleteTexture(sceneTex);
      gl.deleteTexture(maskTex);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    }
    glCanvas.remove();
  }

  return { canvas: glCanvas, render, destroy };
}
