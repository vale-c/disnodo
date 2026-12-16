import type { Artwork } from '@shared/artwork';
import { fragmentSource, vertexSource } from './ambient-shader';

/** Everything the drawing depends on besides its size and the pointer. */
export interface Look extends Artwork {
  readonly form: Exclude<Artwork['form'], 'off'>;
  /** Its name sets the pattern, so a project keeps its own. */
  readonly project: string;
  /** Bright threads. The first is the task being started. */
  readonly tasks: number;
  readonly ink: string;
  readonly accent: string;
  /** Six, in the order of the colour wheel. */
  readonly hues: readonly string[];
}

type Rgb = readonly [number, number, number];
const frameInterval = 1000 / 30;
const layDuration = 900;
const maxDots = 1_000_000;

const forms = ['silk', 'braid', 'fan', 'drift'] as const;
const colours = ['quiet', 'tasks', 'vivid'] as const;
/** A dot's side in CSS pixels. */
const dotSizes = { smooth: 1, fine: 1, dots: 2, bold: 3 } as const;
const depths = { off: 0, subtle: 0.5, deep: 1.4 } as const;

function seedOf(name: string): number {
  let hash = 2166136261;
  for (let index = 0; index < name.length; index++)
    hash = Math.imul(hash ^ name.charCodeAt(index), 16777619);
  return ((hash >>> 0) % 9973) / 9973;
}

function rgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function compile(gl: WebGL2RenderingContext): WebGLProgram | undefined {
  // The driver can return null on context loss, despite the DOM type.
  const program = gl.createProgram() as WebGLProgram | null;
  if (!program) return;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertexSource],
    [gl.FRAGMENT_SHADER, fragmentSource],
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

function measure(canvas: HTMLCanvasElement, clearing: HTMLElement, size: number) {
  const box = canvas.getBoundingClientRect();
  const dot = Math.max(size, Math.sqrt((box.width * box.height) / maxDots));
  const width = Math.max(1, Math.round(box.width / dot));
  const height = Math.max(1, Math.round(box.height / dot));
  const form = clearing.getBoundingClientRect();
  const padding = getComputedStyle(clearing);
  const x = width / Math.max(1, box.width);
  const y = height / Math.max(1, box.height);
  return {
    box,
    dot,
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

export function mountArtwork(canvas: HTMLCanvasElement, clearing: HTMLElement, preview: boolean) {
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
  let look: Look | undefined;
  let laidFrom: number | undefined;
  let laid = 0;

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
    if (!gl || !locations || !look) return;
    const elapsed = previous === undefined ? frameInterval : now - previous;
    if (!dirty && elapsed < frameInterval - 2 && !motion.matches && document.hasFocus()) {
      request();
      return;
    }
    const canMove = look.depth !== 'off' && !motion.matches && document.hasFocus();
    const step = 1 - Math.exp(-Math.min(elapsed, 50) / 62);
    const nextX = canMove ? ease(x, goalX, step) : 0;
    const nextY = canMove ? ease(y, goalY, step) : 0;
    const wasLaid = laid;
    if (motion.matches) laid = 1;
    else if (laid < 1) {
      laidFrom ??= now;
      laid = Math.min(1, (now - laidFrom) / layDuration);
    }
    if (dirty || laid !== wasLaid || x !== nextX || y !== nextY) {
      geometry ??= measure(canvas, clearing, dotSizes[look.texture]);
      const { dot, width, height, bounds } = geometry;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
      gl.uniform2f(locations.size, width, height);
      gl.uniform2f(locations.tilt, nextX, nextY);
      gl.uniform4f(locations.clearing, ...bounds);
      gl.uniform3f(locations.ink, ...rgb(look.ink));
      gl.uniform3f(locations.accent, ...rgb(look.accent));
      gl.uniform3fv(locations.hues, look.hues.flatMap(rgb));
      gl.uniform1f(locations.seed, seedOf(look.project));
      gl.uniform1f(locations.depth, depths[look.depth]);
      gl.uniform1f(locations.grown, 1 - (1 - laid) ** 3);
      gl.uniform1f(locations.grain, (preview ? 1 : 2) / dot);
      gl.uniform1i(locations.form, forms.indexOf(look.form));
      gl.uniform1i(locations.colour, colours.indexOf(look.colour));
      gl.uniform1i(locations.even, Number(look.texture === 'smooth'));
      gl.uniform1i(locations.tasks, look.tasks);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      dirty = false;
      x = nextX;
      y = nextY;
    }
    const settling = laid < 1 || (canMove && (x !== goalX || y !== goalY));
    previous = settling ? now : undefined;
    if (settling) request();
  }

  const initialize = () => {
    program = compile(gl);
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
  pane.addEventListener('pointermove', onMove);
  pane.addEventListener('pointerleave', reset);
  window.addEventListener('resize', measureAgain);
  window.addEventListener('blur', reset);
  motion.addEventListener('change', onMotion);
  initialize();

  return {
    /** Lays the threads again when the pattern is another one. */
    show(next: Look) {
      if (look?.form !== next.form || look.project !== next.project) {
        laid = 0;
        laidFrom = undefined;
      }
      look = next;
      measureAgain();
    },
    dispose() {
      cancelAnimationFrame(frame);
      resized.disconnect();
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', initialize);
      document.removeEventListener('visibilitychange', onVisibility);
      pane.removeEventListener('pointermove', onMove);
      pane.removeEventListener('pointerleave', reset);
      window.removeEventListener('resize', measureAgain);
      window.removeEventListener('blur', reset);
      motion.removeEventListener('change', onMotion);
      if (program) {
        gl.useProgram(null);
        gl.deleteProgram(program);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      // The browser allows few contexts and takes back the oldest, which could be a visible one.
      setTimeout(() => {
        if (!canvas.isConnected) gl.getExtension('WEBGL_lose_context')?.loseContext();
      });
    },
  };
}

function uniforms(gl: WebGL2RenderingContext, program: WebGLProgram) {
  const at = (name: string) => gl.getUniformLocation(program, name);
  return {
    size: at('size'),
    tilt: at('tilt'),
    clearing: at('clearing'),
    ink: at('ink'),
    accent: at('accent'),
    hues: at('hues'),
    seed: at('seed'),
    depth: at('depth'),
    grown: at('grown'),
    grain: at('grain'),
    form: at('form'),
    colour: at('colour'),
    even: at('even'),
    tasks: at('tasks'),
  };
}
