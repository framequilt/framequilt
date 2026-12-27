#define LOOK vec2(-26, 12)
void object(vec3 p) {
  vec3 q = p - vec3(0, -.24, 0);
  float w = mix(.68, .58, smoothstep(-.6, .6, q.y));
  put(box(q, vec3(w, .66, w * .48), .07) * .95, 1);
  vec2 h = p.xy - vec2(0, .38);
  h.y = h.y > 0. ? h.y : min(h.y + .22, 0.);
  put(length(vec2(length(h) - .3, abs(p.z) - .2)) - .045, 2);
  put(pillow(heart(p.xy - vec2(0, -.5), .42) - .03, p.z - .31, .07, .18), 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFF9468, 0xFA4F54, p.y);
  if (id == 2) return gloss(0x5A2A83);
  return gloss(0xFFFFFF);
}
