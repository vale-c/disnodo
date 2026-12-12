import type { TaskArtwork } from '@shared/task-artwork';
import { fragmentSource, vertexSource } from './ambient-shader';

type Scene = Exclude<TaskArtwork, 'off'>;
type Rgb = readonly [number, number, number];
const frameInterval = 1000 / 30;

function rgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function compile(gl: WebGL2RenderingContext, scene: Scene): WebGLProgram | undefined {
  // The driver can return null on context loss, despite the DOM type.
  const program = gl.createProgram() as WebGLProgram | null;
  if (!program) return;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertexSource],
    [gl.FRAGMENT_SHADER, fragmentSource(scene)],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) {
      gl.deleteProgram(program);
      return;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    // The program retains the shader until it is detached or the program is deleted.
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  gl.deleteProgram(program);
}

function measure(canvas: HTMLCanvasElement, clearing: HTMLElement, preview: boolean) {
  const box = canvas.getBoundingClientRect();
  const dot = Math.max(preview ? 1 : 2, box.width / 720, box.height / 480);
  const width = Math.max(1, Math.round(box.width / dot));
  const height = Math.max(1, Math.round(box.height / dot));
  const form = clearing.getBoundingClientRect();
  const padding = getComputedStyle(clearing);
  const x = width / Math.max(1, box.width);
  const y = height / Math.max(1, box.height);
  return {
    box,
    width,
    height,
    bounds: [
      (form.left + parseFloat(padding.paddingLeft) - box.left) * x,
      (form.top + parseFloat(padding.paddingTop) - box.top) * y,
      (form.right - parseFloat(padding.paddingRight) - box.left) * x,
      (form.bottom - parseFloat(padding.paddingBottom) - box.top) * y,
    ] as const,
  };
}

export function mountArtwork(
  canvas: HTMLCanvasElement,
  clearing: HTMLElement,
  scene: Scene,
  preview: boolean,
) {
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false });
  const pane = canvas.parentElement;
  if (!gl || !pane) return;

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let program: WebGLProgram | undefined;
  let locations: ReturnType<typeof uniforms> | undefined;
  let geometry: ReturnType<typeof measure> | undefined;
  let frame = 0;
  let previous: number | undefined;
  let dirty = true;
  let x = 0;
  let y = 0;
  let goalX = 0;
  let goalY = 0;
  let colors: { ink: Rgb; accent: Rgb } | undefined;

  const request = () => {
    if (!frame && locations && !document.hidden) frame = requestAnimationFrame(draw);
  };
  const measureAgain = () => {
    geometry = undefined;
    dirty = true;
    request();
  };
  const reset = () => {
    goalX = 0;
    goalY = 0;
    if (x !== 0 || y !== 0) request();
  };
  const onMotion = () => {
    reset();
    dirty = true;
    request();
  };
  const ease = (value: number, goal: number, step: number) =>
    Math.abs(goal - value) < 0.012 ? goal : value + (goal - value) * step;

  function draw(now: number) {
    frame = 0;
    if (!gl || !locations || !colors) return;
    const elapsed = previous === undefined ? frameInterval : now - previous;
    if (!dirty && elapsed < frameInterval - 2 && !motion.matches && document.hasFocus()) {
      request();
      return;
    }
    const canMove = !preview && !motion.matches && document.hasFocus();
    const step = 1 - Math.exp(-Math.min(elapsed, 50) / 62);
    const nextX = canMove ? ease(x, goalX, step) : 0;
    const nextY = canMove ? ease(y, goalY, step) : 0;
    if (dirty || x !== nextX || y !== nextY) {
      geometry ??= measure(canvas, clearing, preview);
      const { width, height, bounds } = geometry;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
      gl.uniform2f(locations.size, width, height);
      gl.uniform2f(locations.tilt, nextX, nextY);
      gl.uniform4f(locations.clearing, ...bounds);
      gl.uniform3f(locations.ink, ...colors.ink);
      gl.uniform3f(locations.accent, ...colors.accent);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      dirty = false;
      x = nextX;
      y = nextY;
    }
    const settling = canMove && (x !== goalX || y !== goalY);
    previous = settling ? now : undefined;
    if (settling) request();
  }

  const initialize = () => {
    program = compile(gl, scene);
    if (!program) return;
    gl.useProgram(program);
    gl.viewport(0, 0, canvas.width, canvas.height);
    locations = uniforms(gl, program);
    measureAgain();
  };

  const onMove = (event: PointerEvent) => {
    if (event.pointerType === 'touch' || motion.matches || !document.hasFocus()) return;
    const box = geometry?.box;
    if (!box?.width || !box.height) return;
    // Ignore tiny changes and input outside the artwork's viewport.
    const normalized = (offset: number, span: number) =>
      Math.max(-1, Math.min(1, Math.round((1 - (2 * offset) / span) * 64) / 64));
    const nextX = normalized(event.clientX - box.left, box.width);
    const nextY = normalized(event.clientY - box.top, box.height);
    if (goalX === nextX && goalY === nextY) return;
    goalX = nextX;
    goalY = nextY;
    request();
  };
  const onVisibility = () => {
    if (!document.hidden) {
      measureAgain();
      return;
    }
    goalX = 0;
    goalY = 0;
    cancelAnimationFrame(frame);
    frame = 0;
    previous = undefined;
  };
  const onLost = (event: Event) => {
    event.preventDefault();
    cancelAnimationFrame(frame);
    frame = 0;
    previous = undefined;
    locations = undefined;
    program = undefined; // Context loss already freed it.
  };

  const resized = new ResizeObserver(measureAgain);
  resized.observe(canvas);
  resized.observe(clearing);
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', initialize);
  document.addEventListener('visibilitychange', onVisibility);
  if (!preview) {
    pane.addEventListener('pointermove', onMove);
    pane.addEventListener('pointerleave', reset);
    window.addEventListener('resize', measureAgain);
    window.addEventListener('blur', reset);
    motion.addEventListener('change', onMotion);
  }
  initialize();

  return {
    setColors(ink: string, accent: string) {
      colors = { ink: rgb(ink), accent: rgb(accent) };
      dirty = true;
      request();
    },
    dispose() {
      cancelAnimationFrame(frame);
      resized.disconnect();
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', initialize);
      document.removeEventListener('visibilitychange', onVisibility);
      if (!preview) {
        pane.removeEventListener('pointermove', onMove);
        pane.removeEventListener('pointerleave', reset);
        window.removeEventListener('resize', measureAgain);
        window.removeEventListener('blur', reset);
        motion.removeEventListener('change', onMotion);
      }
      if (program) {
        gl.useProgram(null);
        gl.deleteProgram(program);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
    },
  };
}

function uniforms(gl: WebGL2RenderingContext, program: WebGLProgram) {
  return {
    size: gl.getUniformLocation(program, 'size'),
    tilt: gl.getUniformLocation(program, 'tilt'),
    clearing: gl.getUniformLocation(program, 'clearing'),
    ink: gl.getUniformLocation(program, 'ink'),
    accent: gl.getUniformLocation(program, 'accent'),
  };
}
