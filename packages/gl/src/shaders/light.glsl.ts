// light.glsl.ts — the preview's one pass: BUILD.md §5.3 to §5.5 in float32, with Texture (relief:
// rel, sh, occl, sheen) when its maps are ready, then Finish (§5.9). It mirrors core's light.ts
// lightingAt, tone.ts toneMap and finish.ts finishPixel line for line; the lamps (and, with relief,
// the suns) arrive already prepared by core's prepareLighting (colours carry the white-adapt
// factor and Brightness), the finish by core's prepareFinish.

import { GRAIN_CELLS, GRAIN_SHIFT, ROOM_WRAP, WALL_EDGE } from 'core'; // WALL_EDGE: tool:wall
import { PATTERN } from './pattern.glsl.ts'; // tool:pattern

/** Most lights a document holds (§6), so the uniform arrays are this long. */
export const MAX_LAMPS = 8;
/** vec4s per lamp in u_lamp (see packLamps in preview.ts). */
export const LAMP_VEC4S = 8; // tool:pattern: 5 without patterns

export const VERTEX = `#version 300 es
void main() {
  // One triangle that covers the screen.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D u_photo;
uniform vec2 u_target;   // size of what is drawn, in pixels
uniform float u_aspect;  // a = H / W of the picture
uniform float u_scale;   // target pixels per picture width
uniform vec2 u_centre;   // the picture point (picture widths) at the target's centre
uniform bool u_unit;     // E is exactly (1, 1, 1) everywhere: show the photo as it is
uniform float u_split;   // v3 Compare: left of this x (target pixels) the photo as it is; -1 off
uniform vec3 u_base;     // ambient and suns, white-adapted
uniform float u_kappa;   // protect whites (5.7)
uniform float u_protect; // tone.highlightProtect
uniform int u_lamps;
uniform vec4 u_lamp[${MAX_LAMPS * LAMP_VEC4S}];
uniform bool u_relief;   // Texture on and its maps ready
uniform sampler2D u_slopes;          // RG16F: hHat slopes p, q per picture width
uniform highp sampler2DArray u_horizon; // R8 x 32: the horizon table (5.6)
uniform sampler2D u_aoTex;           // R8: hollows
uniform float u_rAspect; // relief width / height
uniform float u_tmax, u_depth, u_shadows, u_ao, u_sheen, u_sharp;
uniform float u_bounce;   // tool:bounce (5.12.1)
uniform float u_roomSide; // tool:roomside (5.12.2)
uniform vec3 u_room;      // tool:roomside: toward the room light's side
uniform bool u_even;      // tool:even (5.12.6)
uniform vec4 u_evenA;     // tool:even: centre, then t's factors along the side
uniform vec3 u_evenB;     // tool:even: tilt / 2, corners / 2, 1 / half diagonal^2
uniform vec3 u_evenT;     // tool:even: the tint
uniform bool u_glow;      // tool:glow (5.12.3): Glow is on and its maps are here
uniform sampler2D u_glowNear, u_glowFar; // RGB16F: the light that stands out, blurred near and far
uniform vec3 u_glowTint;  // finish.glow * mix(white, halation, glowWarmth)
uniform float u_glowMix;  // finish.glowSpread
uniform bool u_wall;      // tool:wall (5.12.7): the wall is on
uniform vec4 u_wallA;     // tool:wall: standoff, shadow, margin (picture widths), the lights it gets (u_lamp's first n)
uniform vec3 u_wallPaint; // tool:wall: the wall's paint, linear
uniform vec3 u_wallRoom;  // tool:wall: the room light alone, white-adapted
uniform float u_wallSoft; // tool:wall: how much further out the shadow's edge fades
uniform bool u_finish;   // Finish is not neutral (5.9)
uniform vec3 u_warm;     // warmth's colour, luma 1 ((1, 1, 1) at warmth 0)
uniform float u_contrast, u_saturation, u_vignette, u_grain;
uniform vec3 u_vig;      // the picture's centre (picture widths) and 1 / half its diagonal
uniform bool u_hasCurve;
uniform vec4 u_curve[64]; // the tone curve's 256 values, four to a vec4

out vec4 outColour;

float smoothstep0(float a, float b, float x) { // core's smoothstep, defined when b <= a
  if (!(b > a)) return x < a ? 0.0 : 1.0;
  float t = clamp((x - a) / (b - a), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 decode(vec3 v) { // the sRGB curve (Display P3 shares it)
  return mix(v / 12.92, pow((v + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), v));
}
vec3 encode(vec3 v) {
  v = clamp(v, 0.0, 1.0);
  return mix(v * 12.92, 1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), v));
}

const float PI = 3.141592653589793;
float horizonAt(vec2 uv, float f) { // f: direction in layers, [0, 32)
  float k0 = floor(f), t = f - k0, k1 = mod(k0 + 1.0, 32.0);
  float a = texture(u_horizon, vec3(uv, k0)).r, b = texture(u_horizon, vec3(uv, k1)).r;
  float ta = a * a * u_tmax, tb = b * b * u_tmax;
  return ta + (tb - ta) * t;
}
${PATTERN /* tool:pattern */}

vec3 lightingAt(vec2 P, vec3 paint, out vec3 S) { // paint: the photo's linear colour at P (tool:bounce)
  vec3 E = u_base, n = vec3(0.0, 0.0, 1.0);
  vec2 ruv = vec2(P.x, P.y * u_rAspect);
  S = vec3(0.0);
  if (u_relief) {
    vec2 pq = texture(u_slopes, ruv).rg;
    float bo = texture(u_aoTex, ruv).r, x = bo / (bo < 1.0 ? 1.0 - bo : 1e-12), xd = 2.0 * u_depth * x;
    float V = 1.0 - u_ao * xd / (1.0 + xd);
    n = normalize(vec3(-u_depth * pq, 1.0));
    vec3 A = vec3(V);
    if (u_bounce > 0.0) A = V / (1.0 - u_bounce * paint * (1.0 - V)); // tool:bounce
    if (u_roomSide > 0.0) A *= 1.0 + (min(4.0, max(0.0, dot(n, u_room) + ${ROOM_WRAP}) / (u_room.z + ${ROOM_WRAP})) - 1.0) * u_roomSide; // tool:roomside
    E *= A;
  }
  for (int i = 0; i < ${MAX_LAMPS}; i++) {
    if (i >= u_lamps) break;
    vec4 a = u_lamp[i * ${LAMP_VEC4S}];     // Lx, Ly, Lz, r0 (a sun: its direction)
    vec4 b = u_lamp[i * ${LAMP_VEC4S} + 1]; // l0z, falloff, intensity, spot
    vec4 s = u_lamp[i * ${LAMP_VEC4S} + 2]; // sx, sy, sz, sun
    vec4 c = u_lamp[i * ${LAMP_VEC4S} + 3]; // cosOuter, cosInner, size, a sun's horizon layer
    vec3 col = u_lamp[i * ${LAMP_VEC4S} + 4].rgb;
    vec3 l;
    float e, omega, lam = 1.0;
    if (s.w > 0.5) {
      l = a.xyz; e = b.z; omega = c.z;
    } else {
      vec3 D = vec3(a.x - P.x, a.y - P.y, a.z);
      float d = length(D);
      float q = a.w / d;
      float fall = 1.0 + (q * q - 1.0) * b.y;
      lam = min(D.z / d / b.x, 8.0);
      e = b.z * fall * lam;
      if (b.w > 0.5) e *= smoothstep0(c.x, c.y, -dot(D, s.xyz) / d);
      l = D / d; omega = c.z / d;
    }
    vec4 pu = u_lamp[i * ${LAMP_VEC4S} + 5]; // tool:pattern: the basis U and kind, V and softness, the shift
    if (pu.w > 0.5) e *= patternFactor(pu, u_lamp[i * ${LAMP_VEC4S} + 6], u_lamp[i * ${LAMP_VEC4S} + 7].xy, s.w > 0.5, P, a, s.xyz);
    if (u_relief) {
      float w = min(omega, 0.5);
      float rel = clamp(max(dot(n, l) + w, 0.0) / (l.z + w), 0.0, 4.0);
      float tanE = l.z / max(length(l.xy), 1e-6);
      float f = c.w;
      if (s.w < 0.5) { f = 32.0 * atan(-l.y, l.x) / (2.0 * PI); if (f < 0.0) f += 32.0; if (f >= 32.0) f -= 32.0; }
      float T = u_depth * horizonAt(ruv, f);
      float pw = max(omega, 0.004) * (1.0 + tanE * tanE);
      float sh = 1.0 - u_shadows * (1.0 - smoothstep0(-pw, pw, tanE - T));
      if (u_bounce > 0.0) { // tool:bounce: the far side's wall, lit, throws light back
        float fo = f + 16.0; if (fo >= 32.0) fo -= 32.0;
        float To = u_depth * horizonAt(ruv, fo);
        float wall = min(4.0, (0.7071067811865476 * (length(l.xy) + l.z) + w) / (l.z + w));
        E += u_bounce * 0.5 * (1.0 - inversesqrt(1.0 + To * To)) * wall * e * col * paint;
      }
      if (u_sheen > 0.0) {
        float cs = max(dot(n, normalize(l + vec3(0.0, 0.0, 1.0))), 0.0);
        if (cs > 0.0 && lam > 0.0) S += u_sheen * (e / lam) * sh * pow(cs, u_sharp) * col;
      }
      e *= rel * sh;
    }
    E += e * col;
  }
  if (u_even) { // tool:even
    vec2 d = P - u_evenA.xy;
    float t = dot(d, u_evenA.zw), r2 = dot(d, d) * u_evenB.z;
    E *= ((1.0 + u_evenB.x * t) / (1.0 - u_evenB.x * t)) * ((1.0 + u_evenB.y * r2) / (1.0 - u_evenB.y * r2)) * u_evenT;
  }
  return E;
}

vec3 wallLightAt(vec2 P) { // tool:wall (5.12.7): the wall at z = -standoff, no relief, the piece's shadow
  vec3 E = u_wallRoom;
  float st = u_wallA.x, ha = 0.5 * u_aspect;
  for (int i = 0; i < ${MAX_LAMPS}; i++) {
    if (float(i) >= u_wallA.w) break;
    vec4 a = u_lamp[i * ${LAMP_VEC4S}], b = u_lamp[i * ${LAMP_VEC4S} + 1], s = u_lamp[i * ${LAMP_VEC4S} + 2], c = u_lamp[i * ${LAMP_VEC4S} + 3];
    float e, pw = max(c.z * st / a.z, ${WALL_EDGE});
    vec2 X;
    if (s.w > 0.5) { e = b.z; X = P + a.xy * (st / a.z); }
    else {
      vec3 D = vec3(a.x - P.x, a.y - P.y, a.z + st);
      float d = length(D), q = a.w / d;
      e = b.z * (1.0 + (q * q - 1.0) * b.y) * min(D.z / d / b.x, 8.0);
      if (b.w > 0.5) e *= smoothstep0(c.x, c.y, -dot(D, s.xyz) / d);
      X = P + D.xy * (st / D.z);
    }
    vec4 pu = u_lamp[i * ${LAMP_VEC4S} + 5]; // tool:pattern
    if (pu.w > 0.5) e *= patternFactor(pu, u_lamp[i * ${LAMP_VEC4S} + 6], u_lamp[i * ${LAMP_VEC4S} + 7].xy, s.w > 0.5, P, vec4(a.xy, a.z + st, a.w), s.xyz);
    vec2 r = abs(X - vec2(0.5, ha)) - vec2(0.5, ha);
    float sd = length(max(r, 0.0)) + min(max(r.x, r.y), 0.0);
    e *= 1.0 - u_wallA.y * (1.0 - smoothstep0(-pw, pw + u_wallSoft, sd));
    E += e * u_lamp[i * ${LAMP_VEC4S} + 4].rgb;
  }
  return E;
}

vec3 toneMap(vec3 c, vec3 E, vec3 S) {
  vec3 lit = c * E + S;
  float Y = luma(c), Ylit = luma(lit);
  if (Y < 1e-6 || !(Ylit > 0.0)) return clamp(lit, 0.0, 1.0);
  float gain = Ylit / Y;
  float Yl = min(Ylit, 1.0);
  float Yp = gain <= 1.0 ? Ylit : Y >= 1.0 ? 1.0 : Y + (Y * (1.0 - Y) * (gain - 1.0)) / (1.0 - 2.0 * Y + Y * gain);
  float Yo = Yl + (Yp - Yl) * u_protect;
  lit *= Yo / Ylit;
  float m = max(lit.r, max(lit.g, lit.b));
  if (m > 1.0) lit = Yo + (lit - Yo) * ((1.0 - Yo) / (m - Yo));
  return max(lit, 0.0);
}

float smoothstep01(float x) { float t = clamp(x, 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float curveAt(float v) {
  float x = clamp(255.0 * v, 0.0, 255.0);
  int i = min(254, int(floor(x)));
  float a = u_curve[i >> 2][i & 3], b = u_curve[(i + 1) >> 2][(i + 1) & 3];
  return a + (b - a) * (x - float(i));
}
uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float grainAt(vec2 P) { // core's grainAt: GRAIN_CELLS cells across, shifted GRAIN_SHIFT of a cell
  uvec2 c = uvec2(ivec2(floor(P * ${GRAIN_CELLS}.0 + ${GRAIN_SHIFT}))); // through int: left of or above the piece wraps as core's does (tool:wall)
  return float(pcg(c.x + pcg(c.y))) / 4294967296.0;
}
vec3 finish(vec3 c, vec2 P) { // linear in, display-encoded out
  c *= u_warm;
  vec3 v = mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
  if (u_contrast < 0.0) v = 0.5 + (v - 0.5) * (1.0 + u_contrast);
  else if (u_contrast > 0.0) v += (vec3(smoothstep01(v.r), smoothstep01(v.g), smoothstep01(v.b)) - v) * u_contrast;
  if (u_saturation != 0.0) { float grey = luma(v); v = grey + (v - grey) * (1.0 + u_saturation); }
  if (u_hasCurve) v = vec3(curveAt(v.r), curveAt(v.g), curveAt(v.b));
  if (u_vignette > 0.0) v *= 1.0 - u_vignette * smoothstep0(0.55, 1.15, length(P - u_vig.xy) * u_vig.z);
  if (u_grain > 0.0) v += u_grain * 0.3 * (grainAt(P) - 0.5);
  return clamp(v, 0.0, 1.0);
}

void main() {
  // Picture point of this pixel (5.1: x right, y down, in picture widths).
  vec2 f = vec2(gl_FragCoord.x, u_target.y - gl_FragCoord.y);
  vec2 P = u_centre + (f - 0.5 * u_target) / u_scale;
  vec2 uv = vec2(P.x, P.y / u_aspect);
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) {
    float m = u_wallA.z; // tool:wall: inside the margin, the wall
    if (!u_wall || P.x < -m || P.y < -m || P.x > 1.0 + m || P.y > u_aspect + m) { outColour = vec4(0.0); return; }
    vec3 S = vec3(0.0);
    if (u_glow) S = u_glowTint * mix(texture(u_glowNear, uv).rgb, texture(u_glowFar, uv).rgb, u_glowMix); // tool:glow: edges clamped
    vec3 lin = toneMap(u_wallPaint, wallLightAt(P) * u_kappa, S);
    outColour = vec4(u_finish ? finish(lin, P) : encode(lin), 1.0);
    return;
  }
  vec4 px = texture(u_photo, uv);
  if (u_unit || gl_FragCoord.x < u_split) { outColour = px; return; }
  vec3 S, c = decode(px.rgb);
  vec3 E = lightingAt(P, c, S) * u_kappa;
  S *= u_kappa;
  if (u_glow) S += u_glowTint * mix(texture(u_glowNear, uv).rgb, texture(u_glowFar, uv).rgb, u_glowMix); // tool:glow (its maps carry kappa)
  bool same = all(equal(E, vec3(1.0))) && all(equal(S, vec3(0.0)));
  if (same && !u_finish) { outColour = px; return; }
  vec3 lin = same ? c : toneMap(c, E, S);
  outColour = vec4(u_finish ? finish(lin, P) : encode(lin), px.a);
}`;
