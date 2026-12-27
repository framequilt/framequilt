#define LOOK vec2(-16, 10)
void object(vec3 p) {
  vec2 q = p.xy - vec2(-.05, -.42);
  put(length(vec2(arc(q * turn(42.), .8, 48., 0.), p.z)) - .145, 1);
  put(slab(triangle(p.xy, vec2(-1.08, -.18), vec2(-.42, -.3), vec2(-.86, -.86), .08), p.z, .16, .09), 1);
}
Surface surface(int id, vec3 p) { return Surface(mix(ink(0xFF4F8B), ink(0xFFB03B), smoothstep(-.9, .7, p.x)), .16, 0., 0.); }
