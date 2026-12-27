#define LOOK vec2(-24, 20)
void object(vec3 p) {
  put(box(p - vec3(0, -.1, 0), vec3(.36, .75, .36), .07), 1);
  put(box(p - vec3(-.7, -.35, 0), vec3(.35, .5, .36), .07), 2);
  put(box(p - vec3(.7, -.47, 0), vec3(.35, .38, .36), .07), 3);
  put(pillow(star(p.xy - vec2(0, .94), 5., .2, .1, .05), p.z, .1, .13), 4);
  put(slab(min(stroke(p.xy, vec2(.02, .38), vec2(.02, .06), .045), stroke(p.xy, vec2(.02, .38), vec2(-.07, .31), .045)), p.z - .36, .035, .02), 5);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0x8F84FF, 0x5546E8, p.y);
  if (id == 2) return blend(0x6FD6FF, 0x2F8DFF, p.y);
  if (id == 3) return blend(0xFF9DC6, 0xF9568F, p.y + .3);
  if (id == 4) return metal(GOLD);
  return gloss(0xFFFFFF);
}
