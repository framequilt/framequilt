#define LOOK vec2(-14, 18)
// A facet that swells a little, so it catches a highlight instead of one flat tone; `n` faces out, `h` is its distance from the middle.
float facet(vec3 p, vec3 n, float h) { return length(p + n * (7. - h)) - 7.; }
void object(vec3 p) {
  vec2 q = petals(p.xz, 8.);
  vec3 f = vec3(q.x, p.y, q.y);
  float d = both(facet(f, normalize(vec3(0, -.95, 1)), .52), facet(f, normalize(vec3(0, 1.1, 1)), .74), .09);
  put(both(d, facet(p, vec3(0, 1, 0), .42), .09) - .05, 1);
}
Surface surface(int id, vec3 p) { return Surface(mix(ink(0x2136E0), ink(0x1C98F5), smoothstep(-.9, .4, p.y)), .16, 0., .02); }
#define STEP .8
