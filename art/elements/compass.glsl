#define LOOK vec2(-22, 14)
void object(vec3 p) {
  put(coin(p, .9, .17, .07), 1);
  put(length(vec2(length(p.xy) - .8, p.z - .16)) - .09, 1);
  put(coin(p - vec3(0, 0, .1), .73, .1, .02), 2);
  vec2 t = petals(p.xy, 4.);
  put(slab(stroke(t, vec2(0, .56), vec2(0, .63), .03), p.z - .2, .02, .01), 5);
  vec2 n = p.xy * turn(-38.);
  float d = max(abs(n.x) * .97 + abs(n.y) * .26 - .135, 0.);
  put(slab(abs(n.x) * .96 + abs(n.y) * .29 - .145, p.z - .26 + abs(n.x) * .3, .045, .012), n.y > 0. ? 3 : 4);
  put(egg(p - vec3(0, 0, .31), vec3(.07, .07, .05)), 1);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return metal(GOLD);
  if (id == 2) return gloss(0xFFFFFF);
  if (id == 3) return gloss(0xF5384F);
  if (id == 4) return gloss(0x3F6BFF);
  return gloss(0x2A2F63);
}
