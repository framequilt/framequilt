#define LOOK vec2(-14, 8)
void strip(vec3 p, vec2 at, float a, float twist, int id) {
  vec3 q = p - vec3(at, sin(a) * .2);
  q.xy *= turn(a * 57.);
  q.xz *= turn(twist);
  put(box(q, vec3(.17, .1, .03), .025), id);
}
void curl(vec3 p, vec2 at, float a, int id) {
  vec3 q = p - vec3(at, .05);
  q.xy *= turn(a);
  float x = clamp(q.x, -.36, .36);
  put((length(vec2(length(vec2(q.x - x, q.y - .1 * sin(x * 14.))), q.z)) - .05) * .55, id);
}
void object(vec3 p) {
  strip(p, vec2(-.62, .62), .6, 40., 1);
  strip(p, vec2(.1, .78), 2.3, 30., 2);
  strip(p, vec2(.74, .28), 1.1, -40., 3);
  strip(p, vec2(-.78, -.18), 1.9, 35., 4);
  strip(p, vec2(.02, .14), .3, -35., 5);
  strip(p, vec2(.5, -.66), 2.7, 35., 1);
  strip(p, vec2(-.36, -.72), .9, -30., 3);
  curl(p, vec2(.58, .74), -35., 4);
  curl(p, vec2(-.4, .2), 60., 2);
  curl(p, vec2(.46, -.2), 20., 5);
  curl(p, vec2(-.02, -.5), -50., 1);
  put(ball(p - vec3(-.22, .56, 0), .085), 3);
  put(ball(p - vec3(-.76, .2, .1), .07), 5);
  put(ball(p - vec3(.88, -.42, 0), .085), 2);
  put(ball(p - vec3(-.74, -.62, 0), .075), 4);
  put(ball(p - vec3(.26, .42, .1), .065), 1);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return gloss(0xFF4F86);
  if (id == 2) return gloss(0xFFC53D);
  if (id == 3) return gloss(0x35C0FF);
  if (id == 4) return gloss(0x8267FF);
  return gloss(0x36D68C);
}
