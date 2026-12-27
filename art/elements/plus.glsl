#define LOOK vec2(-24, 14)
void object(vec3 p) { put(slab(join(rect(p.xy, vec2(.9, .29), .13), rect(p.xy, vec2(.29, .9), .13), .1), p.z, .27, .11), 1); }
Surface surface(int id, vec3 p) { return blend(0x5FF0C0, 0x0FA8A0, p.y); }
