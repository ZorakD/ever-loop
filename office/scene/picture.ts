import { DepthTexture, HalfFloatType, LinearFilter, Matrix4, Mesh, NearestFilter, OrthographicCamera, PlaneGeometry, RGBAFormat, Scene, ShaderMaterial, UnsignedIntType, Vector2, WebGLRenderTarget, type PerspectiveCamera, type WebGLRenderer } from "three";

/**
 * Develops the picture, like a photograph: corners and the places where things
 * touch get darker, lamps glow, and the edges fall off a little.
 */

const VERTEX = /* glsl */ `
varying vec2 at;
void main() { at = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

const DEPTH = /* glsl */ `
uniform highp sampler2D depths;
uniform mat4 unproject;
vec3 placeOf(vec2 p) {
  vec4 v = unproject * vec4(vec3(p, texture2D(depths, p).r) * 2. - 1., 1.);
  return v.xyz / v.w;
}`;

/** How much of the light from everywhere is kept away by what is near. */
const SHADE = /* glsl */ `
varying vec2 at;
uniform vec2 pixel;
uniform float zoom;
${DEPTH}
const int TAPS = 7;
float shade(vec3 p, vec3 n, float reach, float spin) {
  float r2 = reach * reach;
  float onScreen = min(reach * zoom / -p.z, .12);
  float sum = 0.;
  for (int i = 0; i < TAPS; i++) {
    float k = (float(i) + fract(spin * 7.3)) / float(TAPS);
    float a = float(i) * 2.399963 + spin * 6.283185;
    vec2 q = at + vec2(cos(a) * pixel.x / pixel.y, sin(a)) * onScreen * k;
    // Never sample outside the viewport or onto the far-plane backdrop, avoiding dark border bands during pan/zoom.
    if (q.x <= pixel.x || q.x >= 1. - pixel.x || q.y <= pixel.y || q.y >= 1. - pixel.y) continue;
    if (texture2D(depths, q).r >= 1.) continue;
    vec3 v = placeOf(q) - p;
    float vv = dot(v, v);
    float f = max(r2 - vv, 0.);
    sum += f * f * f * max((dot(v, n) - .012 - .0006 * -p.z) / (.004 + vv), 0.);
  }
  return sum * 5. / (r2 * r2 * r2 * float(TAPS));
}
void main() {
  if (texture2D(depths, at).r >= 1.) { gl_FragColor = vec4(1.); return; }
  vec2 safeAt = clamp(at, pixel * 1.5, 1. - pixel * 1.5);
  vec3 p = placeOf(safeAt);
  vec2 pr = safeAt + vec2(pixel.x, 0.), pl = safeAt - vec2(pixel.x, 0.);
  vec2 pu = safeAt + vec2(0., pixel.y), pd = safeAt - vec2(0., pixel.y);
  vec3 r = texture2D(depths, pr).r < 1. ? placeOf(pr) - p : vec3(1e4);
  vec3 l = texture2D(depths, pl).r < 1. ? p - placeOf(pl) : vec3(1e4);
  vec3 u = texture2D(depths, pu).r < 1. ? placeOf(pu) - p : vec3(1e4);
  vec3 d = texture2D(depths, pd).r < 1. ? p - placeOf(pd) : vec3(1e4);
  vec3 dx = abs(r.z) < abs(l.z) ? r : l;
  vec3 dy = abs(u.z) < abs(d.z) ? u : d;
  if (dx.x > 1e3 || dy.x > 1e3) { gl_FragColor = vec4(1.); return; }
  vec3 cr = cross(dx, dy);
  float cl = length(cr);
  if (cl < 1e-7) { gl_FragColor = vec4(1.); return; }
  vec3 n = cr / cl;
  float spin = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  float near = shade(p, n, .28, spin);
  float wide = shade(p, n, 1.15, spin);
  float much = mix(.3, 1., smoothstep(12., 34., -p.z));
  // Smoothly fade SSAO right at the 2.5% outer screen rim so objects entering the frame never pop dark occlusion.
  vec2 edgeDist = min(at, 1. - at);
  float rimFade = smoothstep(0.004, 0.028, min(edgeDist.x, edgeDist.y));
  gl_FragColor = vec4(clamp(1. - (near * .16 + wide * .62) * much * rimFade, 0., 1.));
}`;

/** Smooth, but not across edges or off-screen borders. */
const SOFTEN = /* glsl */ `
varying vec2 at;
uniform sampler2D from;
uniform vec2 along;
${DEPTH}
void main() {
  if (texture2D(depths, at).r >= 1.) { gl_FragColor = vec4(1.); return; }
  float z = placeOf(at).z;
  float sum = 0., total = 0.;
  for (int i = -4; i <= 4; i++) {
    vec2 p = at + along * float(i);
    if (p.x <= 0.001 || p.x >= 0.999 || p.y <= 0.001 || p.y >= 0.999) continue;
    if (texture2D(depths, p).r >= 1.) continue;
    float w = exp(-float(i * i) / 9.) * max(0., 1. - abs(placeOf(p).z - z) * 5.);
    sum += texture2D(from, p).r * w;
    total += w;
  }
  gl_FragColor = vec4(total > 0. ? sum / total : 1.);
}`;

const BRIGHT = /* glsl */ `
varying vec2 at;
uniform sampler2D from;
uniform vec2 along;
void main() {
  vec3 c = vec3(0.);
  for (int x = -1; x <= 1; x += 2) for (int y = -1; y <= 1; y += 2) c += min(texture2D(from, at + along * vec2(float(x), float(y))).rgb, vec3(6.));
  c *= .25;
  float most = max(c.r, max(c.g, c.b));
  gl_FragColor = vec4(c * smoothstep(1.1, 2.4, most), 1.);
}`;

const BLUR = /* glsl */ `
varying vec2 at;
uniform sampler2D from;
uniform vec2 along;
void main() {
  vec3 c = vec3(0.);
  float total = 0.;
  for (int i = -5; i <= 5; i++) {
    float w = exp(-float(i * i) / 10.);
    c += texture2D(from, at + along * float(i)).rgb * w;
    total += w;
  }
  gl_FragColor = vec4(c / total, 1.);
}`;

const DEVELOP = /* glsl */ `
varying vec2 at;
uniform sampler2D from, shades, glow, glowWide;
uniform highp sampler2D depths;
uniform float glows;
void main() {
  vec3 c = texture2D(from, at).rgb;
  float s = texture2D(depths, at).r < 1. ? texture2D(shades, at).r : 1.;
  // Shade is never quite black: light bounces, and warm things throw back warm light.
  c *= mix(vec3(.05, .042, .05) + c * .12, vec3(1.), s);
  c += (texture2D(glow, at).rgb * .55 + texture2D(glowWide, at).rgb * .5) * glows;
  vec2 off = (at - .5) * vec2(1., .85);
  c *= 1. - dot(off, off) * .42;
  gl_FragColor = vec4(c, 1.);
  #include <tonemapping_fragment>
  // The space around the room keeps its exact color, so that it goes with the sheets.
  if (texture2D(depths, at).r >= 1.) gl_FragColor.rgb = c;
  #include <colorspace_fragment>
  // A breath of grain keeps dark gradients smooth.
  gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 170.;
}`;

const pass = (fragmentShader: string, uniforms: Record<string, { value: unknown }>, last = false) => new ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: last });

const target = (smooth = true) => new WebGLRenderTarget(1, 1, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, minFilter: smooth ? LinearFilter : NearestFilter, magFilter: smooth ? LinearFilter : NearestFilter });

export class Picture {
  readonly #taken = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4, depthTexture: new DepthTexture(1, 1, UnsignedIntType) });
  readonly #shades = [target(), target()] as const;
  readonly #glow = [target(), target()] as const;
  readonly #wide = [target(), target()] as const;
  readonly #unproject = { value: new Matrix4() };
  readonly #depths = { value: this.#taken.depthTexture };
  readonly #shade = pass(SHADE, { depths: this.#depths, unproject: this.#unproject, pixel: { value: new Vector2() }, zoom: { value: 1 } });
  readonly #soften = pass(SOFTEN, { depths: this.#depths, unproject: this.#unproject, from: { value: null }, along: { value: new Vector2() } });
  readonly #bright = pass(BRIGHT, { from: { value: null }, along: { value: new Vector2() } });
  readonly #blur = pass(BLUR, { from: { value: null }, along: { value: new Vector2() } });
  readonly #develop = pass(DEVELOP, { from: { value: this.#taken.texture }, shades: { value: this.#shades[0].texture }, glow: { value: this.#glow[0].texture }, glowWide: { value: this.#wide[0].texture }, glows: { value: 1 }, depths: this.#depths }, true);
  readonly #sheet = new Mesh(new PlaneGeometry(2, 2), this.#develop);
  readonly #table = new Scene().add(this.#sheet);
  readonly #eye = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly #size = new Vector2();
  readonly #lastWorld = new Matrix4();
  readonly #lastProj = new Matrix4();
  #hasShade = false;

  constructor() {
    this.#sheet.frustumCulled = false;
  }

  /** `glow` says how much the lamps shine into the picture; `frozen` skips SSAO recomputation only when world motion is paused and camera is stationary. */
  take(gl: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, glow: number, frozen = false): void {
    gl.getDrawingBufferSize(this.#size);
    const { x: w, y: h } = this.#size;
    if (this.#taken.width !== w || this.#taken.height !== h) this.#resize(w, h, gl.getPixelRatio());

    gl.setRenderTarget(this.#taken);
    gl.clear();
    gl.render(scene, camera);

    this.#unproject.value.copy(camera.projectionMatrixInverse);
    // Detect BOTH orbit/pan movement (matrixWorld) AND panel viewOffset shifts (projectionMatrix) so SSAO never smears behind moving objects.
    const camMoved = !this.#lastWorld.equals(camera.matrixWorld) || !this.#lastProj.equals(camera.projectionMatrix);
    if (camMoved) {
      this.#lastWorld.copy(camera.matrixWorld);
      this.#lastProj.copy(camera.projectionMatrix);
    }
    if (!this.#hasShade || camMoved || !frozen) {
      const [shades, other] = this.#shades;
      this.#shade.uniforms.pixel!.value.set(1 / shades.width, 1 / shades.height);
      this.#shade.uniforms.zoom!.value = camera.projectionMatrix.elements[5]! / 2;
      this.#run(gl, this.#shade, shades);
      this.#twice(gl, this.#soften, shades, other, 1);
      this.#hasShade = true;
    }

    if (glow > 0.01) {
      const [small] = this.#glow;
      const [wide] = this.#wide;
      this.#bright.uniforms.from!.value = this.#taken.texture;
      this.#bright.uniforms.along!.value.set(1 / small.width / 4, 1 / small.height / 4);
      this.#run(gl, this.#bright, small);
      this.#twice(gl, this.#blur, small, this.#glow[1], 0.75);
      this.#blur.uniforms.from!.value = small.texture;
      this.#blur.uniforms.along!.value.set(1 / wide.width, 0);
      this.#run(gl, this.#blur, this.#wide[1]);
      this.#blur.uniforms.from!.value = this.#wide[1].texture;
      this.#blur.uniforms.along!.value.set(0, 1 / wide.height);
      this.#run(gl, this.#blur, wide);
    }
    this.#develop.uniforms.glows!.value = glow;
    this.#run(gl, this.#develop, null);
  }

  /** Across, then down. */
  #twice(gl: WebGLRenderer, material: ShaderMaterial, first: WebGLRenderTarget, second: WebGLRenderTarget, spread: number): void {
    material.uniforms.from!.value = first.texture;
    material.uniforms.along!.value.set(spread / first.width, 0);
    this.#run(gl, material, second);
    material.uniforms.from!.value = second.texture;
    material.uniforms.along!.value.set(0, spread / first.height);
    this.#run(gl, material, first);
  }

  #run(gl: WebGLRenderer, material: ShaderMaterial, to: WebGLRenderTarget | null): void {
    this.#sheet.material = material;
    gl.setRenderTarget(to);
    gl.render(this.#table, this.#eye);
  }

  #resize(w: number, h: number, dense: number): void {
    this.#taken.setSize(w, h);
    this.#hasShade = false;
    const to = (targets: readonly WebGLRenderTarget[], by: number) => targets.forEach((t) => t.setSize(Math.max(1, Math.round(w / by)), Math.max(1, Math.round(h / by))));
    to(this.#shades, dense * 1.75);
    to(this.#glow, dense * 3);
    to(this.#wide, dense * 9);
  }

  dispose(): void {
    for (const t of [this.#taken, ...this.#shades, ...this.#glow, ...this.#wide]) t.dispose();
    for (const m of [this.#shade, this.#soften, this.#bright, this.#blur, this.#develop]) m.dispose();
    this.#sheet.geometry.dispose();
  }
}
