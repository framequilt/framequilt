#define LOOK vec2(-16, 8)
void object(vec3 p) {
  float r = length(p.xz);
  put(join(cone(p - vec3(0, -.46, 0), .32, .23, .46, .1), egg(p - vec3(0, -.76, 0), vec3(.36, .2, .36)), .15), 2);
  float cap = both(egg(p - vec3(0, .0, 0), vec3(.92, .86, .92)), -p.y - .02, .12);
  float dots = min(min(ball(p - vec3(-.05, .62, .58), .19), ball(p - vec3(-.62, .32, .52), .15)), min(ball(p - vec3(.48, .24, .72), .17), ball(p - vec3(.62, .58, .2), .14)));
  put(cap, dots < .02 ? 3 : 1);
}
Surface surface(int id, vec3 p) {
  if (id == 1) return blend(0xFF6A63, 0xE8243F, p.y);
  if (id == 2) return gloss(0xFFF3DF);
  return gloss(0xFFFFFF);
}
