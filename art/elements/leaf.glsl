#define LOOK vec2(-20, 10)
void object(vec3 p) {
  p.xy *= turn(-38.);
  vec2 q = p.xy - vec2(0, .12);
  float d = length(vec2(abs(q.x) + 1.02, q.y)) - 1.52;
  p.z -= .22 * q.x * q.x - .1 * q.y * q.y;
  float vein = min(abs(q.x), abs(mod(q.y - abs(q.x) * .75 + .11, .28) - .14) + max(abs(q.x) - .42, 0.));
  put((pillow(d, p.z, .13, .4) + .022 * smoothstep(.035, .0, vein)) * .8, 1);
  put(rod(p, vec3(0, -.9, .08), vec3(.03, -1.34, .1), .05), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x7BE87A, 0x12A562, p.y);
  return gloss(0x0F8F57);
}
