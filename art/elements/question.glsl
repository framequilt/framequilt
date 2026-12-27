#define LOOK vec2(-20, 8)
void object(vec3 p) {
  vec2 q = p.xy - vec2(0, .42);
  float d = arc(q * turn(-45.), .38, 135., .16);
  d = join(d, stroke(p.xy, vec2(0, .04), vec2(0, -.3), .16), .06);
  put(slab(d, p.z, .22, .13), 1);
  put(egg(p - vec3(0, -.76, 0), vec3(.21, .21, .21)), 1);
}
Surface surface(int id, vec3 p) { return blend(0xA58BFF, 0x5B3FF0, p.y); }
