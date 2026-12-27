#define LOOK vec2(-26, 14)
void object(vec3 p) {
  vec3 q = p - vec3(0, -.12, 0);
  put(box(q, vec3(.74, .74, .3), .15), 1);
  float x = clamp(floor(q.x / .3) + .5, -1.5, 1.5) * .3;
  put(slab(rect(q.xy - vec2(x, 0), vec2(.085, .6), .06), q.z - .3, .04, .03), 1);
  vec2 h = p.xy - vec2(0, .72);
  put(length(vec2(abs(rect(h, vec2(.27, .2), .08)), p.z)) - .045 + max(-h.y - .15, 0.), 2);
  vec3 w = vec3(abs(p.x) - .5, p.y + .92, abs(p.z) - .2);
  put(slab(length(w.yz) - .09, w.x, .06, .02), 3);
  put(slab(rect(p.xy - vec2(.34, -.42), vec2(.17, .11), .03) , p.z - .35, .03, .02), 4);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x44DCCB, 0x0C97A8, p.y);
  if (id == 2) return metal(SILVER);
  if (id == 3) return gloss(0x2A2F63);
  return gloss(0xFFC93D);
}
