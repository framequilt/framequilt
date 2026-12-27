#define LOOK vec2(-20, 10)
void object(vec3 p) {
  vec2 q = petals(p.xy, 6.);
  q.x = abs(q.x);
  float d = stroke(q, vec2(0), vec2(0, .86), .075);
  d = join(d, stroke(q, vec2(0, .5), vec2(.24, .72), .06), .03);
  d = join(d, stroke(q, vec2(0, .24), vec2(.17, .4), .055), .03);
  put(slab(d, p.z, .09, .055), 1);
}
Surface surface(int id, vec3 p) { return blend(0xB4EEFF, 0x4FA6FF, p.y); }
