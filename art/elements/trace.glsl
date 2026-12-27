// Path tracer for one object under a fixed studio light: a large soft box up left, a strip on the right, a pale floor.
in vec2 at;
out vec4 result;
uniform sampler2D before;
uniform vec4 view; // centre and size of the picture, in object units on the plane z = 0
uniform int pass;
uniform float pixels;

const float CAMERA = 11.;
const int BOUNCES = 5;

float field(vec3 p) { best = 1e9; part = 0; object(p); return best; }

uint state;
uint scramble(uint x) { x = x * 747796405u + 2891336453u; x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u; return (x >> 22u) ^ x; }
// Each use has its own evenly spread sequence over the passes, shifted per pixel, so the noise falls faster than with plain random numbers.
float draw(int use) {
  state = scramble(state);
  // Behind glass a path takes many turns that would share one sequence and settle on a grain, so there each pass draws at random.
  if (behindGlass) return float(scramble(state + uint(pass) * 2654435769u) >> 8u) / 16777216.;
  float roots[8] = float[8](.41421356, .73205081, .23606798, .64575131, .31662479, .60555128, .12310563, .35889894);
  float shift = float(state >> 8u) / 16777216.;
  return use < 8 ? fract(shift + float(pass) * roots[use]) : fract(shift + float(pass) * .61803399);
}

mat3 facing() {
  vec2 a = radians(LOOK);
  mat3 yaw = mat3(cos(a.x), 0, -sin(a.x), 0, 1, 0, sin(a.x), 0, cos(a.x));
  mat3 pitch = mat3(1, 0, 0, 0, cos(a.y), sin(a.y), 0, -sin(a.y), cos(a.y));
  return pitch * yaw;
}

float panel(vec3 d, vec3 centre, vec3 up, vec2 size, float soft) {
  vec3 n = normalize(centre), r = normalize(cross(up, n)), u = cross(n, r);
  float f = dot(d, n);
  if (f <= 0.) return 0.;
  vec2 q = abs(vec2(dot(d, r), dot(d, u)) / f) - size;
  return smoothstep(soft, -soft, max(q.x, q.y));
}
vec3 studio(vec3 d) {
  vec3 c = mix(vec3(.62, .56, .66), vec3(.86, .92, 1.04), smoothstep(-.7, .7, d.y));
  c *= mix(.8, 1.05, smoothstep(-.1, .55, abs(d.y + .05)));
  c += vec3(1., .98, .95) * 5.2 * panel(d, vec3(-.75, 1., .75), vec3(0, 1, 0), vec2(.55, .5), .1);
  c += vec3(.9, .95, 1.) * 1.7 * panel(d, vec3(1., .15, .35), vec3(0, 1, 0), vec2(.16, .9), .08);
  c += vec3(1., .95, 1.) * 1.6 * panel(d, vec3(.3, .8, -1.), vec3(0, 1, 0), vec2(.9, .3), .15);
  return c;
}

float march(vec3 o, vec3 d) {
  float b = dot(o, d), c = dot(o, o) - REACH * REACH, h = b * b - c;
  if (h < 0.) return -1.;
  h = sqrt(h);
  float t = max(-b - h, 0.), end = -b + h;
  for (int i = 0; i < 220 && t < end; i++) {
    float s = field(o + d * t);
    if (s < .0006) return t;
    t += s * STEP;
  }
  return -1.;
}
vec3 slope(vec3 p) {
  const vec2 e = vec2(1, -1) * .0012;
  return normalize(e.xyy * field(p + e.xyy) + e.yyx * field(p + e.yyx) + e.yxy * field(p + e.yxy) + e.xxx * field(p + e.xxx));
}
mat3 around(vec3 n) { vec3 a = abs(n.y) < .9 ? vec3(0, 1, 0) : vec3(1, 0, 0), t = normalize(cross(a, n)); return mat3(t, cross(n, t), n); }
vec3 halfway(vec3 v, float a, vec2 u) {
  vec3 s = normalize(vec3(a * v.xy, v.z));
  float l = dot(s.xy, s.xy);
  vec3 t1 = l > 0. ? vec3(-s.y, s.x, 0) / sqrt(l) : vec3(1, 0, 0), t2 = cross(s, t1);
  float r = sqrt(u.x), f = 2. * PI * u.y, x = r * cos(f), y = r * sin(f), k = .5 * (1. + s.z);
  y = (1. - k) * sqrt(1. - x * x) + k * y;
  vec3 h = x * t1 + y * t2 + sqrt(max(0., 1. - x * x - y * y)) * s;
  return normalize(vec3(a * h.xy, max(1e-5, h.z)));
}

void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  state = scramble(uint(cell.x) + 4099u * uint(cell.y));
  behindGlass = false;
  mat3 world = facing(), object = transpose(world);
  vec2 q = view.xy + (at - .5 + (vec2(draw(0), draw(1)) - .5) / pixels) * view.zw;
  vec3 o = object * vec3(0, 0, CAMERA), d = object * normalize(vec3(q, -CAMERA));
  vec3 light = vec3(0), through = vec3(1);
  float cover = 0.;
  for (int i = 0; i < BOUNCES; i++) {
    float t = march(o, d);
    if (t < 0.) { if (cover > 0.) light += through * studio(world * d); break; }
    vec3 p = o + d * t, n = slope(p);
    field(p);
    Surface s = surface(part, p);
    if (dot(n, d) > 0.) n = normalize(n - 1.02 * dot(n, d) * d);
    if (s.glow < 0.) {
      float chance = draw(8);
      behindGlass = true;
      if (chance > .1 + .9 * pow(1. - clamp(-dot(n, d), 0., 1.), 3.)) { o = p + d * .002; continue; }
      s.glow = 0.;
    }
    cover = 1.;
    light += through * s.colour * s.glow;
    mat3 frame = around(n);
    vec3 v = -d * frame;
    float edge = pow(1. - clamp(v.z, 0., 1.), 5.), a = s.rough * s.rough;
    vec3 base = mix(vec3(.045), s.colour, s.metal), mirror = base + (max(vec3(1. - s.rough), base) - base) * edge;
    float share = s.metal > .5 ? 1. : clamp(mirror.x, i == 0 ? .35 : .1, .9);
    int use = i == 0 ? 2 : i == 1 ? 5 : 8;
    vec2 u = vec2(draw(use + 1), draw(use + 2));
    if (draw(use) < share) {
      vec3 h = halfway(v, a, u), r = reflect(-v, h);
      if (r.z <= 0.) break;
      float cosine = clamp(dot(v, h), 0., 1.), g = 2. * r.z / (r.z + sqrt(a * a + (1. - a * a) * r.z * r.z));
      through *= (base + (max(vec3(1. - s.rough), base) - base) * pow(1. - cosine, 5.)) * g / share;
      d = frame * r;
    } else {
      float r = sqrt(u.x), f = 2. * PI * u.y;
      d = frame * vec3(r * cos(f), r * sin(f), sqrt(1. - u.x));
      through *= s.colour * (1. - mirror) / (1. - share);
    }
    o = p + n * .003;
  }
  // One lucky path must not leave a bright speck.
  result = texelFetch(before, cell, 0) + vec4(min(light, 12.), cover);
}
