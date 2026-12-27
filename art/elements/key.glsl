#define LOOK vec2(-20, 10)
void object(vec3 p) {
  p.xy *= turn(-42.);
  vec2 b = p.xy - vec2(-.62, 0);
  float d = cut(length(b) - .4, length(b) - .18, .02);
  put(slab(d, p.z, .12, .08), 1);
  put(rod(p, vec3(-.25, 0, 0), vec3(1.0, 0, 0), .1), 1);
  put(slab(min(rect(p.xy - vec2(.9, -.2), vec2(.09, .19), .04), rect(p.xy - vec2(.62, -.16), vec2(.08, .15), .04)), p.z, .08, .035), 1);
  put(length(vec2(length(p.yz) - .1, p.x + .16)) - .05, 1);
}
Surface surface(int id, vec3 p) { return metal(GOLD); }
