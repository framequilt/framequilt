#define LOOK vec2(-18, 8)
void object(vec3 p) {
  float d = ball(p - vec3(0, -.32, 0), .6);
  for (int i = 1; i <= 18; i++) {
    float t = float(i) / 18.;
    d = join(d, ball(p - vec3(0, -.32 + t * 1.27, 0), .6 * pow(1. - t, 1.05) + .02), .01 + .11 * (1. - t));
  }
  put(d, 1);
}
Surface surface(int id, vec3 p) { return Surface(mix(ink(0x1F6BFF), ink(0x7FE3FF), smoothstep(-.9, .8, p.y)), .08, 0., .05); }
