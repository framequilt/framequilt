#define LOOK vec2(-18, 10)
void object(vec3 p) {
  put(ball(p, .56), 1);
  vec2 q = petals(p.xy, 10.);
  put(taper(vec3(q, p.z), vec3(0, .73, 0), vec3(0, .93, 0), .095, .06), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return Surface(mix(ink(0xFF9F1F), ink(0xFFE24D), smoothstep(-.6, .5, p.y)), .16, 0., .06);
  return gloss(0xFFA51F);
}
