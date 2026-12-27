#define LOOK vec2(-28, 34)
void object(vec3 p) { put(ring(p, .66, .3), 1); }
Surface surface(int id, vec3 p) { return Surface(mix(ink(0x5B3BFF), ink(0x4FE3FF), smoothstep(-.9, .9, p.y + .4 * p.x)), .12, 0., 0.); }
