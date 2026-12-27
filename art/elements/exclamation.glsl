#define LOOK vec2(-20, 8)
void object(vec3 p) {
  put(taper(p, vec3(0, .68, 0), vec3(0, -.18, 0), .27, .14), 1);
  put(ball(p - vec3(0, -.72, 0), .22), 1);
}
Surface surface(int id, vec3 p) { return blend(0xFF9A5A, 0xFF4423, p.y); }
