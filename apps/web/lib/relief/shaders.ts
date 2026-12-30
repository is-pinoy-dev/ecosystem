/**
 * GLSL for the relief map, which is drawn the way an engraver would: parallel
 * lines laid over the land, following every rise, with light and shade carried
 * by their weight alone.
 *
 * Four programs share the chunks below: `land` draws the islands, `sea` the
 * hatching around them, `stake` the markers, and `skylight` bakes, once, how
 * much open sky each point can see.
 */

const HEADER = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
`

/** Turns places on the map into texture coordinates. */
const CHART = `
uniform vec4 uLandBox; // the terrain grid: one corner, then one over its size
uniform vec4 uSeaBox;  // the same with open sea around it, where light is baked
uniform sampler2D uGrid; // distance from shore, height

vec2 within(vec4 box, vec2 place) {
  return (place - box.xy) * box.zw;
}
`

/** The height of the land, at rest and as it moves. */
const LAND = `
uniform float uBase;   // how far the coast stands above the sea
uniform float uPeak;   // how far the highest mountain stands above the coast
uniform float uSwell;  // how far a passing ripple lifts level ground
uniform vec4 uRise;    // where the land starts rising, seconds in, seconds per unit outward
uniform vec3 uActive;  // the active place, and how far the land around it has lifted
uniform vec3 uFormer;  // the place before it, still sinking back
uniform float uReach;  // how far around a place that goes
uniform vec4 uRipple;  // where it started, how far it has travelled, its strength

float risen(vec2 place) {
  float t = clamp((uRise.z - distance(place, uRise.xy) * uRise.w) / 1.6, 0.0, 1.0);
  return 1.0 - pow(1.0 - t, 4.0);
}

float lifted(vec2 place) {
  float near = distance(place, uActive.xy) / uReach;
  float before = distance(place, uFormer.xy) / uReach;
  return uActive.z * exp(-near * near) + uFormer.z * exp(-before * before);
}

float ripple(vec2 place) {
  float reach = (distance(place, uRipple.xy) - uRipple.z) / 0.7;
  return exp(-reach * reach);
}

// Every shore starts at sea level, however high the ground just behind it.
float landHeight(vec2 node, float growth, float swell) {
  return (uPeak * node.g * growth + swell) * (1.0 - exp(-16.0 * max(0.0, node.r)));
}
`

const LIGHT = `
uniform sampler2D uSkylight;
uniform sampler2DShadow uShadows;
uniform mat4 uSunView;
uniform vec3 uSun; // unit vector towards the sun

float sunReaching(vec3 at) {
  vec3 seen = (uSunView * vec4(at, 1.0)).xyz * 0.5 + 0.5;
  // Open sea past the edge of the shadow map has nothing to shade it.
  if (any(greaterThan(abs(seen - 0.5), vec3(0.495)))) return 1.0;
  float texel = 1.15 / float(textureSize(uShadows, 0).x);

  // Most of the picture is plainly lit or plainly shaded. Only edges need care.
  float sum = texture(uShadows, seen);
  for (int i = 0; i < 4; i++) {
    vec2 corner = vec2(i & 1, i >> 1) * 4.0 - 2.0;
    sum += texture(uShadows, vec3(seen.xy + corner * texel, seen.z));
  }
  if (sum == 0.0 || sum == 5.0) return sum / 5.0;

  sum = 0.0;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      sum += texture(uShadows, vec3(seen.xy + vec2(x, y) * texel, seen.z));
    }
  }
  return sum / 25.0;
}
`

const ENGRAVING = `
uniform vec3 uInk;
uniform float uDarkInk; // 1 for dark ink on a light page, 0 for the reverse
uniform float uSpacing; // from one line to the next
uniform float uPixel;   // canvas pixels to a CSS pixel

// How much of this pixel a line covers, given its half-width in CSS pixels.
float stroke(float away, float halfWidth) {
  float w = halfWidth * uPixel;
  return clamp(w + 0.5 - away, 0.0, 1.0) * min(1.0, w * 2.0);
}

