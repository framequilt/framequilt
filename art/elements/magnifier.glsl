#define LOOK vec2(-20, 10)
void object(vec3 p) {
  vec3 c = p - vec3(-.22, .24, 0);
  put(ring(c, .6, .11), 1);
  if (!behindGlass) put(egg(c, vec3(.56, .56, .13)), 2);
  vec2 d = normalize(vec2(1, -1));
  put(rod(p, vec3(-.22 + .5, .24 - .5, 0), vec3(.42, -.4, 0), .09), 3);
  put(rod(p, vec3(.46, -.44, 0), vec3(.86, -.84, 0), .15), 4);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return metal(SILVER);
  if (id == 2) return glass(0xA8DCFF);
  if (id == 3) return metal(GOLD);
  return blend(0x7F6BFF, 0x4A2FE0, p.y + .6);
}
#define PASSES 8192
