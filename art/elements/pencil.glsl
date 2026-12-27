#define LOOK vec2(-20, 10)
void object(vec3 p) {
  p.xy *= turn(-45.);
  p.xz *= turn(18.);
  vec2 w = petals(p.xz, 6.);
  float r = w.y;
  float body = max(r - .2, abs(p.y - .12) - .62);
  float tip = max((r - (p.y + 1.) * .4) * .92, max(p.y + .5, -p.y - 1.));
  float round_ = max((length(p.xz) - (p.y + 1.02) * .42) * .92, max(p.y + .49, -p.y - .97));
  put(body - .015, 1);
  put(round_, p.y < -.82 ? 3 : 2);
  put(drum(p - vec3(0, .82, 0), .258, .11, .02), 4);
  put(drum(p - vec3(0, 1.0, 0), .235, .14, .08), 5);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0xFFBE2E);
  if (id == 2) return satin(0xFFE2BC);
  if (id == 3) return gloss(0x363A66);
  if (id == 4) return metal(SILVER);
  return satin(0xFF7FA6);
}
