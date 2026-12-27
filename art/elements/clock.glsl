#define LOOK vec2(-22, 8)
void object(vec3 p) {
  put(coin(p, .9, .18, .08), 1);
  put(coin(p - vec3(0, 0, .1), .74, .1, .02), 2);
  put(length(vec2(length(p.xy) - .81, p.z - .16)) - .09, 1);
  vec2 q = petals(p.xy, 12.);
  float n = mod(round(atan(p.x, p.y) * 6. / PI), 3.);
  put(slab(stroke(q, vec2(0, n == 0. ? .53 : .58), vec2(0, .62), .026), p.z - .2, .02, .01), 3);
  put(slab(stroke(p.xy, vec2(0), vec2(-.27, .2), .05), p.z - .235, .025, .015), 3);
  put(slab(stroke(p.xy, vec2(0), vec2(.22, .42), .038), p.z - .27, .025, .015), 4);
  put(coin(p - vec3(0, 0, .28), .085, .04, .02), 4);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x6C8BFF, 0x3A3FE0, p.y);
  if (id == 2) return gloss(0xFFFFFF);
  if (id == 3) return gloss(0x2A2F63);
  return gloss(0xFF4C6A);
}
