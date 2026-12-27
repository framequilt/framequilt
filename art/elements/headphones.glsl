#define LOOK vec2(-28, 10)
void object(vec3 p) {
  vec2 b = p.xy - vec2(0, .02);
  b.y = max(b.y, 0.);
  put(slab(max(abs(length(b) - .78) - .06, -p.y - .4), p.z, .14, .05), 1);
  vec2 i = p.xy - vec2(0, .02);
  put(slab(max(abs(length(i) - .69) - .05, .35 - i.y), p.z, .12, .04), 3);
  vec3 q = mirrorX(p) - vec3(.7, -.42, 0);
  put(slab(length(q.yz / vec2(1.18, 1.)) - .32, q.x - .06, .13, .07) * .85, 2);
  put(slab(length(q.yz / vec2(1.18, 1.)) - .29, q.x + .13, .1, .08) * .85, 3);
  put(slab(length(q.yz) - .16, q.x - .2, .02, .015), 4);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0xDDE4FA);
  if (id == 2) return blend(0xFF7CA8, 0xF23D74, p.y);
  if (id == 3) return satin(0x343A6B);
  return metal(SILVER);
}
