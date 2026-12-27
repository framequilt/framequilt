#define LOOK vec2(-32, 10)
void object(vec3 p) {
  put(coin(p, .92, .14, .06), 1);
  put(length(vec2(length(p.xy) - .8, abs(p.z) - .14)) - .07, 1);
  put(pillow(star(p.xy, 5., .5, .26, .07), p.z - .13, .12, .24), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return metal(GOLD);
  return metal(0xFFE9A8);
}
