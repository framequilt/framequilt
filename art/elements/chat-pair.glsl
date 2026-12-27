#define LOOK vec2(-18, 8)
void object(vec3 p) {
  vec3 a = p - vec3(-.28, .28, -.14);
  put(slab(join(rect(a.xy, vec2(.72, .5), .3), triangle(a.xy, vec2(-.5, -.3), vec2(-.15, -.42), vec2(-.55, -.74), .05), .1), a.z, .17, .12), 1);
  vec3 b = p - vec3(.36, -.28, .2);
  put(slab(join(rect(b.xy, vec2(.64, .44), .28), triangle(b.xy, vec2(.45, -.26), vec2(.12, -.36), vec2(.5, -.68), .05), .1), b.z, .17, .12), 2);
  put(slab(min(stroke(b.xy, vec2(-.32, .12), vec2(.32, .12), .055), stroke(b.xy, vec2(-.32, -.1), vec2(.1, -.1), .055)), b.z - .17, .035, .025), 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x9C8CFF, 0x5B45F0, p.y);
  if (id == 2) return gloss(0xFFFFFF);
  return gloss(0xFF6A9A);
}
