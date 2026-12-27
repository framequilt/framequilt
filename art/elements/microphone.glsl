#define LOOK vec2(-20, 10)
void object(vec3 p) {
  p.xy *= turn(-32.);
  vec3 h = p - vec3(0, .55, 0);
  float r = length(h);
  // Rows of round holes, as many in a row as its length holds.
  float gap = .17, row = (floor(asin(clamp(h.y / r, -1., 1.)) / gap) + .5) * gap;
  float count = max(floor(2. * PI * cos(row) / gap), 1.), turnBy = 2. * PI / count;
  float along = (fract(atan(h.x, h.z) / turnBy + .5) - .5) * turnBy * cos(row);
  float hole = length(vec2(along, asin(clamp(h.y / r, -1., 1.)) - row)) * .4;
  put((r - .4 + .022 * smoothstep(.026, .014, hole)) * .7, hole < .021 ? 5 : 1);
  put(slab(length(h.xz) - .43, h.y, .055, .04), 2);
  put(cone(p - vec3(0, -.36, 0), .15, .27, .62, .05), 3);
  put(slab(length(p.xz) - .3, p.y - .2, .055, .04), 2);
  put(slab(rect(vec2(p.x, p.y + .14), vec2(.05, .11), .05), p.z - .235, .035, .02), 4);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return Surface(ink(0xD5DBEA), .34, .6, 0.);
  if (id == 2) return metal(GOLD);
  if (id == 3) return blend(0x8A6BFF, 0x4425C9, p.y);
  if (id == 5) return satin(0x59618C);
  return gloss(0xFFFFFF);
}
#define STEP .8
