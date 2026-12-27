#define LOOK vec2(-22, 10)
void object(vec3 p) { put(pillow(star(p.xy, 5., .82, .43, .17), p.z, .36, .5), 1); }
Surface surface(int id, vec3 p) { return blend(0xFFD84A, 0xFF9A1C, p.y); }
