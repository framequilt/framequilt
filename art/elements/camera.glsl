#define LOOK vec2(-24, 12)
void object(vec3 p) {
  put(box(p - vec3(0, -.06, 0), vec3(.96, .62, .3), .16), 1);
  put(box(p - vec3(-.02, .56, 0), vec3(.34, .16, .22), .08), 1);
  put(slab(rect(p.xy - vec2(0, -.12), vec2(.965, .3), .03), p.z, .305, .1), 2);
  put(drum(p - vec3(.64, .6, 0), .14, .07, .03), 3);
  vec3 c = p - vec3(0, -.1, .34);
  put(coin(c, .5, .16, .05), 4);
  put(coin(c - vec3(0, 0, .12), .4, .12, .03), 5);
  put(egg(c - vec3(0, 0, .2), vec3(.31, .31, .12)), 6);
  put(slab(rect(p.xy - vec2(-.7, .36), vec2(.13, .08), .03), p.z - .3, .03, .02), 7);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0xE2E8FB);
  if (id == 2) return blend(0x5A6BFF, 0x3B34D8, p.y * 2.);
  if (id == 3) return gloss(0xFF4C6A);
  if (id == 4) return metal(SILVER);
  if (id == 5) return gloss(0x20244A);
  if (id == 6) return Surface(mix(ink(0x1B2C8F), ink(0x49C2FF), smoothstep(-.4, .3, p.y)), .05, 0., .05);
  return gloss(0xFFE27A);
}
