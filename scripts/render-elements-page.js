// Runs in the hidden page of render-elements.js. Draws one object and returns it as a WebP and a PNG file, both base64.
/* global window, document, OffscreenCanvas, btoa */
window.drawElement = ({ lib, object, trace, size, passes: asked, margin, quality }) => {
  // Glass needs more passes to lose its grain; such an object names its own number.
  const passes = asked ?? Number(/#define PASSES (\d+)/.exec(object)?.[1] ?? 1024);
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { antialias: false });
  if (!gl?.getExtension('EXT_color_buffer_float')) throw new Error('This machine cannot draw to float textures');

  const shader = (type, source) => {
    const made = gl.createShader(type);
    gl.shaderSource(made, `#version 300 es\nprecision highp float;\nprecision highp int;\n${source}`);
    gl.compileShader(made);
    if (!gl.getShaderParameter(made, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(made));
    return made;
  };
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, 'out vec2 at; void main() { at = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; gl_Position = vec4(at * 2. - 1., 0, 1); }'));
  const defaults = '\n#ifndef STEP\n#define STEP .9\n#endif\n#ifndef REACH\n#define REACH 1.9\n#endif\n#ifndef CURVE\nvec3 path(float t) { return vec3(t); }\n#endif\n';
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, lib + object + defaults + trace));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const at = (name) => gl.getUniformLocation(program, name);

  // Adds up `count` passes and returns their sums, bottom row first.
  const sum = (pixels, count, view) => {
    const targets = [0, 1].map(() => {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, pixels, pixels);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const frame = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return { texture, frame };
    });
    gl.viewport(0, 0, pixels, pixels);
    gl.uniform4f(at('view'), ...view);
    gl.uniform1f(at('pixels'), pixels);
    for (let pass = 0; pass < count; pass += 1) {
      gl.bindTexture(gl.TEXTURE_2D, targets[pass % 2].texture);
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets[1 - (pass % 2)].frame);
      gl.uniform1i(at('pass'), pass);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // Short batches keep the graphics card free for the rest of the machine.
      if (pass % 8 === 7) gl.finish();
    }
    const data = new Float32Array(pixels * pixels * 4);
    gl.readPixels(0, 0, pixels, pixels, gl.RGBA, gl.FLOAT, data);
    if (gl.isContextLost()) throw new Error('The graphics card gave up; the object is too heavy to draw');
    for (const { texture, frame } of targets) {
      gl.deleteTexture(texture);
      gl.deleteFramebuffer(frame);
    }
    return data;
  };

  // A small first picture finds the object, so every one is centred and fills the same square.
  const probe = 256;
  const field = 4.6;
  const found = sum(probe, 4, [0, 0, field, field]);
  const box = { left: probe, right: -1, bottom: probe, top: -1 };
  for (let i = 0; i < probe * probe; i += 1) {
    if (found[i * 4 + 3] === 0) continue;
    const x = i % probe;
    const y = Math.floor(i / probe);
    box.left = Math.min(box.left, x);
    box.right = Math.max(box.right, x + 1);
    box.bottom = Math.min(box.bottom, y);
    box.top = Math.max(box.top, y + 1);
  }
  if (box.right < 0) throw new Error('The object is empty');
  const span = (Math.max(box.right - box.left, box.top - box.bottom) / probe) * field * (size / (size - 2 * margin));
  const centre = [(box.left + box.right) / 2, (box.bottom + box.top) / 2].map((value) => (value / probe - 0.5) * field);
  const total = sum(size, passes, [...centre, span, span]);

  const knee = 0.72;
  const tone = (value) => {
    const soft = value < knee ? value : knee + (1 - knee) * Math.tanh((value - knee) / (1 - knee) / 1.6);
    return 255 * (soft <= 0.0031308 ? soft * 12.92 : 1.055 * soft ** (1 / 2.4) - 0.055);
  };
  const picture = new OffscreenCanvas(size, size);
  const ctx = picture.getContext('2d');
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const from = ((size - 1 - y) * size + x) * 4;
      const to = (y * size + x) * 4;
      const cover = total[from + 3];
      if (cover === 0) continue;
      for (let c = 0; c < 3; c += 1) image.data[to + c] = tone(total[from + c] / cover);
      image.data[to + 3] = Math.round((cover / passes) * 255);
    }
  }
  ctx.putImageData(image, 0, 0);

  const encode = async (options) => {
    const bytes = new Uint8Array(await (await picture.convertToBlob(options)).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  };
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return Promise.all([encode({ type: 'image/webp', quality }), encode({ type: 'image/png' })]);
};
