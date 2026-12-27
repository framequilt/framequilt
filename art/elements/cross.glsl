#define LOOK vec2(-20, 10)
void object(vec3 p) {
  put(coin(p, .92, .2, .12), 1);
  // One rounded plate, joined softly where the bars meet, so no seam shows on its face.
  float bars = join(stroke(p.xy, vec2(-.33), vec2(.33), .115), stroke(p.xy, vec2(-.33, .33), vec2(.33, -.33), .115), .16);
  put(slab(bars, p.z - .22, .11, .05), 2);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFF6461, 0xDB1D3C, p.y);
  return gloss(0xFFFFFF);
}
