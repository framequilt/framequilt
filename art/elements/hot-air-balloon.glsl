#define LOOK vec2(-14, 4)
void object(vec3 p) {
  vec3 q = p - vec3(0, .34, 0);
  float r = length(q.xz), a = atan(q.x, q.z);
  float bulge = .012 * abs(cos(a * 6.));
  float d = join(ball(q, .66), cone(q - vec3(0, -.62, 0), .2, .44, .24, .02), .2) - bulge;
  float n = mod(floor(a * 6. / PI + .5), 3.);
  put(d * .9, n == 0. ? 1 : n == 1. ? 2 : 3);
  put(length(vec2(r - .19, q.y + .87)) - .035, 5);
  vec3 b = p - vec3(0, -.92, 0);
  put(cone(b, .15, .18, .14, .04), 4);
  put(length(vec2(length(b.xz) - .17, b.y - .14)) - .035, 5);
  vec2 s = abs(p.xz) - mix(.11, .125, smoothstep(-.8, -.5, p.y));
  put(max(length(s) - .012, abs(p.y + .66) - .14), 5);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0xFF5A7E);
  if (id == 2) return gloss(0xFFFFFF);
  if (id == 3) return gloss(0x6F6BFF);
  if (id == 4) return satin(0xC98247);
  return gloss(0x7A4526);
}
