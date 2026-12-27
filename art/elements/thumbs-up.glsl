#define LOOK vec2(-24, 8)
void object(vec3 p) {
  p.xy *= turn(7.);
  float palm = box(p - vec3(.06, -.24, -.02), vec3(.4, .46, .24), .2);
  float wrist = rod(p, vec3(-.1, -.3, -.04), vec3(-.66, -.36, -.04), .27);
  float thumb = join(taper(p, vec3(-.1, .02, .02), vec3(.04, .5, .02), .24, .2), rod(p, vec3(.04, .5, .02), vec3(.0, .78, .02), .185), .1);
  float hand = join(join(palm, wrist, .16), thumb, .16);
  float fingers = 1e9;
  for (int i = 0; i < 4; i++) {
    float y = .1 - float(i) * .225, x = .5 - .035 * abs(float(i) - 1.);
    fingers = min(fingers, rod(p, vec3(.06, y, .2), vec3(x, y, .17), .118));
  }
  put(join(hand, fingers, .035), 1);
  // A plain round band about the wrist.
  vec3 w = p - vec3(-.56, -.35, -.04);
  put(length(vec2(length(w.yz) - .27, w.x)) - .085, 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFFD98A, 0xFFB552, p.y);
  return blend(0xFF7E9B, 0xF0436F, p.y + .4);
}
