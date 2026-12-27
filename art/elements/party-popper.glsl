#define LOOK vec2(-14, 8)
void object(vec3 p) {
  vec3 q = p - vec3(-.3, -.36, 0);
  q.xy *= turn(-45.);
  float d = cone(q, .05, .4, .6, .04);
  float stripe = fract(q.y * 3.2 + q.x * .6);
  put(d, stripe < .42 ? 2 : 1);
  put(length(vec2(length(q.xz) - .37, q.y - .58)) - .06, 3);
  put(slab(length(q.xz) - .34, q.y - .585, .03, .01), 7);
  put(box((p - vec3(.02, .66, .1)) * mat3(.8, .6, 0, -.6, .8, 0, 0, 0, 1), vec3(.1, .06, .03), .02), 4);
  put(box((p - vec3(.72, .18, .1)) * mat3(.6, -.8, 0, .8, .6, 0, 0, 0, 1), vec3(.1, .06, .03), .02), 5);
  put(ball(p - vec3(.42, .86, 0), .08), 3);
  put(ball(p - vec3(.84, .55, 0), .07), 6);
  put(ball(p - vec3(-.16, .4, .1), .06), 5);
  put(ball(p - vec3(.6, -.12, .1), .065), 4);
  put(pillow(star(p.xy - vec2(.5, .5), 5., .17, .085, .035), p.z - .1, .08, .1), 3);
  put(rod(p, vec3(.2, .15, .05), vec3(.3, .34, .08), .03), 6);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0x7A5CFF);
  if (id == 2) return gloss(0xFFFFFF);
  if (id == 3) return gloss(0xFFC93D);
  if (id == 4) return gloss(0xFF4F86);
  if (id == 5) return gloss(0x35C6F5);
  if (id == 6) return gloss(0x3DD98A);
  return satin(0x35217F);
}
