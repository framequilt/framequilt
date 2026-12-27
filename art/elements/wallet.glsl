#define LOOK vec2(-24, 14)
void object(vec3 p) {
  put(slab(rect(p.xy - vec2(.02, .3), vec2(.66, .44), .06), p.z + .02, .03, .02), 3);
  put(slab(rect(p.xy - vec2(-.06, .42), vec2(.66, .44), .06), p.z + .12, .03, .02), 4);
  put(box(p - vec3(0, -.1, 0), vec3(.92, .62, .26), .15), 1);
  put(box(p - vec3(.68, -.1, .08), vec3(.34, .19, .25), .12), 2);
  put(coin(p - vec3(.56, -.1, .33), .085, .04, .02), 5);
  vec2 s = abs(p.xy - vec2(0, -.1)) - vec2(.8, .5);
  put(slab(abs(rect(p.xy - vec2(0, -.1), vec2(.81, .51), .1)) - .012, p.z - .25, .018, .008), 6);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x9A6BFF, 0x5F35DB, p.y);
  if (id == 2) return gloss(0x4B24B8);
  if (id == 3) return gloss(0x4FDC9A);
  if (id == 4) return gloss(0xFFC64A);
  if (id == 5) return metal(GOLD);
  return satin(0xC9B2FF);
}
