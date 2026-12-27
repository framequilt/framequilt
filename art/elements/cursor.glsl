#define LOOK vec2(-20, 10)
void object(vec3 p) {
  float d = triangle(p.xy, vec2(-.52, .82), vec2(-.52, -.52), vec2(.46, -.14), .11);
  d = join(d, stroke(p.xy, vec2(-.06, -.2), vec2(.2, -.76), .16), .05);
  put(slab(d, p.z, .2, .11), 1);
}
Surface surface(int id, vec3 p) { return blend(0x6D7BFF, 0x2F2BC9, p.y); }
