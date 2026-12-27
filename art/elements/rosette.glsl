#define LOOK vec2(-18, 8)
void object(vec3 p) {
  vec3 q = mirrorX(p);
  vec2 t = (q.xy - vec2(.22, -.68)) * turn(18.);
  put(slab(cut(rect(t, vec2(.2, .5), .02), triangle(t, vec2(-.16, -.56), vec2(.16, -.56), vec2(0, -.36), .0), .03), p.z + .08, .05, .03), 2);
  vec3 c = p - vec3(0, .25, 0);
  vec2 w = petals(c.xy, 14.);
  put(join(coin(c, .62, .12, .08), egg(vec3(w - vec2(0, .64), c.z), vec3(.15, .16, .12)), .06), 1);
  put(coin(c - vec3(0, 0, .1), .48, .1, .05), 3);
  put(pillow(star(c.xy, 5., .27, .14, .05), c.z - .2, .09, .14), 4);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFF7FB2, 0xF5317F, p.y);
  if (id == 2) return gloss(0xD81E68);
  if (id == 3) return gloss(0xFFF6FA);
  return metal(GOLD);
}
