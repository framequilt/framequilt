#define LOOK vec2(-18, 10)
void object(vec3 p) {
  float d = taper(p, vec3(0, .32, 0), vec3(0, -.92, 0), .6, .05);
  put(d, 1);
  put(coin(p - vec3(0, .32, .5), .26, .12, .08), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFF8068, 0xF02F4B, p.y);
  return gloss(0xFFFFFF);
}
