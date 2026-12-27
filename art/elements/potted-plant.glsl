#define LOOK vec2(-16, 12)
void blade(vec3 p, vec3 foot, float lean, float yaw, float len, int id) {
  vec3 q = p - foot;
  q.xz *= turn(yaw);
  q.xy *= turn(lean);
  q.z -= .25 * q.y * q.y;
  float d = length(vec2(abs(q.x) + len * .62, q.y - len)) - len * 1.18;
  put(pillow(d, q.z, .06, .16) * .75, id);
}
void object(vec3 p) {
  put(cone(p - vec3(0, -.6, 0), .34, .5, .32, .05), 1);
  put(drum(p - vec3(0, -.26, 0), .56, .1, .05), 1);
  put(drum(p - vec3(0, -.17, 0), .47, .03, .02), 4);
  blade(p, vec3(0, -.2, 0), 0., 0., .56, 2);
  blade(p, vec3(-.1, -.2, .06), 36., -20., .47, 3);
  blade(p, vec3(.1, -.2, .06), -36., 20., .47, 3);
  blade(p, vec3(-.14, -.2, .14), 66., -10., .34, 2);
  blade(p, vec3(.14, -.2, .14), -66., 10., .34, 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFFA176, 0xF26A45, p.y + .5);
  if (id == 2) return blend(0x5FE08A, 0x149E63, p.y);
  if (id == 3) return blend(0x38C97C, 0x0E8757, p.y);
  return satin(0x6B4636);
}
