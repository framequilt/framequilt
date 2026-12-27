#define LOOK vec2(-28, 18)
void object(vec3 p) {
  put(box(p - vec3(0, -.42, 0), vec3(.68, .5, .68), .08), 1);
  put(box(p - vec3(0, .14, 0), vec3(.76, .15, .76), .07), 2);
  put(box(p - vec3(0, -.3, 0), vec3(.15, .635, .775), .03), 9);
  put(box(p - vec3(0, -.3, 0), vec3(.775, .635, .15), .03), 9);
  vec3 q = mirrorX(p) - vec3(.33, .53, 0);
  q.xy *= turn(28.);
  put(length(vec2(length(q.xy / vec2(1.25, .8)) - .25, q.z * .5)) * .75 - .075, 3);
  put(egg(p - vec3(0, .42, 0), vec3(.15, .14, .17)), 3);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x8D7CFF, 0x5440E6, p.y);
  if (id == 2) return gloss(0x8676FF);
  return gloss(0xFFC53D);
}
