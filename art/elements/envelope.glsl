#define LOOK vec2(-20, 10)
void object(vec3 p) {
  float body = slab(rect(p.xy, vec2(.98, .66), .14), p.z, .17, .09);
  put(body, 1);
  vec2 q = vec2(abs(p.x), p.y);
  float flap = triangle(p.xy, vec2(-.86, .56), vec2(.86, .56), vec2(0, -.12), .08);
  put(slab(flap, p.z - .15, .075, .05), 2);
  put(pillow(heart((p.xy - vec2(0, -.2)), .27) - .02, p.z - .22, .08, .12), 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xBFD6FF, 0x6F9DFF, p.y);
  if (id == 2) return blend(0xF2F7FF, 0xC9DCFF, p.y);
  return gloss(0xFF3F6E);
}
