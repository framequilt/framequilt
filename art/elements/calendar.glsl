#define LOOK vec2(-22, 10)
void object(vec3 p) {
  put(slab(rect(p.xy - vec2(0, -.06), vec2(.84, .8), .16), p.z, .16, .08), 1);
  put(slab(both(rect(p.xy - vec2(0, -.06), vec2(.86, .82), .17), .4 - p.y, .02), p.z, .185, .08), 2);
  for (int i = 0; i < 2; i++) put(rod(p, vec3(i == 0 ? -.42 : .42, .62, .2), vec3(i == 0 ? -.42 : .42, .92, .2), .07), 3);
  vec2 q = p.xy - vec2(0, -.26);
  vec2 n = clamp(round(q / vec2(.36, .32)), vec2(-1.5, -1.), vec2(1.5, 1.));
  n.x = clamp(floor(q.x / .36) + .5, -1.5, 1.5);
  vec2 c = q - n * vec2(.36, .32);
  put(slab(rect(c, vec2(.115, .1), .035), p.z - .16, .035, .02), n.x == .5 && n.y == 0. ? 5 : 4);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0xFFFFFF);
  if (id == 2) return blend(0xFF6F6F, 0xF0344F, p.y);
  if (id == 3) return gloss(0x39407A);
  if (id == 4) return gloss(0xBCC8F2);
  return gloss(0xFF4C6A);
}
