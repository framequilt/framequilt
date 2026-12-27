#define LOOK vec2(-10, 28)
void object(vec3 p) { put(drum(p, .66, .78, .13), 1); }
Surface surface(int id, vec3 p) { return blend(0x6FE7B2, 0x0E9F8A, p.y); }
