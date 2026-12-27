#define LOOK vec2(-16, 16)
void object(vec3 p) {
  float a = atan(p.x, p.z);
  float cup = cone(p - vec3(0, -.58, 0), .46 + .018 * cos(a * 18.), .64 + .024 * cos(a * 18.), .36, .05);
  put(cup * .8, 1);
  put(length(vec2(length(p.xz) - .42, p.y + .12)) - .25, 2);
  put(length(vec2(length(p.xz) - .26, p.y - .2)) - .21, 2);
  put(join(egg(p - vec3(0, .2, 0), vec3(.36, .4, .36)), egg(p - vec3(0, .52, 0), vec3(.2, .22, .2)), .1), 2);
  put(ball(p - vec3(0, .82, 0), .17), 3);
  for (int i = 0; i < 9; i++) {
    float t = float(i) * 2.4, h = -.02 + .035 * float(i % 5);
    vec3 c = vec3(sin(t) * .56, h, cos(t) * .56);
    put(rod(p, c, c + vec3(cos(t * 3.) * .08, .05, -sin(t) * .05), .032), 4 + i % 3);
  }
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0x55C8FF);
  if (id == 2) return blend(0xFFC1DC, 0xFF8DBB, p.y * 1.5);
  if (id == 3) return gloss(0xF2283F);
  if (id == 4) return gloss(0xFFFFFF);
  if (id == 5) return gloss(0xFFC93D);
  return gloss(0x7C63FF);
}
