#define LOOK vec2(-20, 8)
void object(vec3 p) {
  vec3 a = p - vec3(-.46, -.62, 0), b = p - vec3(.52, -.44, 0);
  a.xy *= turn(18.); b.xy *= turn(18.);
  put(egg(a, vec3(.3, .22, .2)), 1);
  put(egg(b, vec3(.3, .22, .2)), 1);
  put(rod(p, vec3(-.24, -.55, 0), vec3(-.24, .6, 0), .075), 1);
  put(rod(p, vec3(.74, -.37, 0), vec3(.74, .78, 0), .075), 1);
  vec2 q = p.xy - vec2(.25, .6);
  q.y -= (q.x) * .184;
  put(slab(rect(q, vec2(.565, .16), .06), p.z, .1, .06) * .95, 1);
}
Surface surface(int id, vec3 p) { return blend(0x3EE0D0, 0x1779E8, p.y); }
