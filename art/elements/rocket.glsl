#define LOOK vec2(-16, 8)
void object(vec3 p) {
  p.xy *= turn(-38.);
  float r = length(p.xz), y = p.y;
  float w = .42 * sqrt(max(1. - pow(abs((y - .02) / 1.02), 2.2), 0.));
  float hull = both(egg(p - vec3(0, .02, 0), vec3(.42, 1.02, .42)), -y - .62, .04);
  put(hull, y > .52 ? 2 : 1);
  put(length(vec2(r - .375, y - .5)) - .035, 3);
  vec3 win = p - vec3(0, .16, .4);
  put(ring(win, .17, .05), 3);
  put(egg(win - vec3(0, 0, -.02), vec3(.16, .16, .07)), 4);
  put(cone(p - vec3(0, -.68, 0), .3, .24, .09, .03), 3);
  vec2 f = petals(p.xz, 3.);
  put(slab(triangle(vec2(f.y, y), vec2(.26, -.05), vec2(.26, -.55), vec2(.66, -.82), .05), f.x, .05, .035), 2);
  float t = clamp((-.76 - y) / .5, 0., 1.);
  put(egg(p - vec3(0, -.92, 0), vec3(.2, .34, .2)), 5);
  put(egg(p - vec3(0, -.86, 0), vec3(.215, .2, .215)), 6);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0xE4EAFB);
  if (id == 2) return blend(0xFF6B7F, 0xEB2A55, p.y);
  if (id == 3) return gloss(0x4A4FC4);
  if (id == 4) return Surface(ink(0x59CCFF), .06, 0., .05);
  if (id == 5) return Surface(ink(0xFF9A1F), .3, 0., .25);
  return Surface(ink(0xFFD94A), .3, 0., .25);
}
