#define LOOK vec2(-14, 14)
void object(vec3 p) {
  p.xy *= turn(-24.);
  const float rise = .43;
  float a = atan(p.x, p.z) / (2. * PI);
  float t = round((p.y + .86) / rise - a) + a;
  if (t > 0. && t < 4.) put(length(vec2(length(p.xz) - .5, p.y + .86 - t * rise)) - .12, 1);
  put(ball(p - vec3(0, -.86, .5), .12), 1);
  put(ball(p - vec3(0, -.86 + 4. * rise, .5), .12), 1);
  // Past an end of the wire the next turn is the nearest.
  if (t <= 0.) put(length(vec2(length(p.xz) - .5, p.y + .86 - (t + 1.) * rise)) - .12, 1);
  if (t >= 4.) put(length(vec2(length(p.xz) - .5, p.y + .86 - (t - 1.) * rise)) - .12, 1);
}
Surface surface(int id, vec3 p) { return Surface(mix(ink(0x3A5BFF), ink(0x58E0FF), smoothstep(-.9, .9, p.y)), .12, 0., 0.); }
#define STEP .8
