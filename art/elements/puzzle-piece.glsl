#define LOOK vec2(-22, 14)
void object(vec3 p) {
  vec2 q = p.xy + vec2(.14, .14);
  float d = rect(q, vec2(.62), .08);
  d = join(d, length(q - vec2(0, .8)) - .22, .1);
  d = join(d, length(q - vec2(.8, 0)) - .22, .1);
  d = cut(d, length(q - vec2(-.5, 0)) - .22, .06);
  d = cut(d, length(q - vec2(0, -.5)) - .22, .06);
  put(slab(d, p.z, .2, .09), 1);
}
Surface surface(int id, vec3 p) { return blend(0x5EE6A0, 0x10A77B, p.y); }
