#define LOOK vec2(-20, 22)
void pile(vec3 p, vec3 at, int n) {
  for (int i = 0; i < n; i++) {
    vec3 q = p - at - vec3(.03 * sin(float(i) * 2.1 + at.x), float(i) * .19, .03 * cos(float(i) * 2.7));
    put(drum(q, .42, .085, .035), 1);
    put(length(vec2(length(q.xz) - .33, q.y - .085)) - .022, 1);
  }
}
void object(vec3 p) {
  pile(p, vec3(-.46, -.72, -.1), 7);
  pile(p, vec3(.42, -.72, -.22), 4);
  pile(p, vec3(.1, -.72, .5), 2);
}
Surface surface(int id, vec3 p) { return metal(GOLD); }
