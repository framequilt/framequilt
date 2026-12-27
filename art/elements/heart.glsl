#define LOOK vec2(-22, 8)
void object(vec3 p) {
  float d = heart(p.xy + vec2(0, .85), 1.4) - .12;
  put(pillow(d, p.z, .46, .62), 1);
}
Surface surface(int id, vec3 p) { return blend(0xFF6F91, 0xF0245E, p.y); }