// The same, for the parallel lines. Where they crowd closer than pixels can
// show, they melt into the tone they would have had.
float ruled(float latitude, float halfWidth) {
  float row = latitude / uSpacing;
  float rowsPerPixel = max(length(vec2(dFdx(row), dFdy(row))), 1e-5);
  float line = stroke(abs(fract(row) - 0.5) / rowsPerPixel, halfWidth);
  float tone = min(1.0, 2.0 * halfWidth * uPixel * rowsPerPixel);
  return mix(line, tone, smoothstep(0.3, 0.6, rowsPerPixel));
}
`

export const landVertex = `${HEADER}${CHART}${LAND}
layout(location = 0) in vec3 aPoint; // x, y, and which part of the model
uniform mat4 uView;
out vec3 vAt;
out float vShore; // distance from the coast; negative down the cliff
out float vSignal;

void main() {
  vec2 place = aPoint.xy;
  vec2 node = texture(uGrid, within(uLandBox, place)).rg;
  float up = risen(place);
  float lift = lifted(place);
  float wave = uRipple.w * ripple(place);

  float z = uBase + landHeight(node, up * (1.0 + lift + wave), up * uSwell * wave);
  if (aPoint.z > 0.5) z = aPoint.z > 1.5 ? 0.0 : uBase;
  vAt = vec3(place, z);
  vShore = aPoint.z > 0.5 ? -1.0 : max(0.0, node.r);
  vSignal = up * clamp(2.5 * lift + 1.3 * wave, 0.0, 1.0);
  gl_Position = uView * vec4(vAt, 1.0);
}
`

export const landFragment = `${HEADER}${CHART}${LAND}${LIGHT}${ENGRAVING}
uniform vec3 uGround;
uniform vec3 uSignal;
uniform vec4 uWeights; // half-widths: thinnest line, thickest line, coast; then the signal's share of a row
in vec3 vAt;
in float vShore;
in float vSignal;
out vec4 outColor;

float heightNear(vec2 place, vec2 growth) {
  return landHeight(texture(uGrid, within(uLandBox, place)).rg, growth.x, growth.y);
}

vec3 facing(vec2 place) {
  float e = 0.024;
  float up = risen(place);
  float wave = uRipple.w * ripple(place);
  vec2 growth = vec2(up * (1.0 + lifted(place) + wave), up * uSwell * wave);
  return normalize(vec3(
    heightNear(place - vec2(e, 0.0), growth) - heightNear(place + vec2(e, 0.0), growth),
    heightNear(place - vec2(0.0, e), growth) - heightNear(place + vec2(0.0, e), growth),
    2.0 * e));
}

void main() {
  if (vShore < 0.0) {
    outColor = vec4(uInk, 1.0);
    return;
  }

  vec3 n = facing(vAt.xy);
  float slant = max(0.0, dot(n, uSun)) / uSun.z;
  float sun = slant > 0.0 ? min(1.0, slant) * sunReaching(vAt + n * 0.02) : 0.0;
  float sky = mix(1.0, texture(uSkylight, within(uSeaBox, vAt.xy)).r, risen(vAt.xy));
  float light = 0.42 * sky * (0.5 + 0.5 * n.z) + 0.58 * sun;

  // Dark ink gathers in the shade. Pale ink is the light itself.
  float weight = mix(uWeights.x, uWeights.y, mix(light, 1.0 - light, uDarkInk));
  float line = ruled(vAt.y, weight);

  float row = vAt.y / uSpacing;
  float rowInPixels = 1.0 / (max(length(vec2(dFdx(row), dFdy(row))), 1e-5) * uPixel);
  float band = ruled(vAt.y, 0.5 * vSignal * uWeights.w * rowInPixels);

  float shoreInPixels = vShore / max(length(vec2(dFdx(vShore), dFdy(vShore))), 1e-5);
  float coast = stroke(shoreInPixels, uWeights.z);

  vec3 ink = mix(mix(uGround, uInk, mix(0.4 + 0.6 * light, 1.0, uDarkInk)), uInk, coast);
  vec3 color = uGround;
  if (uDarkInk > 0.5) {
    color = mix(color, uSignal, band);
    color = mix(color, ink, max(line, coast));
  } else {
    color = mix(color, ink, max(line, coast));
    color = mix(color, uSignal * (0.62 + 0.38 * light), band);
  }
  outColor = vec4(color, 1.0);
}
`

/** The sun's own view of the scene: depth only. */
export const depthFragment = `${HEADER}
void main() {}
`

export const stakeVertex = `${HEADER}
layout(location = 0) in vec3 aCorner; // -1 to 1 across, 0 to 1 up
layout(location = 1) in vec3 aNormal;
uniform mat4 uView;
uniform vec4 uStake; // place, half its width, height of its top
out vec3 vNormal;

