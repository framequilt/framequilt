#define LOOK vec2(-16, 8)
void object(vec3 p) {
  float d = ball(p - vec3(-.05, .16, 0), .56);
  d = join(d, ball(p - vec3(-.6, -.14, .02), .38), .12);
  d = join(d, ball(p - vec3(.56, -.08, .02), .44), .12);
  d = join(d, ball(p - vec3(.2, -.22, .26), .34), .12);
  d = join(d, ball(p - vec3(-.24, -.24, .24), .32), .12);
  put(both(d, -p.y - .46, .12), 1);
}
Surface surface(int id, vec3 p) { return blend(0xF6FAFF, 0x8DB8FF, p.y * 1.3 + .1); }
