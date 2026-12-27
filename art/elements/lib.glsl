// Shapes, joins and surfaces the objects are built from. Units: an object is about 2 wide; x right, y up, z towards the viewer.

const float PI = 3.14159265;

// A glow below 0 marks clear glass.
struct Surface { vec3 colour; float rough; float metal; float glow; };
// Set once a ray has passed glass, so only the front of a glass part is drawn.
bool behindGlass;

float best;
int part;
void put(float d, int id) { if (d < best) { best = d; part = id; } }

mat2 turn(float degrees) { float a = radians(degrees), c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
vec2 mirrorX(vec2 p) { return vec2(abs(p.x), p.y); }
vec3 mirrorX(vec3 p) { return vec3(abs(p.x), p.yz); }
// Folds the plane into n equal wedges; the wedge is centred on +y.
vec2 petals(vec2 p, float n) { float w = 2. * PI / n, a = atan(p.x, p.y); a = mod(a + w / 2., w) - w / 2.; return length(p) * vec2(sin(a), cos(a)); }

float join(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * h * k / 6.; }
float cut(float a, float b, float k) { return -join(-a, b, k); }
float both(float a, float b, float k) { return -join(-a, -b, k); }

// Flat outlines.
float disc(vec2 p, float r) { return length(p) - r; }
float rect(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
float stroke(vec2 p, vec2 a, vec2 b, float r) { vec2 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0., 1.)) - r; }
float arc(vec2 p, float r, float halfAngle, float w) {
  p.x = abs(p.x);
  float a = radians(halfAngle);
  vec2 e = vec2(sin(a), cos(a));
  return (e.y * p.x > e.x * p.y ? length(p - e * r) : abs(length(p) - r)) - w;
}
float triangle(vec2 p, vec2 a, vec2 b, vec2 c, float r) {
  vec2 ab = b - a, bc = c - b, ca = a - c, pa = p - a, pb = p - b, pc = p - c;
  vec2 q0 = pa - ab * clamp(dot(pa, ab) / dot(ab, ab), 0., 1.), q1 = pb - bc * clamp(dot(pb, bc) / dot(bc, bc), 0., 1.), q2 = pc - ca * clamp(dot(pc, ca) / dot(ca, ca), 0., 1.);
  float s = sign(ab.x * ca.y - ab.y * ca.x);
  vec2 d = min(min(vec2(dot(q0, q0), s * (pa.x * ab.y - pa.y * ab.x)), vec2(dot(q1, q1), s * (pb.x * bc.y - pb.y * bc.x))), vec2(dot(q2, q2), s * (pc.x * ca.y - pc.y * ca.x)));
  return -sqrt(d.x) * sign(d.y) - r;
}
float star(vec2 p, float n, float outer, float inner, float r) {
  p = petals(p, n);
  p.x = abs(p.x);
  float w = PI / n;
  vec2 a = vec2(0, outer), b = inner * vec2(sin(w), cos(w)), d = b - a, q = p - a;
  float t = clamp(dot(q, d) / dot(d, d), 0., 1.);
  return length(q - d * t) * sign(d.x * q.y - d.y * q.x) - r;
}
float heart(vec2 p, float s) {
  p = vec2(abs(p.x), p.y) / s;
  if (p.x + p.y > 1.) return (length(p - vec2(.25, .75)) - .35355) * s;
  float m = .5 * max(p.x + p.y, 0.);
  return sqrt(min(dot(p - vec2(0, 1), p - vec2(0, 1)), dot(p - m, p - m))) * sign(p.x - p.y) * s;
}

