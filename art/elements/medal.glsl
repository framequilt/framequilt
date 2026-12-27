#define LOOK vec2(-20, 8)
void object(vec3 p) {
  vec3 q = mirrorX(p);
  put(slab(both(rect((q.xy - vec2(.3, .72)) * turn(-28.), vec2(.17, .55), .02), p.y - 1.02, .02), p.z + .04, .05, .03), q.x > 0. && abs(((q.xy - vec2(.3, .72)) * turn(-28.)).x) < .06 ? 3 : 2);
  vec3 c = p - vec3(0, -.28, .03);
  put(coin(c, .62, .13, .06), 1);
  put(length(vec2(length(c.xy) - .54, abs(c.z) - .13)) - .06, 1);
  put(pillow(star(c.xy, 5., .31, .16, .05), c.z - .15, .1, .16), 4);
}
Surface surface(int id, vec3 p) {
  if (id == 2) return blend(0x6E7BFF, 0x3B4DEB, p.y);
  if (id == 3) return gloss(0xFFFFFF);
  if (id == 4) return metal(0xFFE9A8);
  return metal(GOLD);
}
