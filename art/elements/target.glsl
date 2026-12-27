#define LOOK vec2(-26, 10)
void object(vec3 p) {
  float r = length(p.xy);
  put(coin(p, .9, .13, .06), r > .68 ? 1 : r > .46 ? 2 : r > .23 ? 1 : 2);
  put(coin(p - vec3(0, 0, .04), .68, .13, .03), r > .46 ? 2 : r > .23 ? 1 : 2);
  put(coin(p - vec3(0, 0, .08), .46, .13, .03), r > .23 ? 1 : 2);
  put(coin(p - vec3(0, 0, .12), .23, .13, .03), 2);
  vec3 a = vec3(0, 0, .22), b = vec3(.86, .62, .62);
  vec3 u = normalize(b - a);
  put(taper(p, a, a + u * .2, .01, .05), 5);
  put(rod(p, a + u * .15, b, .035), 5);
  vec3 q = p - b + u * .1;
  float along = dot(q, u);
  vec3 side = normalize(cross(u, vec3(0, 1, 0))), up = cross(side, u);
  vec2 f = petals(vec2(dot(q, side), dot(q, up)), 4.);
  put(slab(rect(vec2(f.y - .09, along - .04 - f.y * .6), vec2(.1, .15), .03), f.x, .022, .015) * .8, 4);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0xF5384F);
  if (id == 2) return gloss(0xFFFFFF);
  if (id == 4) return gloss(0x3F6BFF);
  return gloss(0x2A2F63);
}
#define STEP .8
#define REACH 2.2
