#define LOOK vec2(-20, 8)
void object(vec3 p) {
  float palm = box(p - vec3(.08, -.3, 0), vec3(.4, .36, .22), .19);
  float finger = rod(p, vec3(-.18, -.2, .03), vec3(-.18, .74, .03), .15);
  float thumb = join(rod(p, vec3(-.2, -.45, .1), vec3(-.52, -.2, .12), .135), rod(p, vec3(-.52, -.2, .12), vec3(-.56, -.04, .12), .125), .06);
  float d = join(join(palm, finger, .1), thumb, .1);
  for (int i = 0; i < 3; i++) {
    float x = .1 + float(i) * .19;
    d = join(d, rod(p, vec3(x, -.28, .12), vec3(x, .1 - .055 * float(i), .1), .108), .035);
  }
  put(d, 1);
  put(box(p - vec3(.08, -.78, 0), vec3(.42, .17, .28), .08), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFFD98A, 0xFFB552, p.y);
  if (id == 2) return gloss(0x23B7A8);
  return gloss(0xFFFFFF);
}
