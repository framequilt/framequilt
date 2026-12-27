#define LOOK vec2(-24, 46)
void object(vec3 p) {
  float x = abs(p.x);
  float lift = .16 * sqrt(x / .9 + .004) - .16 * x;
  float page = p.y - lift * 1.4;
  put(slab(rect(p.xz, vec2(1., .7), .08), page + .15, .045, .03) * .8, 1);
  // The two halves run into each other in a soft valley.
  put(box(vec3(p.x, page + .05 * exp(-x * x * 300.), p.z), vec3(.93, .11, .63), .03) * .7, 2);
  float n = clamp(round((p.z - .02) / .24), -1., 1.);
  put(slab(stroke(vec2(x - .47, p.z - n * .24), vec2(-.26, 0), vec2(n == 1. ? .06 : .24, 0), .032), page - .11, .012, .008) * .8, 3);
  // A ribbon that lies in the fold and hangs over the foot of the pages, with a pointed end.
  float end = .86 - abs(p.x - .1) * .8;
  float ribbon = max(abs(p.x - .1) - .055, max(p.z - end, -p.z - .63));
  float over = p.z > .6 ? page - .11 + (p.z - .6) * .75 : page - .11;
  put(slab(ribbon, over, .018, .01) * .6, 4);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0x4B46E8);
  if (id == 2) return gloss(0xFFFFFF);
  if (id == 3) return gloss(0xB4C1EE);
  return gloss(0xFF4C7A);
}
