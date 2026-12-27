#define CURVE
#define LOOK vec2(-14, 18)
vec3 path(float t) {
  t *= 2. * PI;
  return vec3(sin(t) + 2. * sin(2. * t), cos(t) - 2. * cos(2. * t), -1.1 * sin(3. * t)) * .32;
}
void object(vec3 p) { put(tube(p, 6, .185), 1); }
Surface surface(int id, vec3 p) { return Surface(mix(ink(0xFF4F8B), ink(0xFFB648), smoothstep(-.9, .9, p.y - .4 * p.x)), .12, 0., 0.); }
#define REACH 1.25
