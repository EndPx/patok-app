"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const VERTEX_SHADER = `
attribute vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

/**
 * Indigo/navy simplex-noise field. The shader is a compact 2D simplex noise
 * (Ashima Arts / Stefan Gustavson, MIT) summed over three octaves so the hero
 * moves slowly without any textures or external requests.
 */
const FRAGMENT_SHADER = `
precision mediump float;
uniform float uTime;
uniform vec2 uResolution;

vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }

float snoise(vec2 v) {
  const vec4 C = vec4(
    0.211324865405187,
    0.366025403784439,
    -0.577350269189626,
    0.024390243902439
  );
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(
    permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0)
  );
  vec3 m = max(
    0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)),
    0.0
  );
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution.xy) / max(1.0, min(uResolution.x, uResolution.y));
  float t = uTime * 0.055;

  float n1 = snoise(p * 1.55 + vec2(t, -t * 0.55));
  float n2 = snoise(p * 3.1 + vec2(-t * 0.75, t * 1.05) + n1 * 0.32);
  float n3 = snoise(p * 6.4 + vec2(t * 1.25, t * 0.45) + n2 * 0.22);
  float n = n1 * 0.58 + n2 * 0.29 + n3 * 0.13;

  vec3 navy = vec3(0.015, 0.021, 0.055);
  vec3 deep = vec3(0.035, 0.052, 0.145);
  vec3 indigo = vec3(0.298, 0.376, 0.941);
  vec3 lilac = vec3(0.647, 0.690, 1.000);

  float field = smoothstep(-0.62, 0.78, n);
  vec3 col = mix(navy, deep, smoothstep(0.02, 0.62, field));
  col = mix(col, indigo * 0.58, pow(field, 2.25) * 0.82);
  col += lilac * smoothstep(0.46, 0.98, n) * 0.22;

  float radial = 1.0 - smoothstep(0.05, 1.02, length(p - vec2(0.34, 0.34)));
  col += indigo * radial * radial * 0.17;

  // Quiet the lower edge so the next section joins cleanly.
  col *= mix(0.58, 1.0, smoothstep(-0.72, 0.22, p.y));
  gl_FragColor = vec4(col, 1.0);
}
`;

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/**
 * Highest hero background layer: animated WebGL simplex noise over indigo /
 * navy, with the Patok hero art as a static fallback. Rendering stops while the
 * tab is hidden, the canvas is off-screen, or the visitor prefers reduced motion.
 */
export function Velaris({
  className,
  fallbackSrc = "/patok-hero.webp",
}: {
  className?: string;
  fallbackSrc?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [webglActive, setWebglActive] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof window === "undefined") return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motionQuery.matches) return;

    const gl = canvas.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
      preserveDrawingBuffer: false,
    });
    if (!gl) return;

    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vertex || !fragment) return;

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      return;
    }
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      return;
    }

    const buffer = gl.createBuffer();
    if (!buffer) {
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      return;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    const position = gl.getAttribLocation(program, "aPosition");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    const uTime = gl.getUniformLocation(program, "uTime");
    const uResolution = gl.getUniformLocation(program, "uResolution");
    gl.useProgram(program);

    let frame = 0;
    let running = false;
    let inView = true;
    let hidden = document.hidden;
    let elapsed = 0;
    let last = 0;

    const resize = () => {
      const parent = canvas.parentElement;
      const rect = parent?.getBoundingClientRect();
      const width = Math.max(1, Math.round((rect?.width ?? window.innerWidth) * 0.62));
      const height = Math.max(1, Math.round((rect?.height ?? window.innerHeight) * 0.62));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      if (uResolution) gl.uniform2f(uResolution, width, height);
    };

    const render = (seconds: number) => {
      if (uTime) gl.uniform1f(uTime, seconds);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const tick = (now: number) => {
      if (!running) return;
      const delta = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      elapsed += delta;
      render(elapsed);
      frame = window.requestAnimationFrame(tick);
    };

    const shouldRun = () => !hidden && inView && !motionQuery.matches && typeof document !== "undefined";

    const start = () => {
      if (running || !shouldRun()) return;
      running = true;
      last = performance.now();
      frame = window.requestAnimationFrame(tick);
    };

    const stop = () => {
      running = false;
      window.cancelAnimationFrame(frame);
    };

    resize();
    render(0);
    setWebglActive(true);
    start();

    const onVisibility = () => {
      hidden = document.hidden;
      if (hidden) stop();
      else start();
    };
    const onMotion = () => {
      if (motionQuery.matches) {
        stop();
        setWebglActive(false);
      } else {
        resize();
        render(elapsed);
        setWebglActive(true);
        start();
      }
    };
    const onResize = () => {
      resize();
      if (!running) render(elapsed);
    };

    document.addEventListener("visibilitychange", onVisibility);
    motionQuery.addEventListener("change", onMotion);
    window.addEventListener("resize", onResize, { passive: true });

    let observer: IntersectionObserver | null = null;
    let sizeObserver: ResizeObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver((entries) => {
        const entry = entries[0];
        inView = entry ? entry.isIntersecting : true;
        if (inView) start();
        else stop();
      }, { threshold: 0.01 });
      observer.observe(canvas);
    }
    if (typeof ResizeObserver !== "undefined" && canvas.parentElement) {
      sizeObserver = new ResizeObserver(onResize);
      sizeObserver.observe(canvas.parentElement);
    }

    return () => {
      stop();
      observer?.disconnect();
      sizeObserver?.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      motionQuery.removeEventListener("change", onMotion);
      window.removeEventListener("resize", onResize);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
    };
  }, []);

  return (
    <div
      className={cn("patok-velaris", className)}
      aria-hidden="true"
      data-velaris={webglActive ? "webgl" : "fallback"}
    >
      <img
        className="patok-velaris-fallback"
        src={fallbackSrc}
        alt=""
        draggable={false}
        decoding="async"
      />
      <canvas
        ref={canvasRef}
        className={cn("patok-velaris-canvas", webglActive && "is-active")}
      />
    </div>
  );
}

export default Velaris;
