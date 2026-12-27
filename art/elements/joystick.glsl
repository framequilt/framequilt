#define LOOK vec2(-26, 20)
void object(vec3 p) {
  put(box(p - vec3(0, -.62, 0), vec3(.76, .26, .62), .13), 1);
  put(drum(p - vec3(-.18, -.34, 0), .32, .06, .03), 3);
  put(rod(p, vec3(-.18, -.34, 0), vec3(-.02, .36, 0), .085), 4);
  put(ball(p - vec3(.02, .58, 0), .33), 2);
  put(drum(p - vec3(.46, -.34, .22), .13, .07, .035), 5);
  put(drum(p - vec3(.46, -.34, -.2), .13, .07, .035), 6);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x5F6BFF, 0x3528C4, p.y + .5);
  if (id == 2) return gloss(0xF8324F);
  if (id == 3) return gloss(0x23284F);
  if (id == 4) return metal(SILVER);
  if (id == 5) return gloss(0xFFC93D);
  return gloss(0x45DB95);
}
