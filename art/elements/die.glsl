#define LOOK vec2(-34, 24)
// Distance to the nearest pip of a face; opposite faces add up to seven.
float pips(vec2 q, int count) {
  vec2 a = abs(q);
  float middle = length(q), corners = length(a - .35), slant = min(length(q - .33), length(q + .33));
  if (count == 1) return middle;
  if (count == 2) return slant;
  if (count == 3) return min(middle, slant);
  if (count == 4) return corners;
  if (count == 5) return min(middle, corners);
  return min(corners, length(vec2(a.x - .35, q.y)));
}
void object(vec3 p) {
  float d = both(box(p, vec3(.72), .16), ball(p, 1.08), .06);
  vec3 a = abs(p);
  float n;
  if (a.z > max(a.x, a.y)) n = pips(p.xy, p.z > 0. ? 5 : 2);
  else if (a.x > a.y) n = pips(p.zy, p.x > 0. ? 1 : 6);
  else n = pips(p.xz, p.y > 0. ? 3 : 4);
  float far = max(a.x, max(a.y, a.z)) - .74;
  put(cut(d, length(vec2(n, far)) - .15, .02) * .9, n < .145 ? 2 : 1);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFF6B72, 0xE4213F, p.y);
  return gloss(0xFFFFFF);
}
