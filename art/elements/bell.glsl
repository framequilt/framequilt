#define LOOK vec2(-16, 6)
void object(vec3 p) {
  p.xy *= turn(-10.);
  float r = length(p.xz);
  float w = p.y > .1 ? .46 : .46 + .24 * pow(clamp((.1 - p.y) / .65, 0., 1.), 1.7);
  float d = p.y > .1 ? length(vec2(r, (p.y - .1) * .8)) - .46 : r - w;
  put(both(d * .8, -p.y - .52, .08), 1);
  put(length(vec2(max(r - .64, 0.), p.y + .52)) - .1, 1);
  put(ring(p - vec3(0, .74, 0), .11, .05), 1);
  put(ball(p - vec3(0, -.72, 0), .17), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFFDD55, 0xFF9F1A, p.y);
  return gloss(0xF0573A);
}
#define STEP .7
