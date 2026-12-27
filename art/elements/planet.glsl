#define LOOK vec2(-10, 6)
void object(vec3 p) {
  p.xy *= turn(18.);
  put(ball(p, .66), 1);
  vec3 q = p;
  q.yz *= turn(22.);
  float r = length(q.xz);
  put(slab(abs(r - 1.) - .13, q.y, .03, .025), r > 1.02 ? 2 : 3);
}
Surface surface(int id, vec3 p) {
  p.xy *= turn(18.);
  if (id == 1) return gloss(mod(floor(p.y * 4.6 + .22 * sin(p.x * 4.)), 2.) == 0. ? 0xFF9A5C : 0xFF7550);
  if (id == 2) return gloss(0xB79BFF);
  return gloss(0x7B5CF5);
}
