export const vertexSource = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/**
 * Three ribbons of threads that cross and never tangle. A pixel finds its thread by where it falls
 * across the ribbon, so the cost does not grow with the number of threads.
 */
export const fragmentSource = `#version 300 es
precision highp float;
uniform vec2 size, tilt;
// Form bounds in canvas pixels, measured from the top left.
uniform vec4 clearing;
uniform vec3 ink, accent, hues[6];
// grain is a thread's width in canvas pixels. grown runs from 0 to 1 as the threads are laid.
uniform float seed, depth, grown, grain;
// form and colour follow the lists in mount-artwork.ts.
uniform int form, colour, tasks;
// Shades rather than dots.
uniform bool even;
out vec4 color;

const float TAU = 6.2831853;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
float bayer(vec2 p) { uvec2 q = uvec2(p) & 7u; uint v = 0u; for (uint i = 0u; i < 3u; i++) v |= ((((q.x ^ q.y) >> i) & 1u) << 1u | ((q.y >> i) & 1u)) << (4u - 2u * i); return (float(v) + 0.5) / 64.0; }
float s(float n) { return hash(vec2(seed, n)); }
// The hues run in the order of the colour wheel, so a project's neighbouring pair always agrees.
vec3 projectHue(int k) { return hues[(int(s(9.0) * 6.0) + k) % 6]; }
// The accent and the project's pair, each ribbon fading from one to the next.
vec3 cloth(int b, float across) {
  vec3 trio[3] = vec3[3](accent, projectHue(0), projectHue(1));
  return mix(trio[b], trio[(b + 1) % 3], smoothstep(0.1, 0.9, across));
}
// Centre, half width (negative once turned over), depth of the centre, and turn, for ribbon b at x (0 to 1)
vec4 ribbon(int b, float x) {
  float fb = float(b), room = size.y - clearing.w, mid = clearing.w + room * 0.52, wide = room * 0.24;
  float far = fb - 1.0;
  x += tilt.x * 0.030 * depth * (fb + 0.4);
  if (form == 0) {
    float turn = s(1.0) * 1.2 - 0.9 + fb * 1.15 + x * (3.6 + s(2.0) * 2.4) + sin(x * 3.6 + s(3.0) * TAU) * 0.55 + tilt.y * 0.30 * depth + tilt.x * 0.35 * depth;
    float c = mid + room * (0.12 * sin(x * (3.4 + s(4.0) * 1.8) + s(5.0) * TAU + fb * 0.9) + far * 0.05) + tilt.y * 9.0 * depth * fb;
    return vec4(c, wide * (0.62 + 0.30 * fb) * cos(turn), fb * 1.5 - 2.0, turn);
  }
  if (form == 1) {
    // Loose and wide for one project, tight and narrow for another.
    float tight = s(1.0), swing = room * mix(0.21, 0.15, tight), a = x * mix(4.5, 13.0, tight) + s(2.0) * TAU + fb * TAU / 3.0 + tilt.x * 0.5 * depth;
    float c = mid + room * (0.05 * sin(x * 3.0 + s(3.0) * TAU) + (x - 0.5) * (s(4.0) - 0.5) * 0.2) + sin(a) * swing + tilt.y * 10.0 * depth * sin(2.0 * a);
    float turn = cos(a) * 0.75;
    return vec4(c, swing * 0.57 * cos(turn), sin(2.0 * a) * 1.2, turn);
  }
  if (form == 2) {
    float open = smoothstep(0.10, 1.05, x), turn = -0.25 + far * 0.30 + x * 0.5 + s(1.0) * 0.4 + tilt.x * 0.30 * depth + sin(fb) * 0.25;
    float c = mix(clearing.w + room * (0.72 + s(2.0) * 0.2), clearing.w + room * (0.46 + far * 0.20), smoothstep(0.0, 1.0, x)) + sin(x * 5.0 + s(3.0) * TAU) * room * 0.05 + tilt.y * 8.0 * depth * fb;
    return vec4(c, mix(room * 0.030, room * 0.36, open * open) * cos(turn), fb * 1.2 - 1.2, turn);
  }
  float c = mid + far * room * 0.24 + (noise(vec2(x * 2.6 + seed * 7.0, fb)) - 0.5) * room * 0.44 + tilt.y * 8.0 * depth * fb;
  float turn = 0.15 + noise(vec2(x * 2.2 + seed * 3.0 + tilt.x * 0.2 * depth, fb * 3.0));
  return vec4(c, room * 0.20 * cos(turn), fb, turn);
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y); float x = p.x / size.x;
  float front = -99.0, level = 0.0, alpha = 0.5; vec3 paint = ink;
  for (int b = 0; b < 3; b++) {
    vec4 r = ribbon(b, x), q = ribbon(b, x + 1.0 / size.x);
    float w = abs(r.y) < 1.2 ? (r.y < 0.0 ? -1.2 : 1.2) : r.y, u = (p.y - r.x) / w; if (abs(u) > 1.0) continue;
    float z = r.z + u * sin(r.w) * 0.5; if (z < front) continue; front = z;
    float n = form == 0 ? 22.0 : 30.0, at = (u * 0.5 + 0.5) * (n - 1.0), id = floor(at + 0.5), gap = 2.0 * abs(w) / (n - 1.0) / grain;
    float slope = (q.x - r.x) + u * (q.y - r.y), d = abs(at - id) * gap / sqrt(1.0 + slope * slope);
    float sheen = 0.5 + 0.5 * sin(r.w * 2.0 + u * 1.3 + 0.6), back = r.y < 0.0 ? 0.72 : 1.0;
    float lit = (0.26 + 0.74 * sheen * sheen) * back * mix(0.55, 1.0, form == 1 ? r.z * 0.4 + 0.5 : float(b) * 0.5);
    float line = 1.0 - smoothstep(0.30, 1.10, d); line = mix(line, 0.62, 1.0 - smoothstep(1.4, 2.8, gap));
    float body = 0.07 * sheen;
    // Open tasks: one bright thread each, spread over the ribbons. The first is the one you are starting, in the accent.
    // Silk and Fan keep them all on the front sheet, where no other can hide them.
    bool spread = form == 1 || form == 3;
    float hot = 0.0; int which = -1;
    for (int k = 0; k < tasks; k++) {
      if (b != (spread ? 2 - k % 3 : 2)) continue;
      float own = floor(fract(seed + float(k) * 0.618) * (n - 4.0) + 2.0);
      float away = abs(at - own) * gap / sqrt(1.0 + slope * slope);
      // At least a dot wide, or a small window breaks it into dashes.
      float bright = max(step(away * grain, 0.72), abs(id - own) < 0.5 ? 1.0 - smoothstep(0.75, 1.7, away) : 0.0);
      if (bright > hot) { hot = bright; which = k; }
    }
    line = max(line, hot);
    level = max(line * lit, body); paint = ink; alpha = 0.5;
    if (colour == 0) { level *= 0.85; if (which == 0) { paint = accent; level = max(level, line * 0.95); alpha = 0.9; } }
    if (colour == 1) { level *= 0.95; if (hot > 0.0) { alpha = 1.0; paint = which == 0 ? accent : projectHue(which); level = line * 1.0; } }
    if (colour == 2) { paint = hot > 0.0 ? ink : cloth(b, u * 0.5 + 0.5); level = hot > 0.0 ? line : level * 1.15; alpha = hot > 0.0 ? 1.0 : 0.85; }
  }
  level *= smoothstep(0.0, 0.10, x) * (1.0 - smoothstep(0.90, 1.0, x)) * smoothstep(0.0, 0.12, grown * 1.12 - x);
  vec2 o = max(max(clearing.xy - p, p - clearing.zw), 0.0); level *= smoothstep(2.0, max(5.0, size.y * 0.06), length(o)) * smoothstep(clearing.y, clearing.w, p.y);
  float on = even ? clamp(level, 0.0, 1.0) : step(bayer(p), level);
  on *= alpha; color = vec4(paint * on, on);
}`;
