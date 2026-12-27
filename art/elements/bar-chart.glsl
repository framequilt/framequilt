#define LOOK vec2(-26, 16)
void object(vec3 p) {
  put(box(p - vec3(0, -.8, 0), vec3(.98, .08, .34), .05), 5);
  put(box(p - vec3(-.66, -.46, 0), vec3(.17, .3, .17), .06), 1);
  put(box(p - vec3(-.22, -.28, 0), vec3(.17, .48, .17), .06), 2);
  put(box(p - vec3(.22, -.08, 0), vec3(.17, .68, .17), .06), 3);
  put(box(p - vec3(.66, .14, 0), vec3(.17, .9, .17), .06), 4);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0x4CC9FF);
  if (id == 2) return gloss(0x6D7BFF);
  if (id == 3) return gloss(0xA25BFF);
  if (id == 4) return gloss(0xFF5C9A);
  return gloss(0xF1F3FF);
}
