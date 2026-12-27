#define LOOK vec2(-18, 18)
void object(vec3 p) {
  vec3 q = mirrorX(p);
  float d = slab(rect(p.xy - vec2(0, .14), vec2(.72, .38), .32), p.z, .2, .16);
  d = join(d, taper(q, vec3(.62, .1, 0), vec3(.82, -.52, .06), .33, .2), .22);
  put(d, 1);
  vec2 c = p.xy - vec2(-.48, .2);
  put(slab(min(rect(c, vec2(.2, .07), .03), rect(c, vec2(.07, .2), .03)), p.z - .26, .06, .035), 2);
  vec3 b = p - vec3(.46, .2, .275);
  put(coin(b - vec3(0, .14, 0), .072, .05, .03), 3);
  put(coin(b + vec3(0, .14, 0), .072, .05, .03), 3);
  put(coin(b - vec3(.14, 0, .01), .072, .05, .03), 3);
  put(coin(b + vec3(.14, 0, 0), .072, .05, .03), 3);
  vec3 s = q - vec3(.2, -.12, .25);
  put(coin(s, .13, .05, .03), 2);
  put(egg(s - vec3(0, 0, .08), vec3(.1, .1, .05)), 7);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x8F7BFF, 0x4E36DD, p.y);
  if (id == 2) return gloss(0x262B55);
  if (id == 3) return gloss(0xFF8A4C);
  return satin(0x454C86);
}
