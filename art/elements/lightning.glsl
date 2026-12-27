#define LOOK vec2(-24, 8)
void object(vec3 p) {
  float d = min(triangle(p.xy, vec2(.22, .95), vec2(-.58, -.08), vec2(.3, -.02), .07), triangle(p.xy, vec2(-.22, -.95), vec2(.58, .16), vec2(-.3, .1), .07));
  d = join(d, rect(p.xy - vec2(0, .04), vec2(.42, .12), .1), .02);
  put(slab(d, p.z, .24, .1), 1);
}
Surface surface(int id, vec3 p) { return blend(0xFFE04A, 0xFF9010, p.y); }
