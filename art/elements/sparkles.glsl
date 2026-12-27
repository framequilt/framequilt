#define LOOK vec2(-16, 8)
float spark(vec2 p, float s) { p = abs(p) / s; float d = 1.02 - length(p - 1.02); return (both(d, p.x + p.y - 1., .12) * .9 - .08) * s; }
void object(vec3 p) {
  put(pillow(spark(p.xy - vec2(-.2, -.12), .82), p.z, .24, .3), 1);
  put(pillow(spark(p.xy - vec2(.62, .6), .42), p.z, .13, .16), 2);
  put(pillow(spark(p.xy - vec2(.68, -.62), .3), p.z, .1, .12), 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFFDF5C, 0xFFA81F, p.y);
  if (id == 2) return gloss(0xFF8FC0);
  return gloss(0x74C7FF);
}
