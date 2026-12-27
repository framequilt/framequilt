#define LOOK vec2(-22, 10)
void object(vec3 p) {
  put(slab(rect(p.xy, vec2(.7, .92), .14), p.z, .09, .06), 1);
  put(slab(rect(p.xy - vec2(0, -.06), vec2(.57, .76), .06), p.z - .1, .025, .015), 2);
  put(slab(rect(p.xy - vec2(0, .86), vec2(.27, .12), .07), p.z - .08, .1, .06), 3);
  float n = clamp(round((p.y + .05) / .37), -1., 1.);
  vec2 q = p.xy - vec2(0, n * .37 - .05);
  put(slab(stroke(q, vec2(-.1, 0), vec2(n == -1. ? .22 : .38, 0), .045), p.z - .13, .02, .015), 4);
  put(slab(min(stroke(q, vec2(-.42, .0), vec2(-.35, -.07), .035), stroke(q, vec2(-.35, -.07), vec2(-.23, .09), .035)), p.z - .13, .03, .02), 5);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFFA45C, 0xF46B2E, p.y);
  if (id == 2) return gloss(0xFFFFFF);
  if (id == 3) return metal(SILVER);
  if (id == 4) return gloss(0xC3CDF0);
  return gloss(0x16BF77);
}
