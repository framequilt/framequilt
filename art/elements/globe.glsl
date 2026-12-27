#define LOOK vec2(-20, 12)
float blobs(vec3 p) {
  float d = ball(p - vec3(-.3, .42, .5), .3);
  d = join(d, ball(p - vec3(-.08, .22, .62), .22), .12);
  d = join(d, ball(p - vec3(.06, -.28, .62), .22), .1);
  d = join(d, ball(p - vec3(.1, -.48, .5), .16), .1);
  d = min(d, join(ball(p - vec3(.62, .28, .22), .28), ball(p - vec3(.6, .02, .32), .17), .1));
  d = min(d, ball(p - vec3(-.62, -.24, .26), .19));
  return d;
}
void object(vec3 p) {
  vec3 c = p - vec3(0, .16, 0);
  put(ball(c, .68), 1);
  put(both(ball(c, .715), blobs(c), .04), 2);
  vec3 q = c;
  q.xy *= turn(-22.);
  put(slab(max(abs(length(q.xy) - .84) - .04, -q.x - .1), q.z, .05, .03), 3);
  put(rod(q, vec3(0, .68, 0), vec3(0, .88, 0), .045), 3);
  put(rod(q, vec3(0, -.68, 0), vec3(0, -.88, 0), .045), 3);
  put(rod(p, vec3(-.12, -.72, 0), vec3(0, -.9, 0), .06), 3);
  put(drum(p - vec3(0, -.93, 0), .4, .06, .04), 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x58C4FF, 0x1F6BF2, p.y);
  if (id == 2) return blend(0x7CE88A, 0x22B573, p.y);
  return metal(GOLD);
}
