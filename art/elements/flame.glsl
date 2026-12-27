#define LOOK vec2(-14, 6)
// Balls that shrink along a bent line, joined without steps: the nearest of a few, then a finer search around it.
float ballAt(vec3 p, vec3 a, vec3 b, vec3 c, float r, float t) { return ball(p - mix(mix(a, b, t), mix(b, c, t), t), r * pow(1. - t, .8) + .02); }
float tongue(vec3 p, vec3 a, vec3 b, vec3 c, float r) {
  float d = 1e9, at = 0.;
  for (int i = 0; i <= 10; i++) {
    float t = float(i) / 10., s = ballAt(p, a, b, c, r, t);
    if (s < d) { d = s; at = t; }
  }
  float low = max(at - .1, 0.), high = min(at + .1, 1.);
  for (int i = 0; i < 7; i++) {
    float left = mix(low, high, .38), right = mix(low, high, .62);
    if (ballAt(p, a, b, c, r, left) < ballAt(p, a, b, c, r, right)) high = right;
    else low = left;
  }
  return min(d, ballAt(p, a, b, c, r, (low + high) / 2.));
}
void object(vec3 p) {
  p.z *= 1.2;
  float d = tongue(p, vec3(0, -.42, 0), vec3(-.28, .25, 0), vec3(.16, 1.02, 0), .56);
  d = join(d, tongue(p, vec3(.3, -.4, 0), vec3(.72, -.1, 0), vec3(.56, .5, 0), .32), .08);
  d = join(d, tongue(p, vec3(-.28, -.42, 0), vec3(-.74, -.2, 0), vec3(-.6, .3, 0), .32), .08);
  put(d * .8, 1);
  put(tongue(p, vec3(.02, -.56, .42), vec3(-.16, -.2, .42), vec3(.08, .22, .36), .3) * .8, 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return Surface(mix(ink(0xFF9A24), ink(0xF22F2F), smoothstep(-.9, .5, p.y)), .16, 0., .06);
  return Surface(mix(ink(0xFFF3A6), ink(0xFFC22E), smoothstep(-.8, .15, p.y)), .16, 0., .12);
}
