#define LOOK vec2(-18, 12)
void object(vec3 p) {
  put(drum(vec3(p.x, abs(p.y) - .84, p.z), .62, .1, .05), 1);
  float r = length(p.xz), y = abs(p.y);
  float w = .06 + .4 * smoothstep(.0, .5, y);
  float hull = (r - w - .03) * .75;
  float sand = max(hull + .02, p.y > 0. ? p.y - .4 : p.y + .3 + r * .5);
  put(max(sand, y - .74), 2);
  if (!behindGlass) put(max(hull - .05, y - .76), 4);
  vec2 q = petals(p.xz, 3.);
  put(length(max(abs(vec2(length(q - vec2(0, .52)), 0.)), 0.)) - .05 + max(y - .8, 0.), 3);
  put(max(length(vec2(r - .1, y)) - .035, y - .1), 1);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x7F6BFF, 0x4A2FE0, p.y);
  if (id == 4) return glass(0xCFE8FF);
  if (id == 2) return Surface(ink(0xFFC04A), .3, 0., .05);
  return metal(GOLD);
}
#define STEP .7
#define PASSES 8192
