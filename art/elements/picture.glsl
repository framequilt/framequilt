#define LOOK vec2(-22, 10)
void object(vec3 p) {
  put(slab(rect(p.xy, vec2(.94, .76), .18), p.z, .12, .08), 1);
  put(slab(rect(p.xy, vec2(.79, .61), .09), p.z - .11, .025, .015), 2);
  float inside_ = rect(p.xy, vec2(.77, .59), .08);
  float hills = min(triangle(p.xy, vec2(-.95, -.8), vec2(.35, -.8), vec2(-.28, .1), .06), triangle(p.xy, vec2(-.05, -.8), vec2(1.1, -.8), vec2(.42, -.14), .06));
  put(slab(both(hills, inside_, .01), p.z - .14, .045, .03), triangle(p.xy, vec2(-.05, -.8), vec2(1.1, -.8), vec2(.42, -.14), .06) < .0 ? 4 : 3);
  put(egg(p - vec3(.36, .27, .14), vec3(.15, .15, .07)), 5);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0xE2E8FB);
  if (id == 2) return blend(0x58B8FF, 0xBCE9FF, p.y * 1.4);
  if (id == 3) return gloss(0x22B986);
  if (id == 4) return gloss(0x5CDD9B);
  return gloss(0xFFC93D);
}
