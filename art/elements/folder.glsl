#define LOOK vec2(-24, 12)
void object(vec3 p) {
  float back = join(rect(p.xy - vec2(0, -.02), vec2(.95, .64), .12), rect(p.xy - vec2(-.52, .58), vec2(.42, .2), .12), .08);
  put(slab(back, p.z + .14, .07, .05), 1);
  put(slab(rect(p.xy - vec2(.04, .1), vec2(.8, .6), .06), p.z + .02, .03, .02), 3);
  vec3 f = p - vec3(0, -.68, .1);
  f.yz *= turn(9.);
  put(slab(rect(f.xy - vec2(0, .52), vec2(.97, .54), .13), f.z, .07, .05), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0x2F7DF0);
  if (id == 2) return blend(0x6CCBFF, 0x3A95FF, p.y);
  return gloss(0xFFFFFF);
}
