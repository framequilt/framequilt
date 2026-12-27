#define LOOK vec2(-18, 14)
void object(vec3 p) {
  float r = length(p.xz);
  float bowl = both(egg(p - vec3(0, .55, 0), vec3(.62, .82, .62)), p.y - .72, .05);
  bowl = cut(bowl, egg(p - vec3(0, .62, 0), vec3(.53, .74, .53)), .04);
  put(bowl, 1);
  put(length(vec2(r - .59, p.y - .72)) - .065, 1);
  vec3 q = mirrorX(p) - vec3(.62, .36, 0);
  put(ring(vec3(q.xy * turn(-12.), q.z), .25, .065), 1);
  put(join(drum(p - vec3(0, -.42, 0), .085, .3, .04), egg(p - vec3(0, -.36, 0), vec3(.15, .085, .15)), .1), 1);
  put(join(drum(p - vec3(0, -.68, 0), .26, .05, .04), drum(p - vec3(0, -.55, 0), .1, .1, .04), .2), 1);
  put(box(p - vec3(0, -.88, 0), vec3(.4, .17, .4), .06), 2);
  put(slab(rect(p.xy - vec2(0, -.88), vec2(.2, .07), .02), p.z - .4, .02, .01), 1);
  put(slab(star(p.xy - vec2(0, .34), 5., .16, .085, .03), p.z - .575, .05, .02), 3);
}
Surface surface(int id, vec3 p) {
  if (id == 2) return gloss(0x4A3AA8);
  if (id == 3) return gloss(0xFFF1C2);
  return metal(GOLD);
}
