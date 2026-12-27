#define LOOK vec2(-24, 12)
void object(vec3 p) {
  vec2 q = petals(p.xy, 8.);
  float d = join(disc(p.xy, .68), rect(q - vec2(0, .74), vec2(mix(.17, .11, smoothstep(.6, .95, q.y)), .2), .05), .06);
  d = cut(d, disc(p.xy, .3), .03);
  put(slab(d, p.z, .2, .09), 1);
  put(ring(p - vec3(0, 0, .19), .44, .05), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x9AA8D6, 0x5B679E, p.y);
  return gloss(0xDDE4FF);
}
