import type { TaskArtwork } from '@shared/task-artwork';

export const vertexSource = `#version 300 es
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}
`;

const shared = `#version 300 es
precision highp float;
uniform vec2 size;
uniform vec2 tilt;
// Form bounds in canvas pixels, measured from the top left.
uniform vec4 clearing;
uniform vec3 ink;
uniform vec3 accent;
out vec4 color;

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

`;

// Five shaded tubes twist together, then separate as the accent strand meets the composer.
const unravel = `
const int STRANDS = 5;
const int FREED = 1;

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
  axis += sin(t * 3.1) * unit * 0.025;
  // 0 while twisted into the rope, 1 once free.
  float loose = smoothstep(0.3, 0.92, t + (hash(vec2(fi, 7.0)) - 0.5) * 0.12);
  float twist = fi / float(STRANDS) * TAU + x / (w * 1.6) * (1.0 - 0.7 * loose) + tilt.x * 1.2;
  float spread = (fi - float(STRANDS - 1) * 0.5) * unit * 0.075;
  float wave = (noise(vec2(x / (unit * 0.35) + fi * 9.1, fi)) - 0.5) * unit * 0.12;
  float free_ = axis + spread + wave;
  if (i == FREED) free_ = mix(free_, clearing.w - w, smoothstep(0.36, 0.66, t));
  float y = mix(axis + sin(twist) * w * 1.25, free_, loose);
  float z = mix(cos(twist), depth, loose);
  return vec2(y + tilt.y * 8.0 * z, z);
}

vec2 artwork(vec2 p) {
  if (p.y < clearing.w - size.y * 0.25) return vec2(0.0);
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
      * (1.0 - smoothstep(0.78, 1.0, abs(s)));
    hot = i == FREED ? 1.0 : 0.0;
    // The freed strand ends inside the form.
    if (i == FREED) level *= 1.0 - smoothstep(0.7, 0.78, x / size.x);
  }
  level *= 1.0 - smoothstep(0.82, 1.0, p.x / size.x);
  return vec2(level, hot);
}
`;

// An oblique view of a ring system. Depth is shared by the sphere and its orbital plane.
const orrery = `
vec2 artwork(vec2 p) {
  float room = max(size.y - clearing.w, 1.0);
  float unit = min(size.x * 0.24, room * 0.58);
  vec2 origin = vec2(size.x * 0.63, clearing.w + room * 0.53);
  vec2 q = (p - origin) / unit;
  if (abs(q.x) > 2.6 || abs(q.y) > 1.3) return vec2(0.0);
  float angle = -0.29 + tilt.x * 0.027;
  mat2 rotate = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
  vec2 v = rotate * (q + tilt * 0.052);
  float incline = 0.30 + tilt.y * 0.035;
  vec2 plane = v / vec2(1.0, incline);
  float r = length(plane);
  float edge = (1.0 - smoothstep(1.25, 2.22, length(q * vec2(1.0, 1.7))))
    * (1.0 - smoothstep(0.90, 1.0, p.x / size.x));
  float level = 0.0, tint = 0.0;

  // Sparse stars and two orbital tracks establish scale outside the rings.
  vec2 field = p + tilt * 2.0;
  vec2 cell = floor(field / 7.0);
  float star = hash(cell);
  vec2 offset = floor(2.0 + 4.0 * vec2(star, hash(cell + 8.0)));
  if (star > 0.85 && all(equal(floor(mod(field, 7.0)), offset))) level = 0.42 * edge;
  float radialPixel = max(fwidth(r), 0.0001);
  float orbit = min(abs(r - 1.22), abs(r - 1.86)) / radialPixel;
  level = max(level, (1.0 - smoothstep(0.12, 0.92, orbit)) * 0.56 * edge);

  float disk = length(v) / 0.50;
  float sphereDepth = 0.50 * sqrt(max(1.0 - disk * disk, 0.0));
  bool sphere = disk < 1.0;
  if (sphere) {
    vec3 n = vec3(v, sphereDepth) / 0.50;
    float sun = max(dot(n, normalize(vec3(-0.88, -0.43, 0.28))), 0.0);
    float latitude = n.y * 0.74 - n.z * 0.39;
    float band = sin(latitude * 42.0 + sin(latitude * 14.0) * 1.6);
    level = (0.10 + pow(sun, 0.83) * 0.85) * (0.89 + band * 0.11);
  }

  float ringDepth = plane.y * sqrt(1.0 - incline * incline);
  if (r > 0.66 && r < 1.03 && (!sphere || ringDepth > sphereDepth)) {
    float gap = smoothstep(0.012, 0.027, abs(r - 0.875));
    float bands = 0.63 + 0.16 * sin(r * 146.0) + 0.1 * sin(r * 57.0);
    float shadow = 1.0 - smoothstep(0.0, 0.40, plane.x) *
      (1.0 - smoothstep(0.12, 0.55, abs(plane.y + 0.13)));
    level = gap * bands * mix(0.23, 1.0, shadow);
    tint = 1.0;
  }

  vec2 moon = v - vec2(-1.69, -0.78 * incline);
  float m = length(moon) / 0.097;
  if (m < 1.0) {
    vec3 n = vec3(moon / 0.097, sqrt(1.0 - m * m));
    level = 0.13 + 0.85 * max(dot(n, vec3(-0.8, -0.48, 0.36)), 0.0);
    tint = 1.0;
  }
  return vec2(level, tint);
}
`;

