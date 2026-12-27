#define LOOK vec2(-22, 10)
void object(vec3 p) {
  put(coin(p, .92, .2, .12), 1);
  put(length(vec2(length(p.xy) - .78, p.z - .18)) - .05, 3);
  put(slab(triangle(p.xy, vec2(-.2, .34), vec2(-.2, -.34), vec2(.36, 0), .09), p.z - .22, .12, .08), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x9C74FF, 0x4B2BE0, p.y);
  if (id == 2) return gloss(0xFFFFFF);
  return gloss(0xC3AEFF);
}
