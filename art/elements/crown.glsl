#define LOOK vec2(-16, 16)
void object(vec3 p) {
  float r = length(p.xz), a = atan(p.x, p.z);
  float w = abs(fract(a * 5. / (2. * PI) + .5) - .5) * 2.;
  float rise = mix(.62, -.02, pow(w, .85));
  float lean = .68 + .16 * p.y;
  put(both(abs(r - lean) - .055, max(p.y - rise, -p.y - .45), .06) * .6, 1);
  put(length(vec2(r - .62, p.y + .42)) - .11, 1);
  float n = round(a * 5. / (2. * PI)) * 2. * PI / 5.;
  vec3 tip = vec3(sin(n) * .79, .72, cos(n) * .79);
  put(ball(p - tip, .13), 2);
  float m = (floor(a * 5. / (2. * PI)) + .5) * 2. * PI / 5.;
  put(ball(p - vec3(sin(n) * .7, .02, cos(n) * .7), .1), 3);
  put(drum(p - vec3(0, -.2, 0), .6, .12, .05), 4);
}
Surface surface(int id, vec3 p) {
  if (id == 2) return gloss(0xFF4F7B);
  if (id == 3) return gloss(0x3F7BFF);
  if (id == 4) return satin(0x8E2BD9);
  return metal(GOLD);
}
#define STEP .7
