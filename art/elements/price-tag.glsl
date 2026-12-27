#define LOOK vec2(-22, 10)
void object(vec3 p) {
  p.xy *= turn(-38.);
  float d = both(rect(p.xy - vec2(-.02, 0), vec2(.8, .46), .1), (p.x + abs(p.y)) * .7071 - .64, .12);
  float hole = length(p.xy - vec2(.5, 0)) - .1;
  put(slab(cut(d, hole, .02), p.z, .1, .06), 1);
  put(ring(p - vec3(.5, 0, .08), .13, .035), 2);
  vec2 q = p.xy - vec2(-.24, 0);
  put(slab(min(stroke(q, vec2(-.13, -.22), vec2(.13, .22), .042), min(abs(length(q - vec2(-.17, .14)) - .075) - .035, abs(length(q - vec2(.17, -.14)) - .075) - .035)), p.z - .1, .03, .02), 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x46E3A8, 0x079E86, p.y);
  if (id == 2) return metal(GOLD);
  return gloss(0xFFFFFF);
}
