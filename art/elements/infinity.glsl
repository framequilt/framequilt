#define CURVE
#define LOOK vec2(-16, 14)
vec3 path(float t) {
  t *= 2. * PI;
  float k = 1. + sin(t) * sin(t);
  return vec3(cos(t) / k, 1.25 * sin(t) * cos(t) / k, .16 * sin(t));
}
void object(vec3 p) { put(tube(p, 5, .17), 1); }
Surface surface(int id, vec3 p) { return Surface(mix(ink(0x3FC4FF), ink(0xC04CFF), smoothstep(-.9, .9, p.x)), .16, 0., 0.); }
#define REACH 1.25
