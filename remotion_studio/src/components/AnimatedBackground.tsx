import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS } from "../types";

interface Particle {
  x: number;
  baseY: number;
  size: number;
  speed: number;
  color: string;
  phase: number;
}

const PARTICLES: Particle[] = Array.from({ length: 24 }, (_, i) => {
  const seed = (i + 1) * 137.508;
  return {
    x: ((seed * 19) % 980) + 50,
    baseY: ((seed * 31) % 1820) + 50,
    size: 3.5 + (i % 4) * 2.4,
    speed: 0.45 + (i % 5) * 0.24,
    color: i % 3 === 0 ? COLORS.amber : i % 2 === 0 ? COLORS.teal : COLORS.sky,
    phase: i * 0.72,
  };
});

export const AnimatedBackground: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();

  const t = frame / 30;

  // Ambient teal & amber glows continuously drifting and breathing
  const orb1X = width * 0.22 + Math.sin(t * 0.62) * 165;
  const orb1Y = height * 0.22 + Math.cos(t * 0.46) * 130;
  const orb1Scale = 1 + Math.sin(t * 0.85) * 0.1;

  const orb2X = width * 0.8 + Math.cos(t * 0.54) * 150;
  const orb2Y = height * 0.7 + Math.sin(t * 0.4) * 145;
  const orb2Scale = 1 + Math.cos(t * 0.75) * 0.12;

  const orb3X = width * 0.48 + Math.sin(t * 0.35 + 2.1) * 180;
  const orb3Y = height * 0.48 + Math.cos(t * 0.32 + 1.2) * 110;

  // Dual-layer continuous parallax grid offsets (far layer slower, near layer faster)
  const farGridX = (frame * 0.32) % 140;
  const farGridY = (frame * 0.22) % 140;
  const nearGridX = (frame * 0.78) % 84;
  const nearGridY = (frame * 0.54) % 84;

  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(circle at 50% 8%, #182848 0%, ${COLORS.bgNavy} 54%, ${COLORS.bgDeep} 100%)`,
        overflow: "hidden",
      }}
    >
      {/* Breathing ambient teal & amber radial glows */}
      <div
        style={{
          position: "absolute",
          left: orb1X - 400,
          top: orb1Y - 400,
          width: 800,
          height: 800,
          borderRadius: "50%",
          transform: `scale(${orb1Scale})`,
          background:
            "radial-gradient(circle, rgba(20, 184, 166, 0.25) 0%, rgba(20, 184, 166, 0) 68%)",
        }}
      />
      <div
        style={{
          position: "absolute",
          left: orb2X - 380,
          top: orb2Y - 380,
          width: 760,
          height: 760,
          borderRadius: "50%",
          transform: `scale(${orb2Scale})`,
          background:
            "radial-gradient(circle, rgba(245, 158, 11, 0.19) 0%, rgba(245, 158, 11, 0) 68%)",
        }}
      />
      <div
        style={{
          position: "absolute",
          left: orb3X - 310,
          top: orb3Y - 310,
          width: 620,
          height: 620,
          borderRadius: "50%",
          background:
            "radial-gradient(circle, rgba(56, 189, 248, 0.11) 0%, rgba(56, 189, 248, 0) 70%)",
        }}
      />

      {/* Far parallax grid layer */}
      <svg
        width={width}
        height={height}
        style={{ position: "absolute", inset: 0, opacity: 0.18 }}
      >
        <defs>
          <pattern
            id="oz-grid-far"
            width="140"
            height="140"
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(${-farGridX}, ${farGridY})`}
          >
            <path
              d="M 140 0 L 0 0 0 140"
              fill="none"
              stroke="rgba(56, 189, 248, 0.24)"
              strokeWidth="1.2"
            />
          </pattern>
        </defs>
        <rect width={width} height={height} fill="url(#oz-grid-far)" />
      </svg>

      {/* Near parallax blueprint dot + line grid */}
      <svg
        width={width}
        height={height}
        style={{ position: "absolute", inset: 0, opacity: 0.28 }}
      >
        <defs>
          <pattern
            id="oz-grid-near"
            width="84"
            height="84"
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(${nearGridX}, ${nearGridY})`}
          >
            <path
              d="M 84 0 L 0 0 0 84"
              fill="none"
              stroke="rgba(148, 163, 184, 0.2)"
              strokeWidth="1"
            />
            <circle cx="0" cy="0" r="2.2" fill="rgba(20, 184, 166, 0.55)" />
          </pattern>
        </defs>
        <rect width={width} height={height} fill="url(#oz-grid-near)" />
      </svg>

      {/* Subtle continuous broadcast light sweep */}
      <div
        style={{
          position: "absolute",
          inset: -240,
          background:
            "linear-gradient(115deg, transparent 41%, rgba(20, 184, 166, 0.055) 50%, transparent 59%)",
          transform: `translateX(${Math.sin(t * 0.55) * 320}px)`,
        }}
      />

      {/* Rising data bokeh particles */}
      <svg width={width} height={height} style={{ position: "absolute", inset: 0 }}>
        {PARTICLES.map((p, idx) => {
          const y =
            (((p.baseY - frame * p.speed * 1.65) % (height + 80)) + (height + 80)) %
              (height + 80) -
            40;
          const x = p.x + Math.sin(t * 1.0 + p.phase) * 20;
          const opacity = 0.18 + 0.24 * (0.5 + 0.5 * Math.sin(t * 2.2 + p.phase));
          return (
            <g key={idx} opacity={opacity}>
              <circle cx={x} cy={y} r={p.size} fill={p.color} />
              <circle cx={x} cy={y} r={p.size * 2.3} fill={p.color} opacity={0.18} />
            </g>
          );
        })}
      </svg>

      {/* Soft cinematic edge vignette */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "radial-gradient(ellipse at center, transparent 46%, rgba(4, 8, 18, 0.72) 100%)",
        }}
      />
    </AbsoluteFill>
  );
};
