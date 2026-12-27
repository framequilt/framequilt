#define LOOK vec2(-20, 10)
void object(vec3 p) {
  put(slab(stroke(p.xy, vec2(-.52, -.72), vec2(.52, .72), .12), p.z, .16, .1), 1);
  put(ring(p - vec3(-.48, .46, 0), .24, .13), 2);
  put(ring(p - vec3(.48, -.46, 0), .24, .13), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0x3B2F9E);
  return blend(0xFF8FB8, 0xFF3F78, p.y);
}
