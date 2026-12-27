#define LOOK vec2(-10, 8)
void object(vec3 p) {
  p.xy *= turn(-42.);
  put(rod(p, vec3(0, -.52, 0), vec3(0, .52, 0), .42), p.y > 0. ? 1 : 2);
  put(length(vec2(length(p.xz) - .42, p.y)) - .012, 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0x35CDB8);
  if (id == 2) return gloss(0xE6ECFC);
  return gloss(0x1B9C90);
}