void main() {
  vNormal = aNormal;
  gl_Position = uView * vec4(uStake.xy + aCorner.xy * uStake.z, aCorner.z * uStake.w, 1.0);
}
`

export const stakeFragment = `${HEADER}
uniform vec3 uSun;
uniform vec3 uSignal;
in vec3 vNormal;
out vec4 outColor;

void main() {
  outColor = vec4(uSignal * mix(0.84, 1.0, clamp(dot(vNormal, uSun) / uSun.z, 0.0, 1.0)), 1.0);
}
`

export const seaVertex = `${HEADER}
layout(location = 0) in vec2 aCorner;
uniform mat4 uView;
uniform vec4 uSeaBox;
out vec2 vPlace;

void main() {
  vPlace = uSeaBox.xy + aCorner / uSeaBox.zw;
  gl_Position = uView * vec4(vPlace, 0.0, 1.0);
}
`

/** The sea is the page itself, hatched where the land shades it. */
export const seaFragment = `${HEADER}${CHART}${LAND}${LIGHT}${ENGRAVING}
uniform vec4 uSea; // half-width in full shade, opacity, share from open sky, 1 to hatch the light instead
in vec2 vPlace;
out vec4 outColor;

void main() {
  float sky = mix(1.0, texture(uSkylight, within(uSeaBox, vPlace)).r, risen(vPlace));
  float sun = sunReaching(vec3(vPlace, 0.004));
  float near = clamp((1.0 - sky) * uSea.z, 0.0, 1.0);
  float shade = mix(clamp(near + 0.85 * (1.0 - sun), 0.0, 1.0), near * sun, uSea.w);
  float cover = ruled(vPlace.y, uSea.x * shade) * uSea.y;
  outColor = vec4(uInk * cover, cover);
}
`

export const skylightVertex = `${HEADER}
layout(location = 0) in vec2 aCorner;
uniform vec4 uSeaBox;
out vec2 vPlace;

void main() {
  vPlace = uSeaBox.xy + aCorner / uSeaBox.zw;
  gl_Position = vec4(aCorner * 2.0 - 1.0, 0.0, 1.0);
}
`

/** For each point, looks out in 20 directions for the terrain that hides the sky. */
export const skylightFragment = `${HEADER}${CHART}${LAND}
in vec2 vPlace;
out vec4 outColor;

float surface(vec2 place) {
  vec2 at = within(uLandBox, place);
  if (any(greaterThan(abs(at - 0.5), vec2(0.5)))) return 0.0;
  vec2 node = texture(uGrid, at).rg;
  return node.r > 0.0 ? uBase + landHeight(node, 1.0, 0.0) : 0.0;
}

void main() {
  float here = surface(vPlace);
  float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float open = 0.0;
  for (int a = 0; a < 20; a++) {
    float angle = (float(a) + turn) * 0.314159265;
    vec2 heading = vec2(cos(angle), sin(angle));
    float horizon = 0.0;
    for (int i = 1; i <= 12; i++) {
      float reach = 1.1 * pow((float(i) - turn * 0.5) / 12.0, 1.7);
      horizon = max(horizon, (surface(vPlace + heading * reach) - here) / reach);
    }
    open += 1.0 / (1.0 + horizon * horizon);
  }
  outColor = vec4(open / 20.0);
}
`