// Solids. `slab` gives an outline a thickness with round edges; `pillow` swells it like a cushion.
float slab(float d, float z, float h, float r) { vec2 q = vec2(d + r, abs(z) - h + r); return min(max(q.x, q.y), 0.) + length(max(q, 0.)) - r; }
float pillow(float d, float z, float h, float reach) {
  vec2 q = vec2(max(d + reach, 0.), z), r = vec2(reach, h);
  float k = length(q / r);
  return k * (k - 1.) / max(length(q / (r * r)), 1e-3);
}
float ball(vec3 p, float r) { return length(p) - r; }
float egg(vec3 p, vec3 r) { float k = length(p / r); return k * (k - 1.) / max(length(p / (r * r)), 1e-4); }
float box(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, max(q.y, q.z)), 0.) - r; }
float rod(vec3 p, vec3 a, vec3 b, float r) { vec3 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0., 1.)) - r; }
// Two balls and the cone that touches both.
float taper(vec3 p, vec3 a, vec3 b, float ra, float rb) {
  vec3 d = b - a, q = p - a;
  float len = length(d), y = dot(q, d) / len, x = sqrt(max(dot(q, q) - y * y, 0.));
  float slant = (ra - rb) / len, across = sqrt(1. - slant * slant), along = y * across - x * slant;
  if (along < 0.) return length(q) - ra;
  if (along > len * across) return length(p - b) - rb;
  return x * across + y * slant - ra;
}
float ring(vec3 p, float r, float w) { return length(vec2(length(p.xy) - r, p.z)) - w; }
// A round part about the y axis, and about the z axis.
float drum(vec3 p, float r, float h, float edge) { return slab(length(p.xz) - r, p.y, h, edge); }
float coin(vec3 p, float r, float h, float edge) { return slab(length(p.xy) - r, p.z, h, edge); }
float cone(vec3 p, float low, float high, float h, float r) {
  vec2 q = vec2(length(p.xz), p.y), a = vec2(low - r, -h + r), b = vec2(high - r, h - r), d = b - a;
  float side = dot(q - a, normalize(vec2(-d.y, d.x))) * -1.;
  vec2 e = q - a - d * clamp(dot(q - a, d) / dot(d, d), 0., 1.);
  float inside = max(side, abs(p.y) - h + r);
  if (inside < 0.) return inside - r;
  float cap = q.y > b.y ? length(vec2(max(q.x - b.x, 0.), q.y - b.y)) : q.y < a.y ? length(vec2(max(q.x - a.x, 0.), q.y - a.y)) : 1e9;
  return min(length(e), cap) - r;
}

// A tube along the closed curve an object gives as path(0..1). Each quarter of the curve is searched on its own, because two strands can lie side by side.
vec3 path(float t);
float tube(vec3 p, int perQuarter, float w) {
  float nearest = 1e9;
  for (int quarter = 0; quarter < 4; quarter++) {
    float near = 1e9, at = 0.;
    for (int i = 0; i < perQuarter; i++) {
      float t = (float(quarter) + (float(i) + .5) / float(perQuarter)) * .25;
      vec3 q = path(t) - p;
      if (dot(q, q) < near) { near = dot(q, q); at = t; }
    }
    for (int i = 0; i < 2; i++) {
      vec3 along = (path(at + .001) - path(at - .001)) / .002;
      at -= clamp(dot(path(at) - p, along) / dot(along, along), -.03, .03);
    }
    nearest = min(nearest, length(path(at) - p));
  }
  return nearest - w;
}

vec3 ink(int hex) { vec3 c = vec3((hex >> 16) & 255, (hex >> 8) & 255, hex & 255) / 255.; return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }
Surface gloss(int hex) { return Surface(ink(hex), .16, 0., 0.); }
// Two colours that run into each other from the top of the object to its foot.
Surface blend(int top, int foot, float y) { return Surface(mix(ink(foot), ink(top), smoothstep(-.85, .85, y)), .16, 0., 0.); }
Surface satin(int hex) { return Surface(ink(hex), .45, 0., 0.); }
Surface metal(int hex) { return Surface(ink(hex), .24, 1., 0.); }
Surface glass(int hex) { return Surface(ink(hex), .05, 0., -1.); }

const int GOLD = 0xFFD75E, SILVER = 0xDDE3EE, BRONZE = 0xE08A52;
