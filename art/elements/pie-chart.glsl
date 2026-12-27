#define LOOK vec2(-22, 24)
void object(vec3 p) {
  float r = length(p.xy);
  vec2 out_ = vec2(.1, .1);
  vec2 q = p.xy;
  float wedge = max(-q.x, -q.y);
  put(slab(both(length(q) - .82, -max(-q.x, -q.y) + .02, .04), p.z, .2, .08), q.x < q.y * -.55 ? 1 : 2);
  vec2 s = p.xy - out_;
  put(slab(both(length(s) - .82, max(-s.x, -s.y), .04), p.z - .06, .26, .08), 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x7D8BFF, 0x4A46E8, p.y);
  if (id == 2) return gloss(0x45C9FF);
  return blend(0xFFB04A, 0xFF7A3D, p.y);
}
