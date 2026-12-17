import React, { useMemo } from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS, WordTiming } from "../types";

interface KineticCaptionsProps {
  wordTimings: WordTiming[];
  scriptFallback: string;
  audioDuration: number;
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
    // Keep chunks punchy (3-4 words) so centered lower-third captions stay single-line & legible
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

  // Hide captions automatically during the 2-second CTA outro after voiceover ends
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

  // Strictly highlight a single currently spoken word at a time
  let activeWordIdx = 0;
  for (let i = 0; i < activeChunk.words.length; i++) {
    if (currentTime >= activeChunk.words[i].start - 0.02) {
      activeWordIdx = i;
    }
  }

  return (
    <div
      style={{
        position: "absolute",
        left: 44,
        right: 124, // Clears right 124px Shorts/Reels icons
        top: 688, // Positioned cleanly between Top Hero Box (y=676) and KEY FACT Card (y=842), ~1,100px above bottom!
        height: 142,
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        zIndex: 34,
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
          borderRadius: 24,
          background: "rgba(7, 12, 24, 0.95)",
          border: `2.5px solid rgba(20, 184, 166, 0.70)`,
          boxShadow: "0 14px 36px rgba(0, 0, 0, 0.65), 0 0 24px rgba(20, 184, 166, 0.24)",
          transform: `scale(${0.92 + chunkPop * 0.08})`,
          maxWidth: 912,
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
          const wordScale = isSpoken ? 1.0 + wordPop * 0.1 : 1.0;

          return (
            <span
              key={`${activeIndex}-${idx}`}
              style={{
                fontFamily: FONTS.body,
                fontWeight: 800,
                fontSize: 41,
                lineHeight: 1.12,
                padding: isSpoken ? "4px 14px" : "4px 5px",
                borderRadius: 14,
                background: isSpoken ? COLORS.amber : "transparent",
                color: isSpoken
                  ? COLORS.bgNavy
                  : isPast
                  ? COLORS.white
                  : "rgba(248, 250, 252, 0.78)",
                boxShadow: isSpoken ? `0 0 20px ${COLORS.amberGlow}` : "none",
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
