#define LOOK vec2(-26, 16)
void object(vec3 p) {
  p.xy *= turn(8.);
  put(slab(rect(p.xy, vec2(.98, .62), .12), p.z, .055, .035), 1);
  put(slab(rect(p.xy - vec2(-.6, .12), vec2(.17, .13), .04), p.z - .055, .022, .015), 2);
  put(slab(min(stroke(p.xy, vec2(-.74, -.18), vec2(.0, -.18), .035), stroke(p.xy, vec2(-.74, -.38), vec2(-.36, -.38), .035)), p.z - .055, .02, .015), 3);
  put(slab(rect(p.xy - vec2(.62, -.34), vec2(.2, .1), .1), p.z - .055, .02, .015), 4);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return Surface(mix(ink(0x3B7BFF), ink(0xA94BFF), smoothstep(-.9, .9, p.x + p.y * .6)), .16, 0., 0.);
  if (id == 2) return metal(GOLD);
  if (id == 3) return gloss(0xFFFFFF);
  return gloss(0x63E6FF);
}
