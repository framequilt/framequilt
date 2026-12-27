#define LOOK vec2(-20, 8)
void object(vec3 p) {
  float d = join(rect(p.xy - vec2(0, .12), vec2(.95, .68), .42), triangle(p.xy, vec2(-.6, -.4), vec2(-.1, -.45), vec2(-.62, -.88), .06), .12);
  put(slab(d, p.z, .3, .22), 1);
  vec3 q = p; q.x -= .4 * clamp(round(q.x / .4), -1., 1.);
  put(egg(q - vec3(0, .12, .3), vec3(.13, .13, .08)), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x4CC9FF, 0x2B6BFF, p.y);
  return gloss(0xFFFFFF);
}
