#define LOOK vec2(-24, 12)
void object(vec3 p) {
  put(box(p - vec3(0, -.3, 0), vec3(.72, .6, .34), .2), 1);
  vec2 s = p.xy - vec2(0, .45);
  s.y = s.y > 0. ? s.y : min(s.y + .3, 0.);
  put(length(vec2(length(s) - .43, p.z)) - .115, 2);
  float hole = min(disc(p.xy - vec2(0, -.2), .13), stroke(p.xy, vec2(0, -.2), vec2(0, -.45), .065));
  put(slab(hole, p.z - .33, .035, .02), 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x7C8CFF, 0x4B3FE0, p.y);
  if (id == 2) return metal(SILVER);
  return gloss(0x20184F);
}
