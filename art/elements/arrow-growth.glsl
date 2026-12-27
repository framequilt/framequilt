#define LOOK vec2(-18, 12)
void object(vec3 p) {
  put(join(rod(p, vec3(-.9, -.55, 0), vec3(-.35, 0, 0), .15), join(rod(p, vec3(-.35, 0, 0), vec3(.05, -.3, 0), .15), rod(p, vec3(.05, -.3, 0), vec3(.62, .34, 0), .15), .04), .04), 1);
  put(slab(triangle(p.xy, vec2(.86, .7), vec2(.26, .62), vec2(.8, .06), .07), p.z, .16, .08), 1);
}
Surface surface(int id, vec3 p) { return Surface(mix(ink(0x16B9A0), ink(0x5BEF8E), smoothstep(-.8, .9, p.x)), .16, 0., 0.); }
