"use client";

import { useEffect, useRef } from "react";

import { prefersReducedMotion } from "@/lib/motion";

const VERTEX = "attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }";

// Slow light behind the phone, bent by noise. A sent message leaves as a ring.
const FRAGMENT = `
precision highp float;
uniform vec2 size, origin;
uniform float time, sent;
float hash(vec2 v) { return fract(sin(dot(v, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 v) {
  vec2 i = floor(v), f = fract(v); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}
void main() {
  vec2 p = (gl_FragCoord.xy - origin) / min(size.y, size.x * 1.6);
  float n = noise(p * 2.2 + vec2(time * .05, -time * .07)) + .5 * noise(p * 4.6 - time * .06);
  float d = length(p * vec2(.82, 1.)) + .34 * (n - .75);
  float light = exp(-max(d, 0.) * 3.4) * .8;
  float ring = exp(-pow((length(p) - sent * .75) * 9., 2.)) * exp(-sent * 1.5) * .5;
  vec3 colour = mix(vec3(.31, .36, .84), vec3(.48, .31, .84), smoothstep(.3, 1.1, n));
  float fade = smoothstep(0., .3, gl_FragCoord.y / size.y);
  vec3 c = vec3(.043, .051, .09) + (colour * light + vec3(.49, .55, 1.) * ring) * fade;
  gl_FragColor = vec4(c + (hash(gl_FragCoord.xy + fract(time)) - .5) / 128., 1.);
}`;

/** `sent` goes up by one with every demo message. Without WebGL or with reduced motion, the CSS gradient under it stays. */
export function Glow({ sent }: { sent: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const sentAt = useRef(-Infinity);

  useEffect(() => {
    if (sent) sentAt.current = performance.now();
  }, [sent]);

  useEffect(() => {
    const canvas = ref.current;
    const phone = document.querySelector(".ph-scene");
    if (!canvas || !phone || prefersReducedMotion() || !("IntersectionObserver" in window)) return;
    const gl = canvas.getContext("webgl", { antialias: false, powerPreference: "low-power" });
    const program = gl?.createProgram();
    if (!gl || !program) return;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type);
      if (!shader) return;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const [size, origin, time, ring] = [uniform("size"), uniform("origin"), uniform("time"), uniform("sent")];

    const resize = () => {
      // Soft light needs no sharp pixels: half the screen's, capped at a ratio of 2.
      const scale = Math.min(window.devicePixelRatio, 2) / 2;
      const box = canvas.getBoundingClientRect();
      const at = phone.getBoundingClientRect();
      canvas.width = Math.round(box.width * scale);
      canvas.height = Math.round(box.height * scale);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(size, canvas.width, canvas.height);
      gl.uniform2f(origin, (at.x + at.width / 2 - box.x) * scale, (box.bottom - at.y - at.height / 2) * scale);
    };

    let frame = 0;
    let onScreen = false;
    const draw = (now: number) => {
      gl.uniform1f(time, now / 1000);
      gl.uniform1f(ring, Math.min((now - sentAt.current) / 1000, 60));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      canvas.dataset.on = "";
      frame = requestAnimationFrame(draw);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (onScreen && !document.hidden) frame = requestAnimationFrame(draw);
    };
    const seen = new IntersectionObserver(([entry]) => {
      onScreen = !!entry?.isIntersecting;
      run();
    });
    const resized = new ResizeObserver(resize);
    const lost = () => {
      cancelAnimationFrame(frame);
      onScreen = false;
      delete canvas.dataset.on;
    };
    seen.observe(canvas);
    resized.observe(canvas);
    document.addEventListener("visibilitychange", run);
    canvas.addEventListener("webglcontextlost", lost);
    return () => {
      cancelAnimationFrame(frame);
      seen.disconnect();
      resized.disconnect();
      document.removeEventListener("visibilitychange", run);
      canvas.removeEventListener("webglcontextlost", lost);
    };
  }, []);

  return (
    <div className="glow" aria-hidden="true">
      <canvas ref={ref} />
    </div>
  );
}
