#define LOOK vec2(-22, 12)
float chevron(vec2 p) { return stroke(vec2(p.x, abs(p.y)), vec2(.32, 0), vec2(-.2, .58), .17); }
void object(vec3 p) {
  put(slab(chevron(p.xy + vec2(.42, 0)), p.z, .18, .13), 1);
  put(slab(chevron(p.xy - vec2(.4, 0)), p.z, .18, .13), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xB9A8FF, 0x8B70FF, p.y);
  return blend(0x7F6BFF, 0x4A2FE0, p.y);
}
