#define LOOK vec2(-20, 10)
void object(vec3 p) {
  put(coin(p, .92, .2, .12), 1);
  float d = min(stroke(p.xy, vec2(-.4, -.02), vec2(-.1, -.33), .115), stroke(p.xy, vec2(-.1, -.33), vec2(.44, .32), .115));
  put(slab(d, p.z - .22, .11, .07), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x35DC86, 0x069A55, p.y);
  return gloss(0xFFFFFF);
}
