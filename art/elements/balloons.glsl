#define LOOK vec2(-14, 4)
void bubble(vec3 p, vec3 c, float s, int id) {
  vec3 q = (p - c) / s;
  float d = egg(q - vec3(0, max(-q.y, 0.) * -.12, 0), vec3(.42, .52, .42));
  put(join(d, cone(q - vec3(0, -.55, 0), .09, .01, .05, .008), .06) * s * .9, id);
  vec3 k = c - vec3(0, .58 * s, 0);
  put(rod(p, k, vec3(0, -1.15, 0), .014), 4);
}
void object(vec3 p) {
  bubble(p, vec3(-.5, .3, 0), .95, 1);
  bubble(p, vec3(.48, .26, -.1), .95, 2);
  bubble(p, vec3(.02, .62, .3), 1., 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0x4DB8FF);
  if (id == 2) return gloss(0xFFC83D);
  if (id == 3) return gloss(0xFF4F86);
  return satin(0xB9BED6);
}
