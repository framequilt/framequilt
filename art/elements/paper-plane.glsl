#define LOOK vec2(-34, -24)
float sheet(vec3 p, vec3 a, vec3 b, vec3 c, float r) {
  vec3 ba = b - a, pa = p - a, cb = c - b, pb = p - b, ac = a - c, pc = p - c, n = cross(ba, ac);
  bool out3 = sign(dot(cross(ba, n), pa)) + sign(dot(cross(cb, n), pb)) + sign(dot(cross(ac, n), pc)) < 2.;
  vec3 x = ba * clamp(dot(ba, pa) / dot(ba, ba), 0., 1.) - pa, y = cb * clamp(dot(cb, pb) / dot(cb, cb), 0., 1.) - pb, z = ac * clamp(dot(ac, pc) / dot(ac, ac), 0., 1.) - pc;
  return sqrt(out3 ? min(min(dot(x, x), dot(y, y)), dot(z, z)) : dot(n, pa) * dot(n, pa) / dot(n, n)) - r;
}
void object(vec3 p) {
  vec3 nose = vec3(.95, .62, 0), tail = vec3(-.42, -.28, .0);
  put(sheet(p, nose, vec3(-.95, .3, .42), vec3(-.42, -.1, .02), .035), 1);
  put(sheet(p, nose, vec3(-.02, -.88, .42), vec3(-.12, -.32, .02), .035), 1);
  put(sheet(p, nose, vec3(-.42, -.1, .02), vec3(-.36, -.72, -.2), .035), 2);
  put(sheet(p, nose, vec3(-.12, -.32, .02), vec3(-.36, -.72, -.2), .035), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFFB28A, 0xFF5F6B, p.y);
  return gloss(0xD63A5E);
}
