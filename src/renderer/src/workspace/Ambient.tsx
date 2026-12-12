import { useEffect, useRef, type RefObject } from 'react';
import { usePalette } from '../theme';
import { fragmentSource, vertexSource } from './ambient-shader';
import styles from './Ambient.module.css';

/** CSS pixels per dither dot. */
const dot = 2;
/** The rope turns slowly, so a low frame rate keeps the motion and saves the battery. */
const frameInterval = 1000 / 30;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

type Rgb = readonly [number, number, number];

function rgb(value: string): Rgb {
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!probe) return [0.5, 0.5, 0.5];
  probe.fillStyle = value;
  probe.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = probe.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255];
}

/** The box around what the form shows, which the art keeps clear of. */
function contentBox(form: HTMLElement): DOMRect {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const child of form.children) {
    const rect = child.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  }
  return left === Infinity
    ? form.getBoundingClientRect()
    : new DOMRect(left, top, right - left, bottom - top);
}

function compile(gl: WebGL2RenderingContext): WebGLProgram | undefined {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertexSource],
    [gl.FRAGMENT_SHADER, fragmentSource],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return undefined;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : undefined;
}

/**
 * A rope that comes apart under the new-task form, drawn in the page's colours. It follows the
 * pointer a little, and holds still under reduced motion.
 */
export function Ambient({ around }: { readonly around: RefObject<HTMLElement | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { palette, version } = usePalette();
  const colors = useRef<{ ink: Rgb; accent: Rgb }>(undefined);
  const redraw = useRef<() => void>(undefined);

  useEffect(() => {
    colors.current = { ink: rgb(palette.fg), accent: rgb(palette.accent) };
    redraw.current?.();
  }, [palette, version]);

  useEffect(() => {
    const element = canvas.current;
    const gl = element?.getContext('webgl2', { antialias: false, depth: false });
    const program = gl && compile(gl);
    if (!element || !gl || !program) return;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const at = {
      size: uniform('size'),
      time: uniform('time'),
      tilt: uniform('tilt'),
      clearing: uniform('clearing'),
      ink: uniform('ink'),
      accent: uniform('accent'),
    };

    // The pointer's place in the canvas, from -1 to 1, or none while it is away.
    let pointer: { x: number; y: number } | undefined;
    const tilt = { x: 0, y: 0 };
    let clock = 0;
    let last: number | undefined;
    let frame = 0;

    const moving = () => !reducedMotion.matches && document.hasFocus();

    const draw = (now: number) => {
      frame = 0;
      const step = last === undefined ? 0 : Math.min(0.1, (now - last) / 1000);
      last = now;
      const still = reducedMotion.matches;
      if (!still) clock += step;
      const goal = still || !pointer ? { x: 0, y: 0 } : pointer;
      const follow = still ? 1 : 1 - Math.exp(-step * 2);
      tilt.x += (goal.x - tilt.x) * follow;
      tilt.y += (goal.y - tilt.y) * follow;

      const box = element.getBoundingClientRect();
      const width = Math.max(1, Math.round(box.width / dot));
      const height = Math.max(1, Math.round(box.height / dot));
      if (element.width !== width || element.height !== height) {
        element.width = width;
        element.height = height;
      }
      gl.viewport(0, 0, width, height);
      const form = around.current ? contentBox(around.current) : undefined;
      gl.uniform2f(at.size, width, height);
      gl.uniform1f(at.time, clock);
      gl.uniform2f(at.tilt, -tilt.x, -tilt.y);
      gl.uniform4f(
        at.clearing,
        form ? (form.left - box.left) / dot : 0,
        form ? (form.top - box.top) / dot : 0,
        form ? (form.right - box.left) / dot : 0,
        form ? (form.bottom - box.top) / dot : 0,
      );
      const { ink, accent } = colors.current ?? { ink: [0.5, 0.5, 0.5], accent: [0.5, 0.5, 0.5] };
      gl.uniform3f(at.ink, ...ink);
      gl.uniform3f(at.accent, ...accent);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (moving()) {
        const next = (time: number) => {
          if (time - now < frameInterval - 2) frame = requestAnimationFrame(next);
          else draw(time);
        };
        frame = requestAnimationFrame(next);
      } else last = undefined;
    };
    const request = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    redraw.current = request;

    const onMove = (event: PointerEvent) => {
      const box = element.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width;
      const y = (event.clientY - box.top) / box.height;
      pointer = x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x: x * 2 - 1, y: y * 2 - 1 } : undefined;
    };
    const onLeave = () => {
      pointer = undefined;
    };
    const resized = new ResizeObserver(request);
    resized.observe(element);
    if (around.current) resized.observe(around.current);
    window.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('pointerleave', onLeave);
    window.addEventListener('focus', request);
    reducedMotion.addEventListener('change', request);
    request();

    return () => {
      cancelAnimationFrame(frame);
      redraw.current = undefined;
      resized.disconnect();
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('focus', request);
      reducedMotion.removeEventListener('change', request);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, [around]);

  return <canvas ref={canvas} className={styles.canvas} aria-hidden />;
}
