#define LOOK vec2(-18, 16)
void object(vec3 p) {
  vec2 q = petals(p.xy, 6.);
  vec3 c = vec3(q - vec2(0, .56), p.z - .1);
  c.yz *= turn(-14.);
  put(egg(c, vec3(.3, .4, .13)), 1);
  put(egg(p - vec3(0, 0, .2), vec3(.29, .29, .17)), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return Surface(mix(ink(0xFF5C9D), ink(0xFFB7D8), smoothstep(.25, .95, length(p.xy))), .16, 0., 0.);
  return gloss(0xFFC22E);
}
