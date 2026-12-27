#define LOOK vec2(-16, 8)
void object(vec3 p) {
  float bulb = join(ball(p - vec3(0, .3, 0), .62), cone(p - vec3(0, -.32, 0), .27, .42, .2, .04), .3);
  put(bulb, 1);
  for (int i = 0; i < 3; i++) put(length(vec2(length(p.xz) - .23, p.y + .58 + float(i) * .12)) - .07, 2);
  put(drum(p - vec3(0, -.7, 0), .22, .2, .05), 2);
  put(egg(p - vec3(0, -.92, 0), vec3(.13, .1, .13)), 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return Surface(mix(ink(0xFFB01F), ink(0xFFE96B), smoothstep(-.4, .7, p.y)), .12, 0., .1);
  if (id == 2) return metal(SILVER);
  return gloss(0x39407A);
}
