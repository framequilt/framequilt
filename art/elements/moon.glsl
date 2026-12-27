#define LOOK vec2(-18, 8)
void object(vec3 p) {
  float c = cut(ball(p, .88), disc(p.xy - vec2(.46, .3), .72), .12);
  c = cut(c, ball(p - vec3(-.52, .3, .74), .13), .05);
  c = cut(c, ball(p - vec3(-.62, -.22, .7), .17), .05);
  c = cut(c, ball(p - vec3(-.12, -.66, .62), .12), .05);
  put(c, 1);
  put(pillow(star(p.xy - vec2(.52, .42), 5., .24, .12, .05), p.z - .1, .11, .15), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFFF0B8, 0xFFC766, p.y);
  return gloss(0xA98BFF);
}
