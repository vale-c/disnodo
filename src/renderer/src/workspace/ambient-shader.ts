export const vertexSource = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }
`;

/*
 * A rope comes apart under the new-task form: disnodare, to untie. Five strands
 * twist into a rope from the bottom left, loosen, and fray out to the right. One
 * strand, in the accent colour, pulls free and rises into the form.
 *
 * Each strand is a tube shaded by one light, drawn front-most first, and
 * thresholded through an 8x8 ordered dither, so every pixel is either ink or
 * nothing. The page's colours come in as ink and accent.
 */
export const fragmentSource = `#version 300 es
precision highp float;
uniform vec2 size;      // canvas pixels
uniform float time;     // seconds
uniform vec2 tilt;      // -1 to 1, eased: the pointer's parallax
uniform vec4 clearing;  // the form in canvas pixels: left, top, right, bottom, y down
uniform vec3 ink;
uniform vec3 accent;
out vec4 color;

const int STRANDS = 5;
const int FREED = 1;
const float TAU = 6.2831853;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}

float bayer(vec2 p) {
  uvec2 q = uvec2(p) & 7u;
  uint v = 0u;
  for (uint i = 0u; i < 3u; i++) v |= ((((q.x ^ q.y) >> i) & 1u) << 1u | ((q.y >> i) & 1u)) << (4u - 2u * i);
  return (float(v) + 0.5) / 64.0;
}

float radius() { return size.y * 0.018; }

// Where strand i crosses column x: its height in canvas pixels, and its depth from -1 (back) to 1.
vec2 strand(int i, float x) {
  float fi = float(i);
  float unit = size.y;
  float w = radius();
  float depth = (hash(vec2(fi, 3.0)) - 0.5) * 1.2;
  // Once free, nearer strands slide further with the pointer.
  x += tilt.x * 14.0 * depth * smoothstep(0.3, 0.9, x / size.x);
  float t = x / size.x;
  float axis = mix(size.y * 1.02, clearing.w + unit * 0.2, smoothstep(-0.1, 0.75, t));
  axis += sin(t * 3.1 + time * 0.05) * unit * 0.025;
  // 0 while twisted into the rope, 1 once free.
  float loose = smoothstep(0.3, 0.92, t + (hash(vec2(fi, 7.0)) - 0.5) * 0.12);
  float twist = fi / float(STRANDS) * TAU + x / (w * 1.6) * (1.0 - 0.7 * loose) - time * 0.18 + tilt.x * 1.2;
  float spread = (fi - float(STRANDS - 1) * 0.5) * unit * 0.075;
  float wave = (noise(vec2(x / (unit * 0.35) + fi * 9.1, time * 0.04 + fi)) - 0.5) * unit * 0.12;
  float free_ = axis + spread + wave;
  if (i == FREED) free_ = mix(free_, clearing.w - w, smoothstep(0.36, 0.66, t));
  float y = mix(axis + sin(twist) * w * 1.25, free_, loose);
  float z = mix(cos(twist), depth, loose);
  return vec2(y + tilt.y * 8.0 * z, z);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  float w = radius();
  float front = -9.0, level = 0.0, hot = 0.0;
  vec3 light = normalize(vec3(-0.35 + tilt.x * 0.4, -0.75 + tilt.y * 0.3, 0.6));
  float x = p.x + tilt.x * 6.0;
  for (int i = 0; i < STRANDS; i++) {
    vec2 here = strand(i, x);
    float slope = strand(i, x + 1.0).x - here.x;
    float s = (p.y - here.x) / sqrt(1.0 + slope * slope) / w;
    if (abs(s) >= 1.0 || here.y <= front) continue;
    front = here.y;
    vec3 normal = normalize(vec3(-slope * s, s, sqrt(1.0 - s * s)));
    // Strands behind are darker, and a dark rim keeps touching strands apart.
    level = (0.12 + 0.88 * max(dot(normal, light), 0.0))
      * mix(0.55, 1.0, here.y * 0.5 + 0.5)
      * smoothstep(1.0, 0.78, abs(s));
    hot = i == FREED ? 1.0 : 0.0;
    // The freed strand ends inside the form.
    if (i == FREED) level *= 1.0 - smoothstep(0.7, 0.78, x / size.x);
  }
  // The free ends fray into dots, and nothing crowds the form.
  level *= 1.0 - smoothstep(0.82, 1.0, p.x / size.x);
  vec2 outside = max(max(clearing.xy - p, p - clearing.zw), 0.0);
  level *= smoothstep(4.0, size.y * 0.07, length(outside));
  color = vec4(mix(ink, accent, hot), 1.0) * step(bayer(p), level);
}
`;
