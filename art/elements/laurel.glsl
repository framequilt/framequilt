#define LOOK vec2(-12, 6)
void object(vec3 p) {
  vec3 q = mirrorX(p);
  put(slab(arc(vec2(q.x, -q.y) * turn(0.), .78, 142., .028), p.z, .03, .02), 1);
  float a = degrees(atan(q.x, -q.y));
  for (int i = 0; i < 7; i++) {
    float at = radians(24. + float(i) * 19.);
    vec2 c = vec2(sin(at), -cos(at)) * .78;
    vec2 along = vec2(cos(at), sin(at));
    for (int s = 0; s < 2; s++) {
      float side = s == 0 ? 1. : -1.;
      vec2 o = vec2(sin(at), -cos(at)) * side;
      vec2 dir = normalize(along + o * .75);
      vec2 l = q.xy - c - dir * .13;
      vec2 u = vec2(dot(l, vec2(dir.y, -dir.x)), dot(l, dir));
      float k = length(vec2(abs(u.x) + .075, u.y)) - .165;
      put(pillow(k, p.z - .02 * side, .05, .07), 1);
    }
  }
  put(pillow(star(p.xy - vec2(0, .02), 5., .42, .22, .08), p.z, .17, .25), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return metal(GOLD);
  return blend(0xFFD84A, 0xFF9A1C, p.y * 2.);
}
