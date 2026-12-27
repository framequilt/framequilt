#define LOOK vec2(-32, 18)
void object(vec3 p) {
  vec3 q = vec3(abs(p.x), p.y, abs(p.z));
  vec3 n = normalize(vec3(1., .56, 0.));
  float d = max(max(dot(q, n), dot(q, n.zyx)) - .27, -p.y - .6);
  float k = join(-dot(q, n) + .3, -dot(q, n.zyx) + .3, .12);
  put(both(-k, -p.y - .62, .14), 1);
}
Surface surface(int id, vec3 p) { return blend(0xFF8FC2, 0xE82F86, p.y); }
