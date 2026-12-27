#define LOOK vec2(0, 0)
void object(vec3 p) { put(ball(p, .95), 1); }
Surface surface(int id, vec3 p) { return Surface(mix(ink(0xFF3F9E), ink(0xFFB45A), smoothstep(-.8, .9, p.y + .5 * p.x)), .12, 0., 0.); }
