/* Zero-dependency WebGL2 2.5D pixel-art lighting, volumetric normal/AO shading,
 * height-field directional shadows, and multi-layer scroll parallax compositor.
 * Pure visual presentation layer; never mutates game state and falls back cleanly to Canvas 2D. */

const MAX_LIGHTS = 20;
const FG_START_V = 820.0 / 941.0;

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
precision highp sampler2D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uScene;
uniform sampler2D uMask;       // R: skyMask, G: warmEmissive, B: techEmissive, A: zoneId
uniform sampler2D uGeom;       // R: normalX, G: normalY, B: height/depth, A: AO
uniform sampler2D uForeground; // Clean foreground flowerbed strip (vUv.y >= FG_START_V)
uniform vec2 uWorldSize;
uniform float uDayTime;        // 0..1 continuous: dawn -> morning -> afternoon -> sunset -> dusk -> night
uniform float uNightStrength;
uniform float uLampOn;
uniform float uAnimTime;       // monotonic seconds for twinkle / flicker / shimmer
uniform float uViewCenterX;    // 0..1 horizontal viewport center in world space (for 2.5D parallax)
uniform float uParallaxAmt;    // 0 when reduced-motion, 1 otherwise
uniform float uWeather;        // 0 clear, 1 cloudy, 2 rain, 3 snow, 4 petals
uniform float uFestival;       // 0 none, 1 christmas, 2 newyear, 3 spring, 4 sakura, 5 midautumn, 6 halloween
uniform float uGameOver;       // 0 or 1
uniform float uServerStress;   // 0..1 server load warning
uniform float uSpaceMode;      // 0 or 1
uniform float uHasMask;        // 1 when scene-light-mask.png is loaded
uniform float uHasGeom;        // 1 when scene-geom-mask.png is loaded
uniform float uHasForeground;  // 1 when scene-foreground.png is loaded
uniform vec4 uZoneA;           // zones 0..3: lamp, board, cafe, server
uniform vec4 uZoneB;           // zones 4..7: museum, benefits, resources, ground
uniform int uLightCount;
uniform vec4 uLights[${MAX_LIGHTS}];      // xy = uv, z = radius (uv-y space), w = intensity
uniform vec4 uLightColors[${MAX_LIGHTS}]; // rgb = color, a = skySpill

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float bell(float x, float c, float w) {
  float d = abs(x - c);
  d = min(d, 1.0 - d);
  return 1.0 - smoothstep(0.0, w, d);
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

// Mirror-wrap helper so edge parallax never clamps ugly streaks
float mirrorWrap(float x) {
  float m = mod(x, 2.0);
  return m < 0.0 ? -m : (m > 1.0 ? 2.0 - m : m);
}

void main() {
  vec2 aspect = vec2(uWorldSize.x / uWorldSize.y, 1.0);
  float panBias = (uViewCenterX - 0.5) * uParallaxAmt;
  float relX = (vUv.x - uViewCenterX) * uParallaxAmt;

  vec4 mask = uHasMask > 0.5 ? texture(uMask, vUv) : vec4(step(vUv.y, 0.38) * 0.85, 0.0, 0.0, 0.0);
  vec4 geom = uHasGeom > 0.5 ? texture(uGeom, vUv) : vec4(0.5, 0.5, 0.65, 1.0);

  float skyMask = mask.r;
  float warmEmissive = mask.g;
  float techEmissive = mask.b;
  float zoneVal = mask.a;
  bool isGround = zoneVal > 0.90;
  bool isServerZone = abs(zoneVal - 0.4235) < 0.075;

  float height = geom.b;
  float ao = geom.a;
  vec2 nXY = geom.rg * 2.0 - 1.0;
  float nZ = sqrt(max(0.08, 1.0 - min(0.92, dot(nXY, nXY))));
  vec3 N = normalize(vec3(nXY.x, nXY.y, nZ));

  // === Layer B.1: Window Interior Depth Parallax (recessed interiors shift subtly behind frames) ===
  vec2 sceneUv = vUv;
  bool isRecessedInterior = uHasGeom > 0.5 && skyMask < 0.2 && height > 0.48 && height < 0.62 && (warmEmissive > 0.14 || techEmissive > 0.14);
  if (isRecessedInterior && uParallaxAmt > 0.5 && zoneWeight(zoneVal) > 0.0) {
    float shiftX = clamp(relX * 0.003, -0.00065, 0.00065);
    vec2 candUv = vec2(clamp(vUv.x + shiftX, 0.001, 0.999), vUv.y);
    float candH = texture(uGeom, candUv).b;
    if (candH > 0.47 && candH < 0.63) {
      sceneUv = candUv;
      vec4 candMask = texture(uMask, candUv);
      warmEmissive = mix(warmEmissive, candMask.g, 0.75);
      techEmissive = mix(techEmissive, candMask.b, 0.75);
    }
  }

  // Scroll the paving and flowers as one continuous ground plane. Replacing cutouts
  // from the low-resolution flower mask used to leave broken stems and duplicate petals.
  float groundDepth = smoothstep(0.815, 0.885, vUv.y);
  float edgeFade = smoothstep(0.0, 0.06, min(vUv.x, 1.0 - vUv.x));
  sceneUv.x += panBias * 0.014 * groundDepth * edgeFade;
  // When magnified, keep the center of each painted pixel intact and
  // interpolate only where the display pixel actually straddles a boundary.
  vec2 texels = vec2(textureSize(uScene, 0));
  vec2 center = floor(sceneUv * texels) + 0.5;
  vec2 scale = max(vec2(1.0), 1.0 / (fwidth(vUv) * texels));
  vec2 offset = clamp((sceneUv * texels - center) * scale, -0.5, 0.5);
  vec3 base = texture(uScene, (center + offset) / texels).rgb;

  // Phase weights across continuous day (0..1)
  float t = fract(uDayTime);
  float nightRaw   = uNightStrength;
  float wDawn      = bell(t, 0.03, 0.14) * (1.0 - nightRaw);
  float wAfternoon = bell(t, 0.47, 0.19);
  float wSunset    = bell(t, 0.63, 0.13);
  float duskGlow   = max(wDawn * 0.60, wSunset);
  float lampFactor = uLampOn;

  // Weather modifiers
  float isCloudy = float(abs(uWeather - 1.0) < 0.25);
  float isRain   = float(abs(uWeather - 2.0) < 0.25);
  float isSnow   = float(abs(uWeather - 3.0) < 0.25);
  float isPetals = float(abs(uWeather - 4.0) < 0.25);
  float directSunVis = (1.0 - nightRaw) * (1.0 - isCloudy * 0.55 - isRain * 0.78 - isSnow * 0.35);

  // Continuous 3D Sun / Moon Light Direction (+X right, +Y up, +Z toward viewer)
  float sunArc = clamp(t / 0.68, 0.0, 1.0); // 0=dawn left, 0.5=midday top, 1.0=sunset right
  float sunAngle = mix(-1.28, 1.28, sunArc);
  vec3 sunDir = normalize(vec3(sin(sunAngle) * 0.92, cos(sunAngle) * 0.78 + 0.14, 0.48));
  vec3 moonDir = normalize(vec3(-0.34, 0.72, 0.60));
  vec3 mainLightDir = normalize(mix(sunDir, moonDir, nightRaw));

  // === 1. Distant Sky + Parallax Clouds & Stars (0.35x trailing parallax!) ===
  float skyY = clamp(vUv.y / 0.60, 0.0, 1.0);
  // Sample cloud detail with trailing sky parallax (clamped strictly to pure sky so no roofline bleeds)
  vec3 skySample = base;
  if (skyMask > 0.98 && uParallaxAmt > 0.5 && vUv.y < 0.32) {
    // Keep distant towers and tree lines anchored. Only high clouds drift on pan.
    vec2 cloudUv = vec2(mirrorWrap(vUv.x - panBias * 0.12), vUv.y);
    if (texture(uMask, cloudUv).r > 0.98) {
      skySample = mix(base, texture(uScene, cloudUv).rgb, 1.0 - smoothstep(0.22, 0.32, vUv.y));
    }
  }
  float skyLum = dot(skySample, vec3(0.299, 0.587, 0.114));
  float cloudMask = (1.0 - smoothstep(-0.025, 0.105, skySample.b - skySample.r)) * smoothstep(0.78, 0.99, skyLum);

  vec3 morningTop = vec3(0.52, 0.78, 0.94);
  vec3 morningBot = vec3(0.86, 0.93, 0.96);
  vec3 dawnTop    = vec3(0.36, 0.52, 0.76);
  vec3 dawnBot    = vec3(0.99, 0.73, 0.56);
  vec3 aftTop     = vec3(0.45, 0.72, 0.92);
  vec3 aftBot     = vec3(0.98, 0.87, 0.71);
  vec3 sunsetTop  = vec3(0.24, 0.27, 0.54);
  vec3 sunsetBot  = vec3(0.98, 0.52, 0.33);
  vec3 nightTop   = vec3(0.055, 0.085, 0.21);
  vec3 nightBot   = vec3(0.135, 0.195, 0.36);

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

  vec3 stormTint = mix(vec3(0.56, 0.64, 0.74), vec3(0.08, 0.12, 0.22), nightRaw);
  skyTop = mix(skyTop, stormTint * 0.92, isCloudy * 0.38 + isRain * 0.55);
  skyBot = mix(skyBot, stormTint * 1.12, isCloudy * 0.30 + isRain * 0.45);
  skyTop = mix(skyTop, mix(vec3(0.76, 0.84, 0.92), vec3(0.10, 0.16, 0.30), nightRaw), isSnow * 0.35);
  skyBot = mix(skyBot, mix(vec3(0.98, 0.88, 0.91), vec3(0.18, 0.20, 0.36), nightRaw), isPetals * 0.28);

  vec3 targetSky = mix(skyTop, skyBot, pow(skyY, 0.82));

  vec3 cloudColor = mix(vec3(1.0, 0.98, 0.95), vec3(1.0, 0.78, 0.62), wDawn * 0.85);
  cloudColor = mix(cloudColor, vec3(1.0, 0.67, 0.48), wSunset * 0.95);
  cloudColor = mix(cloudColor, vec3(0.24, 0.31, 0.48), nightRaw);
  cloudColor = mix(cloudColor, stormTint * 1.05, isRain * 0.50 + isCloudy * 0.32);

  float skyReplace = smoothstep(0.02, 0.95, skyMask);
  float skyStrength = mix(min(0.76, wDawn * 0.55 + wAfternoon * 0.36 + wSunset * 0.76 + isRain * 0.42 + isCloudy * 0.26 + isSnow * 0.21), 0.96, nightRaw);
  vec3 litSky = mix(skySample, mix(targetSky, cloudColor, cloudMask * 0.68), skyStrength);
  litSky += (skyLum - 0.86) * skyStrength * 0.35;

  // Pixel-aligned twinkling stars with 0.32x parallax drift (strictly behind rooftops!)
  float starVis = nightRaw * nightRaw * (1.0 - isRain * 0.85 - isCloudy * 0.75) * smoothstep(0.70, 0.96, skyMask) * (1.0 - cloudMask * 0.75);
  if (starVis > 0.01 && vUv.y < 0.44) {
    vec2 starUv = vec2(vUv.x - panBias * 0.24, vUv.y);
    vec2 cell = floor(starUv * vec2(705.0, 235.0));
    float rnd = hash21(cell);
    if (rnd > 0.9925) {
      float twinkle = 0.55 + 0.45 * sin(uAnimTime * (1.6 + fract(rnd * 73.1) * 2.8) + rnd * 62.8);
      vec3 starCol = mix(vec3(0.82, 0.91, 1.0), vec3(1.0, 0.94, 0.76), fract(rnd * 19.7));
      litSky += starCol * starVis * twinkle * (0.55 + 0.45 * (1.0 - vUv.y / 0.44));
    }
  }

  // Horizon atmospheric sun glow (trails with distant sky parallax)
  float sunX = mix(0.14, 0.86, sunArc) + panBias * 0.20;
  float sunDist = length((vUv - vec2(sunX, 0.42)) * aspect);
  float sunHalo = exp(-sunDist * 2.1) * duskGlow * (1.0 - isRain * 0.65 - isCloudy * 0.45);
  litSky += mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 0.46, 0.26), wSunset) * sunHalo * 0.21;

  if (abs(uFestival - 5.0) < 0.25 && nightRaw > 0.1) {
    float moonDist = length((vUv - vec2(1060.0 / 2823.0 + panBias * 0.18, 155.0 / 941.0)) * aspect);
    litSky += vec3(1.0, 0.91, 0.64) * exp(-moonDist * 4.5) * nightRaw * 0.45;
  }

  // === 2. Volumetric 3D Foreground Grading: Normal N.L + Height-Field Shadows + AO + Rim ===
  float origLum = dot(base, vec3(0.299, 0.587, 0.114));

  // Base day/night ambient tint
  vec3 fgMult = vec3(1.0);
  vec3 fgShadowTint = vec3(0.0);
  fgMult = mix(fgMult, vec3(1.02, 0.92, 0.85), wDawn * 0.52);
  fgShadowTint += vec3(0.02, 0.015, 0.055) * wDawn;
  fgMult = mix(fgMult, vec3(1.04, 0.97, 0.88), wAfternoon * 0.48);
  fgMult = mix(fgMult, vec3(0.97, 0.72, 0.56), wSunset * 0.76);
  fgShadowTint += vec3(0.05, 0.015, 0.095) * wSunset;

  vec3 nightAmbient = vec3(0.30, 0.37, 0.56);
  nightAmbient += vec3(0.05, 0.06, 0.08) * isSnow;
  nightAmbient += vec3(0.05, 0.04, 0.02) * float(abs(uFestival - 5.0) < 0.25);
  fgMult = mix(fgMult, nightAmbient, nightRaw * 0.96);

  fgMult *= mix(vec3(1.0), vec3(0.88, 0.91, 0.96), isCloudy * 0.45);
  fgMult *= mix(vec3(1.0), vec3(0.76, 0.83, 0.94), isRain * 0.62);
  fgMult *= mix(vec3(1.0), vec3(0.95, 0.98, 1.04), isSnow * 0.30);
  fgMult *= mix(vec3(1.0), vec3(1.02, 0.97, 0.99), isPetals * 0.22);

  vec3 litFg = base * fgMult + fgShadowTint * (1.0 - origLum);

  if (uHasGeom > 0.5 && skyReplace < 0.92) {
    // (a) Directional N.L Volumetric Shading
    float ndotl = dot(N, mainLightDir);
    // Relative directional modulation centered around flat-facing baseline so artwork never blows out
    float relief = clamp((ndotl - 0.46) * 1.45, -0.52, 0.58);
    vec3 keyColor = mix(vec3(1.00, 0.96, 0.86), vec3(1.00, 0.74, 0.48), wDawn * 0.75 + wSunset * 0.95);
    keyColor = mix(keyColor, vec3(0.56, 0.70, 0.98), nightRaw);
    vec3 coolShadowColor = mix(vec3(0.68, 0.76, 0.92), vec3(0.54, 0.58, 0.84), wSunset * 0.7 + nightRaw * 0.8);

    float dirStrength = mix(0.16, 0.32, directSunVis) + duskGlow * 0.07;
    if (relief > 0.0) {
      litFg += base * keyColor * relief * dirStrength * (1.0 - origLum * 0.55);
    } else {
      litFg = mix(litFg, litFg * coolShadowColor, (-relief) * (0.42 + directSunVis * 0.22));
    }

    // (b) 10-Step Height-Field Contact Shadows (overhangs, awnings, eaves, dome & building shadows!)
    float shadowOccl = 0.0;
    if (directSunVis > 0.06 && height > 0.22 && height < 0.92) {
      // Ray marches in screen UV toward the sun (screen +Y is down, world +Y is up -> -sunDir.y)
      vec2 rayStep = vec2(sunDir.x / aspect.x, -sunDir.y) * 0.0042;
      float slopePerStep = 0.015 + (1.0 - abs(sunDir.x)) * 0.014;
      for (int s = 1; s <= 10; s++) {
        vec2 suv = vUv + rayStep * float(s);
        if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) break;
        float sh = texture(uGeom, suv).b;
        float diff = sh - (height + slopePerStep * float(s));
        if (diff > 0.03) {
          float w = 1.0 - float(s) / 11.5;
          shadowOccl = max(shadowOccl, smoothstep(0.03, 0.16, diff) * w);
        }
      }
      float castAmt = shadowOccl * directSunVis * (0.34 + duskGlow * 0.18);
      vec3 castTint = mix(vec3(0.58, 0.65, 0.84), vec3(0.46, 0.44, 0.72), duskGlow);
      litFg = mix(litFg, litFg * castTint, castAmt);
    }

    // (c) Architectural Ambient Occlusion (grounds eaves, awnings, doorways & building foundations!)
    float aoDarken = (1.0 - ao) * (0.58 - nightRaw * 0.18);
    vec3 aoTint = mix(vec3(0.32, 0.30, 0.42), vec3(0.16, 0.20, 0.34), nightRaw);
    litFg = mix(litFg, litFg * aoTint, clamp(aoDarken, 0.0, 0.56));

    // (d) Crisp Dawn / Golden Hour Silhouette Rim Light (separates roofs & facades from background!)
    if (duskGlow > 0.05 && height > 0.50) {
      vec2 rimStep = vec2(sunDir.x / aspect.x, -sunDir.y) * 0.0024;
      float hAhead = texture(uGeom, clamp(vUv + rimStep, 0.0, 1.0)).b;
      float edge = smoothstep(0.08, 0.26, height - hAhead);
      vec3 rimCol = mix(vec3(1.0, 0.84, 0.58), vec3(1.0, 0.62, 0.32), wSunset);
      litFg += rimCol * edge * duskGlow * directSunVis * 0.24;
    }

    // (e) Subtle Material Specular on pitched roofs, curved dome, and wet brick sidewalk
    vec3 V = vec3(0.0, 0.0, 1.0);
    vec3 H = normalize(mainLightDir + V);
    float specPow = isGround && isRain > 0.5 ? 24.0 : 14.0;
    float spec = pow(max(dot(N, H), 0.0), specPow);
    float glossMask = (height > 0.81 ? 0.32 : 0.08) + (isGround && isRain > 0.5 ? 0.45 : 0.0);
    litFg += keyColor * spec * glossMask * (directSunVis * 0.35 + isRain * 0.20);
  }

  vec3 color = mix(litFg, litSky, skyReplace);

  // === 3. Gameplay-Reactive Emissive Windows, Lamps & Tech LEDs ===
  float zFactor = zoneWeight(zoneVal);
  float flicker = 0.96 + 0.04 * sin(uAnimTime * 4.7 + vUv.x * 41.0);

  float warmPower = warmEmissive * zFactor * lampFactor * flicker;
  if (warmPower > 0.002) {
    vec3 warmTone = mix(vec3(1.0, 0.78, 0.42), vec3(1.0, 0.88, 0.62), clamp(warmEmissive, 0.0, 1.0));
    vec3 litInterior = max(base, base * vec3(1.12, 1.02, 0.84)) * warmTone;
    color = mix(color, litInterior, clamp(warmPower * 0.92, 0.0, 0.95));
    color += warmTone * warmPower * (0.16 + 0.25 * nightRaw) * (1.0 - origLum * 0.45);
  }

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

  if (uSpaceMode > 0.5) {
    float beaconPulse = 0.65 + 0.35 * sin(uAnimTime * 3.2);
    float dAnt = length((vUv - vec2(1205.0 / 2823.0, 272.0 / 941.0)) * aspect);
    float dSat = length((vUv - vec2(1290.0 / 2823.0, 141.0 / 941.0)) * aspect);
    float beacon = (exp(-dAnt * 18.0) * 0.55 + exp(-dSat * 14.0) * 0.65) * beaconPulse * (0.35 + 0.75 * lampFactor);
    color += vec3(0.32, 0.84, 1.0) * beacon;
  }

  // === 4. Normal-Aware Dynamic 2D Point Lights (Walls, Sidewalk & Characters!) ===
  vec3 pointAccum = vec3(0.0);
  float wetReflection = isGround && isRain > 0.5 ? 1.0 : 0.0;
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= uLightCount) break;
    vec4 L = uLights[i];
    vec4 C = uLightColors[i];
    vec2 diff = (vUv - L.xy) * aspect;
    // Direction from pixel toward light in world (+X right, +Y up, +Z out of screen)
    vec3 toLight3D = normalize(vec3(-diff.x, diff.y, 0.18));
    float normalFactor = uHasGeom > 0.5 ? (0.58 + 0.42 * max(0.0, dot(N, toLight3D))) : 1.0;
    if (isGround && vUv.y > L.y) {
      diff.x *= 0.82;
      diff.y *= 1.15;
    }
    float dist = length(diff);
    float atten = 1.0 / (1.0 + (dist / max(L.z, 0.001)) * (dist / max(L.z, 0.001)) * 3.4);
    float radial = 1.0 - smoothstep(0.0, L.z * 2.2, dist);
    float skyDamp = mix(1.0, C.a, skyReplace);
    pointAccum += C.rgb * L.w * atten * radial * skyDamp * normalFactor;

    if (wetReflection > 0.5 && vUv.y > L.y && vUv.y < 0.92) {
      float dx = abs(vUv.x - L.x) * aspect.x;
      float dy = (vUv.y - L.y);
      float ripple = 0.72 + 0.28 * sin(vUv.y * 220.0 + uAnimTime * 3.8 + float(i) * 2.1);
      float streak = exp(-dx * 16.0) * (1.0 - smoothstep(0.04, 0.45, dy)) * ripple;
      pointAccum += C.rgb * L.w * streak * 0.34;
    }
  }
  color += (base * 0.70 + 0.14) * pointAccum * (1.0 - origLum * 0.28);

  // The mask modulates shading only. Keep all detail from the full-resolution street.
  if (uHasForeground > 0.5 && vUv.y >= ${FG_START_V.toFixed(6)}) {
    float strip = (vUv.y - ${FG_START_V.toFixed(6)}) / (1.0 - ${FG_START_V.toFixed(6)});
    float foliage = texture(uForeground, vec2(sceneUv.x, strip)).a;
    color *= 1.0 - foliage * (0.035 + strip * 0.09);
  }

  if (uGameOver > 0.5) {
    float gray = dot(color, vec3(0.299, 0.587, 0.114));
    color = mix(color, vec3(gray) * vec3(0.68, 0.74, 0.84), 0.52);
  }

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
  if (slot === 0) return 0.02 + f * 0.32;
  if (slot === 1) return 0.34 + f * 0.34;
  return 0.68 + f * 0.28;
}

