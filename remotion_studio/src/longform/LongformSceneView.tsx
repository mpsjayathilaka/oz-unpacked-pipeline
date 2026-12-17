import React, { useMemo } from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS, WordTiming } from "../types";
import { LongformChartPanel } from "./LongformCharts";
import { LongformSamBadge } from "./LongformSamBadge";
import { LongformRenderedScene, roleBadgeText, ThemePalette } from "./types";

interface CaptionChunk {
  words: WordTiming[];
  start: number;
  end: number;
}

function buildChunks(timings: WordTiming[], fallbackText: string, durationSec: number): CaptionChunk[] {
  let words = timings;
  if (!words || words.length === 0) {
    const toks = fallbackText.split(/\s+/).filter(Boolean);
    const per = Math.max(durationSec, 1) / Math.max(1, toks.length);
    words = toks.map((text, i) => ({ text, start: i * per, end: (i + 1) * per }));
  }

  const chunks: CaptionChunk[] = [];
  let cur: WordTiming[] = [];
  let chars = 0;
  for (const w of words) {
    const nextChars = chars + w.text.length + (cur.length > 0 ? 1 : 0);
    if (cur.length >= 7 || (cur.length >= 5 && nextChars > 46)) {
      chunks.push({ words: cur, start: cur[0].start, end: cur[cur.length - 1].end });
      cur = [w];
      chars = w.text.length;
    } else {
      cur.push(w);
      chars = nextChars;
    }
  }
  if (cur.length > 0) {
    chunks.push({ words: cur, start: cur[0].start, end: cur[cur.length - 1].end });
  }
  for (let i = 0; i < chunks.length - 1; i++) {
    if (chunks[i + 1].start - chunks[i].end < 0.35) {
      chunks[i].end = chunks[i + 1].start;
    }
  }
  return chunks;
}

const WidescreenCaptions: React.FC<{
  timings: WordTiming[];
  fallbackText: string;
  durationSec: number;
}> = ({ timings, fallbackText, durationSec }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;

  const chunks = useMemo(
    () => buildChunks(timings, fallbackText, durationSec),
    [timings, fallbackText, durationSec]
  );

  if (t > durationSec + 0.1) return null;
  const idx = chunks.findIndex((c) => t >= c.start - 0.05 && t <= c.end + 0.12);
  if (idx < 0) return null;
  const chunk = chunks[idx];

  let activeIdx = 0;
  for (let i = 0; i < chunk.words.length; i++) {
    if (t >= chunk.words[i].start - 0.02) activeIdx = i;
  }

  return (
    <div
      style={{
        position: "absolute",
        left: 96,
        right: 96,
        bottom: 34,
        display: "flex",
        justifyContent: "center",
        pointerEvents: "none",
        zIndex: 30,
      }}
    >
      <div
        style={{
          display: "inline-flex",
          flexWrap: "wrap",
          justifyContent: "center",
          alignItems: "center",
          gap: "6px 12px",
          padding: "14px 30px",
          borderRadius: 20,
          background: "rgba(7, 12, 24, 0.92)",
          border: `2px solid rgba(20, 184, 166, 0.55)`,
          boxShadow: "0 14px 36px rgba(0, 0, 0, 0.6)",
          maxWidth: 1580,
        }}
      >
        {chunk.words.map((w, i) => {
          const isSpoken = i === activeIdx;
          const isPast = i < activeIdx;
          return (
            <span
              key={`${idx}-${i}`}
              style={{
                fontFamily: FONTS.body,
                fontWeight: 800,
                fontSize: 34,
                lineHeight: 1.15,
                padding: isSpoken ? "3px 12px" : "3px 4px",
                borderRadius: 10,
                background: isSpoken ? COLORS.amber : "transparent",
                color: isSpoken ? COLORS.bgNavy : isPast ? COLORS.white : "rgba(248, 250, 252, 0.78)",
              }}
            >
              {w.text}
            </span>
          );
        })}
      </div>
    </div>
  );
};

interface LongformSceneViewProps {
  scene: LongformRenderedScene;
  sceneIndex: number;
  theme: ThemePalette;
}

