#define LOOK vec2(-36, 26)
void object(vec3 p) { put(box(p, vec3(.72), .15), 1); }
Surface surface(int id, vec3 p) { return blend(0x9D8BFF, 0x4A2FE0, p.y); }