// Fade into the next morning during the final seconds of night. Change the sun's
// direction while the moon is still the only light source, never mid-shadow.
export function daylightAt(state, fraction) {
  const time = computeDayTime(state, fraction);
  const morning = time >= .90;
  const progress = morning ? (.96 - time) / .06 : (time - .62) / .13;
  const p = Math.max(0, Math.min(1, progress));
  return {dayTime: morning ? .02 : time, nightStrength: p * p * (3 - 2 * p)};
}

export function createWorldGL(baseCanvas, {
  width,
  height,
  maskUrl = 'assets/scene-light-mask.png',
  geomUrl = 'assets/scene-geom-mask.png',
  foregroundUrl = 'assets/scene-foreground.png',
  onReady,
} = {}) {
  if (typeof document === 'undefined' || !baseCanvas?.parentElement) return null;
  const glCanvas = document.createElement('canvas');
  glCanvas.className = 'world-gl';
  glCanvas.setAttribute('aria-hidden', 'true');
  // Render to the displayed pixel grid, with a cap for high-DPI mobile screens.
  function fit() {
    const bounds = baseCanvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 3396 / bounds.width, 1132 / bounds.height);
    if (!bounds.width || !bounds.height) return;
    const w = Math.round(bounds.width * ratio), h = Math.round(bounds.height * ratio);
    if (glCanvas.width !== w) glCanvas.width = w;
    if (glCanvas.height !== h) glCanvas.height = h;
  }
  fit();

  const gl = glCanvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    powerPreference: 'default',
    failIfMajorPerformanceCaveat: true,
    preserveDrawingBuffer: false,
  });
  if (!gl) return null;
  // Some browsers still expose a CPU rasterizer even with the caveat flag.
  // The full lighting pass there can take longer than a second per frame.
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  if (info && /SwiftShader|llvmpipe|softpipe|Software Rasterizer/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))) return null;

  const program = createProgram(gl);
  if (!program) return null;

  const vao = gl.createVertexArray();
  const sceneTex = gl.createTexture();
  const maskTex = gl.createTexture();
  const geomTex = gl.createTexture();
  const fgTex = gl.createTexture();

  const setupTexture = (tex, filter, placeholder) => {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    if (placeholder) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(placeholder));
    }
  };
  setupTexture(sceneTex, gl.LINEAR);
  setupTexture(maskTex, gl.LINEAR, [0, 0, 0, 0]);
  setupTexture(geomTex, gl.LINEAR, [128, 128, 168, 255]);
  setupTexture(fgTex, gl.LINEAR, [0, 0, 0, 0]);

  const loc = name => gl.getUniformLocation(program, name);
  const uniforms = {
    uScene: loc('uScene'),
    uMask: loc('uMask'),
    uGeom: loc('uGeom'),
    uForeground: loc('uForeground'),
    uWorldSize: loc('uWorldSize'),
    uDayTime: loc('uDayTime'),
    uNightStrength: loc('uNightStrength'),
    uLampOn: loc('uLampOn'),
    uAnimTime: loc('uAnimTime'),
    uViewCenterX: loc('uViewCenterX'),
    uParallaxAmt: loc('uParallaxAmt'),
    uWeather: loc('uWeather'),
    uFestival: loc('uFestival'),
    uGameOver: loc('uGameOver'),
    uServerStress: loc('uServerStress'),
    uSpaceMode: loc('uSpaceMode'),
    uHasMask: loc('uHasMask'),
    uHasGeom: loc('uHasGeom'),
    uHasForeground: loc('uHasForeground'),
    uZoneA: loc('uZoneA'),
    uZoneB: loc('uZoneB'),
    uLightCount: loc('uLightCount'),
    uLights: loc('uLights[0]'),
    uLightColors: loc('uLightColors[0]'),
  };

  let destroyed = false, contextLost = false;
  const loaded = { mask: false, geom: false, fg: false };

  function loadTex(url, tex, key) {
    if (!url || typeof Image === 'undefined') return null;
    const img = new Image();
    img.onload = () => {
      if (destroyed || contextLost) return;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      loaded[key] = true;
      onReady?.();
    };
    img.src = url;
    return img;
  }

  loadTex(maskUrl, maskTex, 'mask');
  const geometry = loadTex(geomUrl, geomTex, 'geom');
  loadTex(foregroundUrl, fgTex, 'fg');

  const onLost = e => { e.preventDefault(); contextLost = true; glCanvas.hidden = true; };
  const onRestored = () => { contextLost = false; glCanvas.hidden = false; onReady?.(); };
  glCanvas.addEventListener('webglcontextlost', onLost);
  glCanvas.addEventListener('webglcontextrestored', onRestored);

  baseCanvas.after(glCanvas);
  const resize = () => { fit(); onReady?.(); };
  window.addEventListener('resize', resize);

  const lightPosBuf = new Float32Array(MAX_LIGHTS * 4);
  const lightColBuf = new Float32Array(MAX_LIGHTS * 4);

  function render({
    dayTime = 0.2,
    nightStrength = 0,
    lampOn = 0,
    animTime = 0,
    viewCenterX = 0.28,
    parallax = true,
    weather = 'clear',
    festival = 'none',
    gameOver = false,
    serverStress = 0,
    spaceMode = false,
    zones = [1, 0.8, 0.9, 1, 0.8, 0, 0, 1],
    lights = [],
  } = {}, uploadScene = true) {
    if (destroyed || contextLost) return false;
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.useProgram(program);
    gl.bindVertexArray(vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneTex);
    if (uploadScene) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, baseCanvas);
    }

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, maskTex);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, geomTex);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, fgTex);

    gl.uniform1i(uniforms.uScene, 0);
    gl.uniform1i(uniforms.uMask, 1);
    gl.uniform1i(uniforms.uGeom, 2);
    gl.uniform1i(uniforms.uForeground, 3);
    gl.uniform2f(uniforms.uWorldSize, width, height);
    gl.uniform1f(uniforms.uDayTime, dayTime);
    gl.uniform1f(uniforms.uNightStrength, nightStrength);
    gl.uniform1f(uniforms.uLampOn, lampOn);
    gl.uniform1f(uniforms.uAnimTime, animTime);
    gl.uniform1f(uniforms.uViewCenterX, viewCenterX);
    gl.uniform1f(uniforms.uParallaxAmt, parallax ? 1.0 : 0.0);
    gl.uniform1f(uniforms.uWeather, WEATHER_INDEX[weather] ?? 0);
    gl.uniform1f(uniforms.uFestival, FESTIVAL_INDEX[festival] ?? 0);
    gl.uniform1f(uniforms.uGameOver, gameOver ? 1 : 0);
    gl.uniform1f(uniforms.uServerStress, serverStress);
    gl.uniform1f(uniforms.uSpaceMode, spaceMode ? 1 : 0);
    gl.uniform1f(uniforms.uHasMask, loaded.mask ? 1 : 0);
    gl.uniform1f(uniforms.uHasGeom, loaded.geom ? 1 : 0);
    gl.uniform1f(uniforms.uHasForeground, loaded.fg ? 1 : 0);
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
    window.removeEventListener('resize', resize);
    glCanvas.removeEventListener('webglcontextlost', onLost);
    glCanvas.removeEventListener('webglcontextrestored', onRestored);
    if (!contextLost) {
      gl.deleteTexture(sceneTex);
      gl.deleteTexture(maskTex);
      gl.deleteTexture(geomTex);
      gl.deleteTexture(fgTex);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    }
    glCanvas.remove();
  }

  return { canvas: glCanvas, geometry, render, destroy };
}
