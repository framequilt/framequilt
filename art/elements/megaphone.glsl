#define LOOK vec2(-30, 8)
void object(vec3 p) {
  p.xy *= turn(-16.);
  vec3 q = vec3(p.y, -p.x, p.z);
  float r = length(p.yz);
  float t = clamp((p.x + .35) / 1.1, 0., 1.), w = mix(.22, .68, t * t * .6 + t * .4);
  float horn = both(abs(r - w + .05) - .05, abs(p.x - .2) - .56, .04) * .75;
  put(horn, 1);
  put(length(vec2(r - .64, p.x - .76)) - .075, 2);
  put(slab(r - .27, p.x + .55, .24, .1), 2);
  put(rod(p, vec3(-.45, -.2, 0), vec3(-.32, -.78, 0), .12), 3);
  put(egg(p - vec3(.45, 0, 0), vec3(.24, .24, .24)), 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xF2F5FF, 0xCBD6FA, p.y);
  if (id == 2) return blend(0xFF8A6B, 0xFF4757, p.y);
  return gloss(0x3B3C8F);
}
#define STEP .7
