#define LOOK vec2(-22, 8)
float crest(vec2 p) {
  p.x = abs(p.x);
  float d = both(length(p - vec2(-.62, .28)) - 1.34, rect(p - vec2(0, -.02), vec2(.74, .92), .1), .1);
  return d;
}
void object(vec3 p) {
  put(slab(crest(p.xy), p.z, .16, .1), 1);
  put(pillow(crest(p.xy) + .13, p.z - .1, .16, .4), 2);
  put(slab(min(stroke(p.xy, vec2(-.27, .06), vec2(-.07, -.16), .085), stroke(p.xy, vec2(-.07, -.16), vec2(.3, .3), .085)), p.z - .27, .06, .045), 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return metal(SILVER);
  if (id == 2) return blend(0x4FA8FF, 0x1F55E8, p.y);
  return gloss(0xFFFFFF);
}
