#define LOOK vec2(-18, 8)
void object(vec3 p) {
  vec3 c = p - vec3(0, -.14, 0);
  put(coin(c, .78, .2, .1), 1);
  put(coin(c - vec3(0, 0, .13), .62, .1, .02), 2);
  float a = atan(c.x, c.y);
  put(slab(max(abs(length(c.xy) - .47) - .07, -a), c.z - .23, .02, .01), 3);
  put(slab(stroke(c.xy, vec2(0), vec2(0, .44), .04), c.z - .26, .025, .015), 4);
  put(coin(c - vec3(0, 0, .27), .09, .035, .02), 4);
  put(rod(p, vec3(0, .6, 0), vec3(0, .78, 0), .09), 5);
  put(drum(p - vec3(0, .88, 0), .19, .09, .04), 1);
  vec3 k = p - vec3(.6, .5, 0);
  k.xy *= turn(-45.);
  put(drum(k, .1, .13, .04), 5);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFF8A5E, 0xF5414E, p.y);
  if (id == 2) return gloss(0xFFFFFF);
  if (id == 3) return gloss(0xFFC23D);
  if (id == 4) return gloss(0x2A2F63);
  return metal(SILVER);
}
