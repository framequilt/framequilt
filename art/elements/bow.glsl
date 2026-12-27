#define LOOK vec2(-16, 10)
void object(vec3 p) {
  vec3 q = mirrorX(p) - vec3(.56, .22, 0);
  q.xy *= turn(14.);
  float w = mix(.1, .3, smoothstep(-.5, .3, q.x));
  float loop_ = slab(abs(length(q.xy / vec2(1.25, .85)) - .34) - .045, q.z, w, .04) * .75;
  put(loop_, 1);
  vec3 t = mirrorX(p) - vec3(.34, -.42, -.02);
  t.xy *= turn(32.);
  put(slab(cut(rect(t.xy, vec2(.17, .46), .03), triangle(t.xy, vec2(-.13, -.52), vec2(.13, -.52), vec2(0, -.3), .0), .03), t.z + .06 * sin(t.y * 6.), .05, .03) * .85, 2);
  put(egg(p - vec3(0, .16, .04), vec3(.2, .22, .26)), 1);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFF7FAE, 0xF22D6B, p.y * 1.4);
  return gloss(0xE0245F);
}