// A terrain sampler projects equally spaced cuts through the same height field.
// The first intersected cut hides the mesh behind it.
const relief = `
float terrain(vec2 p) {
  float summit = exp(-dot(p * vec2(1.12, 1.78), p));
  float saddle = exp(-dot((p - vec2(0.85, 0.19)) * vec2(1.75, 2.7), p - vec2(0.85, 0.19)));
  float strata = sin(p.x * 8.4 + p.y * 5.2) * sin(p.x * 4.2 - p.y * 13.0);
  return (summit * 0.87 + saddle * 0.46) * (0.82 + 0.18 * strata);
}

vec2 artwork(vec2 p) {
  float room = max(size.y - clearing.w, 1.0);
  float unit = min(room * 0.74, size.x * 0.48);
  vec2 q = (p - vec2(size.x * 0.52, clearing.w + room * 0.78)) / unit;
  if (q.y < -1.08 || q.y > 0.44 || abs(q.x) > 2.8) return vec2(0.0);
  float previous = 0.42;
  for (int i = 0; i <= 25; i++) {
    float z = float(i) / 25.0;
    float scale = mix(1.0, 0.55, z);
    float x = (q.x + tilt.x * mix(0.07, 0.016, z)) / scale + 0.4 * (z - 0.5);
    float y = (z - 0.60) * 2.65;
    float h = terrain(vec2(x, y));
    float projected = 0.39 - z * 0.62 - h * scale + tilt.y * 0.062 * scale;
    if (q.y >= projected) {
      float line = 1.0 - smoothstep(0.15, 1.3, (q.y - projected) * unit);
      float grid = 1.0 - smoothstep(0.08, 0.62, abs(fract(x * 5.5 + 0.5) - 0.5) * unit * 0.12);
      float slope = clamp((previous - projected) * 12.0, 0.0, 1.0);
      float fade = (1.0 - smoothstep(0.64, 2.05, abs(x))) * smoothstep(0.0, 0.19, z)
        * (1.0 - smoothstep(0.89, 0.995, p.y / size.y));
      float major = mod(float(i), 5.0) == 0.0 ? 1.0 : 0.0;
      float level = max(line * mix(0.80, 1.0, major), grid * 0.32);
      level = max(level, slope * 0.09);
      return vec2(level * fade * mix(1.0, 0.65, z), major * line);
    }
    previous = projected;
  }
  return vec2(0.0);
}
`;

const scenes: Record<Exclude<TaskArtwork, 'off'>, string> = { unravel, orrery, relief };

export function fragmentSource(scene: Exclude<TaskArtwork, 'off'>): string {
  return `${shared}${scenes[scene]}
void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  vec2 outside = max(max(clearing.xy - p, p - clearing.zw), 0.0);
  float fade = smoothstep(2.0, max(5.0, size.y * 0.07), length(outside));
  vec2 sample_ = artwork(p);
  color = vec4(mix(ink, accent, sample_.y), 1.0) * step(bayer(p), sample_.x * fade);
}
`;
}
