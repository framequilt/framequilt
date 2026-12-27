#define LOOK vec2(-16, 20)
void object(vec3 p) { put(cone(p, .78, .12, .9, .1), 1); }
Surface surface(int id, vec3 p) { return blend(0xFFD24D, 0xFF6A2E, p.y); }
