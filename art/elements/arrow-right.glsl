#define LOOK vec2(-20, 14)
void object(vec3 p) {
  float d = join(rect(p.xy - vec2(-.38, 0), vec2(.55, .24), .1), triangle(p.xy, vec2(.08, .52), vec2(.08, -.52), vec2(.8, 0), .12), .06);
  put(slab(d, p.z, .24, .1), 1);
}
Surface surface(int id, vec3 p) { return Surface(mix(ink(0x37D0FF), ink(0x2A63FF), smoothstep(-.9, .8, p.x)), .16, 0., 0.); }
