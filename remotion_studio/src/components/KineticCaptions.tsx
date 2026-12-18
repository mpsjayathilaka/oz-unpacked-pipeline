import React, { useMemo } from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS, ReelTemplateId, WordTiming } from "../types";

interface KineticCaptionsProps {
  wordTimings: WordTiming[];
  scriptFallback: string;
  audioDuration: number;
  templateId?: ReelTemplateId;
  accentColor?: string;
}

interface CaptionChunk {
  words: WordTiming[];
  start: number;
  end: number;
}

function buildFallbackTimings(script: string, duration: number): WordTiming[] {
  const tokens = script.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const safeDur = Math.max(duration, 1);
  const perWord = safeDur / tokens.length;
  return tokens.map((text, idx) => ({
    text,
    start: idx * perWord,
    end: (idx + 1) * perWord,
  }));
}

function groupWordsIntoChunks(words: WordTiming[]): CaptionChunk[] {
  const chunks: CaptionChunk[] = [];
  let current: WordTiming[] = [];
  let charCount = 0;

  for (const w of words) {
    const projected = charCount + w.text.length + (current.length > 0 ? 1 : 0);
    // Keep chunks punchy (3-4 words) for clean high-retention lower-third captions
    if (current.length >= 4 || (current.length >= 3 && projected > 24)) {
      chunks.push({
        words: current,
        start: current[0].start,
        end: current[current.length - 1].end,
      });
      current = [w];
      charCount = w.text.length;
    } else {
      current.push(w);
      charCount = projected;
    }
  }

  if (current.length > 0) {
    chunks.push({
      words: current,
      start: current[0].start,
      end: current[current.length - 1].end,
    });
  }

  for (let i = 0; i < chunks.length - 1; i++) {
    if (chunks[i + 1].start - chunks[i].end < 0.32) {
      chunks[i].end = chunks[i + 1].start;
    }
  }

  return chunks;
}

export const KineticCaptions: React.FC<KineticCaptionsProps> = ({
  wordTimings,
  scriptFallback,
  audioDuration,
  templateId = "modern_split",
  accentColor,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentTime = frame / fps;

  const chunks = useMemo(() => {
    const words =
      wordTimings && wordTimings.length > 0
        ? wordTimings
        : buildFallbackTimings(scriptFallback, audioDuration);
    return groupWordsIntoChunks(words);
  }, [wordTimings, scriptFallback, audioDuration]);

  // Hide captions cleanly during the 2-second CTA outro after voiceover ends
  if (currentTime > audioDuration + 0.08) return null;

  const activeIndex = chunks.findIndex(
    (c) => currentTime >= c.start - 0.04 && currentTime <= c.end + 0.08
  );

  if (activeIndex < 0) return null;
  const activeChunk = chunks[activeIndex];
  const chunkStartFrame = Math.floor(activeChunk.start * fps);

  const chunkPop = spring({
    frame: Math.max(0, frame - chunkStartFrame),
    fps,
    config: { damping: 14, stiffness: 250, mass: 0.55 },
  });

  let activeWordIdx = 0;
  for (let i = 0; i < activeChunk.words.length; i++) {
    if (currentTime >= activeChunk.words[i].start - 0.02) {
      activeWordIdx = i;
    }
  }

  const isLight = templateId === "paper_collage";
  const highlightBg =
    accentColor ||
    (templateId === "breaking_desk"
      ? COLORS.breakingRed
      : templateId === "finance_data"
      ? COLORS.financeGold
      : templateId === "paper_collage"
      ? COLORS.visaBlue
      : COLORS.amber);

  const highlightTextColor =
    templateId === "breaking_desk" || templateId === "paper_collage"
      ? COLORS.white
      : COLORS.obsidian;

  const pillBg = isLight
    ? "rgba(255, 255, 255, 0.96)"
    : templateId === "modern_split"
    ? "rgba(9, 13, 22, 0.88)"
    : "rgba(7, 7, 9, 0.88)";

  const pillBorder = isLight
    ? `2.5px solid ${COLORS.inkBlack}`
    : templateId === "finance_data"
    ? "2px solid rgba(212, 175, 55, 0.55)"
    : templateId === "breaking_desk"
    ? "2px solid rgba(229, 9, 20, 0.55)"
    : "2px solid rgba(20, 184, 166, 0.48)";

  const pillShadow = isLight
    ? "6px 6px 0px rgba(15, 23, 42, 0.92)"
    : "0 14px 36px rgba(0, 0, 0, 0.65)";

  return (
    <div
      style={{
        position: "absolute",
        left: 44,
        right: 132, // Strictly clears right-side Reels/Shorts action buttons
        top: 1152, // Lower-third safe zone, right above the compact Key Fact/Takeaway card
        height: 162,
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        zIndex: 36,
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          display: "inline-flex",
          flexWrap: "wrap",
          justifyContent: "center",
          alignItems: "center",
          gap: "6px 12px",
          padding: "16px 26px",
          borderRadius: isLight ? 18 : 24,
          background: pillBg,
          border: pillBorder,
          boxShadow: pillShadow,
          transform: `scale(${0.93 + chunkPop * 0.07})`,
          maxWidth: 904,
        }}
      >
        {activeChunk.words.map((w, idx) => {
          const isSpoken = idx === activeWordIdx;
          const isPast = idx < activeWordIdx;
          const wordStartFrame = Math.floor(w.start * fps);
          const wordPop = isSpoken
            ? spring({
                frame: Math.max(0, frame - wordStartFrame),
                fps,
                config: { damping: 9, stiffness: 320, mass: 0.45 },
              })
            : 0;
          const wordScale = isSpoken ? 1.0 + wordPop * 0.09 : 1.0;

          const baseTextColor = isLight
            ? isPast
              ? COLORS.inkBlack
              : "rgba(15, 23, 42, 0.72)"
            : isPast
            ? COLORS.white
            : "rgba(248, 250, 252, 0.76)";

          return (
            <span
              key={`${activeIndex}-${idx}`}
              style={{
                fontFamily: FONTS.body,
                fontWeight: 800,
                fontSize: 42,
                lineHeight: 1.12,
                padding: isSpoken ? "4px 14px" : "4px 5px",
                borderRadius: 12,
                background: isSpoken ? highlightBg : "transparent",
                color: isSpoken ? highlightTextColor : baseTextColor,
                transform: `scale(${wordScale})`,
                display: "inline-block",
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