export const LongformSceneView: React.FC<LongformSceneViewProps> = ({
  scene,
  sceneIndex,
  theme,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;

  const enter = spring({ frame, fps, config: { damping: 14, stiffness: 170 } });
  const isSpeaking =
    scene.wordTimings && scene.wordTimings.length > 0
      ? scene.wordTimings.some((w) => t >= w.start - 0.05 && t <= w.end + 0.08)
      : t < scene.durationSec;

  const headlineWords = scene.headline.split(/\s+/).filter(Boolean);

  return (
    <AbsoluteFill
      style={{
        padding: "118px 72px 132px 72px",
        display: "flex",
        flexDirection: "row",
        gap: 44,
        alignItems: "stretch",
      }}
    >
      {/* LEFT COLUMN (~46%): Section Badge + Kinetic Headline + Bullets + Compact Sam Host */}
      <div
        style={{
          width: 816,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: 18,
          transform: `translateY(${interpolate(enter, [0, 1], [18, 0])}px)`,
          opacity: enter,
          flexShrink: 0,
        }}
      >
        {/* Top editorial content */}
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {/* Role pill + topic tags */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div
              style={{
                padding: "7px 16px",
                borderRadius: 999,
                background: theme.secondary,
                fontFamily: FONTS.display,
                fontWeight: 800,
                fontSize: 17,
                color: COLORS.bgNavy,
                letterSpacing: "0.08em",
              }}
            >
              {roleBadgeText(scene.role, sceneIndex)}
            </div>
            {(scene.badge_tags || []).slice(0, 3).map((tag) => (
              <div
                key={tag}
                style={{
                  padding: "6px 14px",
                  borderRadius: 999,
                  background: "rgba(30, 41, 59, 0.9)",
                  border: `1.5px solid ${theme.primaryBright}66`,
                  fontFamily: FONTS.display,
                  fontWeight: 700,
                  fontSize: 16,
                  color: theme.primaryBright,
                  letterSpacing: "0.06em",
                }}
              >
                {tag}
              </div>
            ))}
          </div>

          {/* Kinetic Widescreen Headline */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px" }}>
            {headlineWords.map((word, wi) => {
              const isAccent = wi === headlineWords.length - 1 || /^\$?\d/.test(word);
              const wSp = spring({ frame: Math.max(0, frame - wi * 2), fps, config: { damping: 14, stiffness: 200 } });
              return (
                <span
                  key={wi}
                  style={{
                    fontFamily: FONTS.display,
                    fontWeight: 800,
                    fontSize: scene.headline.length > 44 ? 48 : 56,
                    lineHeight: 1.08,
                    color: isAccent ? theme.secondaryBright : COLORS.white,
                    transform: `translateY(${interpolate(wSp, [0, 1], [14, 0])}px)`,
                    opacity: wSp,
                    display: "inline-block",
                  }}
                >
                  {word}
                </span>
              );
            })}
          </div>

          {/* Crisp Explanatory Deck */}
          <div style={{ fontFamily: FONTS.body, fontWeight: 600, fontSize: 25, lineHeight: 1.32, color: "#E2E8F0" }}>
            {scene.subheadline}
          </div>

          {/* 2-3 Scannable Animated Takeaway Bullets */}
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 4 }}>
            {(scene.bullet_points || []).slice(0, 3).map((bp, bi) => {
              const bSp = spring({ frame: Math.max(0, frame - 8 - bi * 6), fps, config: { damping: 14, stiffness: 170 } });
              return (
                <div
                  key={bi}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 14,
                    padding: "13px 18px",
                    borderRadius: 16,
                    background: "rgba(30, 41, 59, 0.78)",
                    borderLeft: `4px solid ${bi === 0 ? theme.secondary : theme.primaryBright}`,
                    transform: `translateX(${interpolate(bSp, [0, 1], [-18, 0])}px)`,
                    opacity: bSp,
                  }}
                >
                  <div
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: "50%",
                      background: bi === 0 ? theme.secondary : theme.primary,
                      color: COLORS.bgNavy,
                      fontFamily: FONTS.display,
                      fontWeight: 900,
                      fontSize: 16,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    {bi + 1}
                  </div>
                  <div style={{ fontFamily: FONTS.body, fontWeight: 700, fontSize: 22, color: "#F8FAFC", lineHeight: 1.25 }}>
                    {bp}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Bottom-Left Compact Sam Host Cue */}
        <LongformSamBadge
          mood={scene.sam_mood}
          note={scene.sam_note}
          isSpeaking={isSpeaking}
        />
      </div>

      {/* RIGHT COLUMN (~54%): Animated Data Visualization Stage */}
      <div style={{ flex: 1, minWidth: 0, display: "flex" }}>
        <LongformChartPanel
          chartType={scene.chart_type}
          chartTitle={scene.chart_title}
          items={scene.chart_items}
          keyStatValue={scene.key_stat_value}
          keyStatLabel={scene.key_stat_label}
          theme={theme}
        />
      </div>

      {/* Clean Bottom Widescreen Word-Highlighted Captions */}
      <WidescreenCaptions
        timings={scene.wordTimings}
        fallbackText={scene.narration}
        durationSec={scene.durationSec}
      />
    </AbsoluteFill>
  );
};
