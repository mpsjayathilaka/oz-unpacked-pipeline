import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { CharacterMood, COLORS, FONTS } from "../types";

interface HostCommentaryStripProps {
  mood: CharacterMood;
  isSpeaking: boolean;
  reactionText: string;
  tags: string[];
  sceneKey: number;
}

export const HostCommentaryStrip: React.FC<HostCommentaryStripProps> = ({
  mood,
  isSpeaking,
  reactionText,
  tags,
  sceneKey,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 12, stiffness: 140, mass: 0.8 },
  });

  const bubblePop = spring({
    frame: Math.max(0, (frame - sceneKey * 2) % 9999),
    fps,
    config: { damping: 10, stiffness: 210 },
  });

  const bobY = Math.sin(frame / 7.5) * (isSpeaking ? 4.5 : 2.0);
  const headTilt =
    mood === "thinking"
      ? -6 + Math.sin(frame / 14) * 2
      : mood === "shocked"
      ? Math.sin(frame / 4) * 2.4
      : Math.sin(frame / 11) * (isSpeaking ? 3.2 : 1.4);

  // Natural blinking every ~3.1s
  const blinkCycle = frame % 94;
  const isBlinking = mood !== "shocked" && blinkCycle >= 89 && blinkCycle <= 92;

  // Lip-synced mouth movement
  const mouthOpen = isSpeaking ? 0.35 + 0.65 * Math.abs(Math.sin(frame * 0.72)) : 0;
  const gestureWave = Math.sin(frame / 6.5) * (isSpeaking ? 9 : 3);
  const sparkPulse = 0.72 + 0.28 * Math.sin(frame / 5);

  const moodAccent =
    mood === "shocked"
      ? COLORS.coral
      : mood === "happy"
      ? COLORS.amber
      : mood === "thinking"
      ? COLORS.sky
      : COLORS.tealBright;

  const displayTags = (tags && tags.length > 0 ? tags : ["AUS NEWS", "UNPACKED"]).slice(0, 3);

  return (
    <div
      style={{
        position: "absolute",
        left: 44,
        right: 124, // Clears right 124px Shorts/Reels action icons
        top: 1156, // Sits tightly below KEY FACT card (1138) and ends at 1430 -> leaves 490px clear at bottom!
        height: 274,
        borderRadius: 26,
        padding: "12px 22px 12px 14px",
        background:
          "linear-gradient(135deg, rgba(15, 23, 42, 0.95) 0%, rgba(30, 41, 59, 0.88) 100%)",
        border: `2.5px solid ${moodAccent}88`,
        boxShadow: `0 16px 38px rgba(0, 0, 0, 0.52), 0 0 22px ${moodAccent}22`,
        display: "flex",
        alignItems: "center",
        gap: 18,
        transform: `translateY(${interpolate(enter, [0, 1], [50, 0])}px)`,
        opacity: enter,
        zIndex: 30,
        pointerEvents: "none",
      }}
    >
      {/* LEFT: Expressive 2D Host "Sam" */}
      <div
        style={{
          width: 222,
          height: 236,
          flexShrink: 0,
          transform: `translateY(${bobY}px)`,
        }}
      >
        <svg width="222" height="236" viewBox="0 0 268 280" fill="none">
          <defs>
            <radialGradient id="sam-aura-lg" cx="50%" cy="52%" r="50%">
              <stop offset="0%" stopColor={moodAccent} stopOpacity="0.38" />
              <stop offset="100%" stopColor={moodAccent} stopOpacity="0" />
            </radialGradient>
            <linearGradient id="sam-jacket-lg" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#14B8A6" />
              <stop offset="100%" stopColor="#0F766E" />
            </linearGradient>
            <linearGradient id="sam-skin-lg" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#F6C8A5" />
              <stop offset="100%" stopColor="#E7AE84" />
            </linearGradient>
          </defs>

          <circle cx="134" cy="146" r="118" fill="url(#sam-aura-lg)" />
          <circle
            cx="134"
            cy="154"
            r="104"
            fill="rgba(9, 15, 30, 0.84)"
            stroke={moodAccent}
            strokeWidth="4.5"
            strokeDasharray={mood === "thinking" ? "11 7" : undefined}
          />

          {/* Mood Sparks */}
          {mood === "shocked" && (
            <g opacity={sparkPulse} transform={`translate(0, ${Math.sin(frame / 4) * 3})`}>
              <path d="M36 48 L50 64" stroke={COLORS.amber} strokeWidth="6" strokeLinecap="round" />
              <circle cx="222" cy="78" r="20" fill={COLORS.coral} />
              <text x="222" y="86" textAnchor="middle" fill={COLORS.white} fontSize="26" fontWeight="900" fontFamily={FONTS.display}>!</text>
            </g>
          )}
          {mood === "thinking" && (
            <g opacity={sparkPulse} transform={`translate(0, ${Math.sin(frame / 9) * 4})`}>
              <circle cx="204" cy="84" r="5" fill={COLORS.sky} />
              <circle cx="216" cy="68" r="8" fill={COLORS.sky} />
              <circle cx="228" cy="42" r="20" fill={COLORS.surfaceSlate} stroke={COLORS.sky} strokeWidth="3.5" />
              <text x="228" y="50" textAnchor="middle" fill={COLORS.amberBright} fontSize="25" fontWeight="800" fontFamily={FONTS.display}>?</text>
            </g>
          )}
          {mood === "happy" && (
            <g opacity={sparkPulse} transform={`translate(0, ${Math.sin(frame / 8) * 4})`}>
              <path d="M40 58 L44 44 L48 58 L62 62 L48 66 L44 80 L40 66 L26 62 Z" fill={COLORS.amberBright} />
              <path d="M214 44 L217 34 L220 44 L230 47 L220 50 L217 60 L214 50 L204 47 Z" fill={COLORS.tealBright} />
            </g>
          )}

          <clipPath id="sam-bust-lg-clip">
            <circle cx="134" cy="154" r="101" />
          </clipPath>

          <g clipPath="url(#sam-bust-lg-clip)">
            <path d="M46 270 C50 206 82 184 134 184 C186 184 218 206 222 270 Z" fill="url(#sam-jacket-lg)" />
            <path d="M108 186 L134 234 L160 186 Z" fill={COLORS.bgNavy} />
            <path d="M100 188 L124 232 L112 236 L90 196 Z" fill="#2DD4BF" opacity="0.6" />
            <path d="M168 188 L144 232 L156 236 L178 196 Z" fill="#2DD4BF" opacity="0.6" />
            <circle cx="158" cy="220" r="6.5" fill={COLORS.bgDeep} stroke={COLORS.amber} strokeWidth="2.2" />
            <circle cx="158" cy="220" r="2.4" fill={COLORS.amberBright} />
            <rect x="120" y="156" width="28" height="36" rx="12" fill="#DCA176" />
          </g>

          {/* Animated Head */}
          <g transform={`rotate(${headTilt}, 134, 140)`}>
            <circle cx="84" cy="116" r="12" fill="#E3A87D" />
            <circle cx="184" cy="116" r="12" fill="#E3A87D" />
            <rect x="86" y="60" width="96" height="110" rx="46" fill="url(#sam-skin-lg)" />
            <ellipse cx="105" cy="128" rx="9" ry="5" fill="#F43F5E" opacity="0.16" />
            <ellipse cx="163" cy="128" rx="9" ry="5" fill="#F43F5E" opacity="0.16" />

            <path
              d="M83 104 C80 58 106 42 138 44 C168 45 188 60 185 102 C178 84 168 75 150 74 C132 73 114 82 99 78 C93 86 89 94 83 104 Z"
              fill="#1E293B"
            />
            <path d="M109 51 C126 40 152 41 166 53" stroke="#334155" strokeWidth="4" strokeLinecap="round" />

            {/* Eyebrows */}
            {mood === "shocked" ? (
              <g stroke="#1E293B" strokeWidth="4.8" strokeLinecap="round">
                <path d="M104 92 Q116 82 126 90" fill="none" />
                <path d="M142 90 Q152 82 164 92" fill="none" />
              </g>
            ) : mood === "thinking" ? (
              <g stroke="#1E293B" strokeWidth="4.8" strokeLinecap="round">
                <path d="M104 100 L126 98" />
                <path d="M142 93 Q154 88 164 96" fill="none" />
              </g>
            ) : (
              <g stroke="#1E293B" strokeWidth="4.4" strokeLinecap="round">
                <path d="M105 96 Q116 90 126 96" fill="none" />
                <path d="M142 96 Q152 90 163 96" fill="none" />
              </g>
            )}

            {/* Eyes */}
            {isBlinking ? (
              <g stroke="#0F172A" strokeWidth="4" strokeLinecap="round">
                <path d="M108 112 Q116 116 124 112" fill="none" />
                <path d="M144 112 Q152 116 160 112" fill="none" />
              </g>
            ) : mood === "happy" ? (
              <g stroke="#0F172A" strokeWidth="4.2" strokeLinecap="round">
                <path d="M108 114 Q116 105 125 114" fill="none" />
                <path d="M143 114 Q152 105 160 114" fill="none" />
              </g>
            ) : mood === "shocked" ? (
              <g>
                <circle cx="116" cy="112" r="10" fill={COLORS.white} stroke="#0F172A" strokeWidth="2.8" />
                <circle cx="152" cy="112" r="10" fill={COLORS.white} stroke="#0F172A" strokeWidth="2.8" />
                <circle cx="116" cy="112" r="4.5" fill="#0F172A" />
                <circle cx="152" cy="112" r="4.5" fill="#0F172A" />
                <circle cx="118" cy="110" r="1.8" fill={COLORS.white} />
                <circle cx="154" cy="110" r="1.8" fill={COLORS.white} />
              </g>
            ) : (
              <g>
                <circle cx="116" cy="112" r="7" fill="#0F172A" />
                <circle cx="152" cy="112" r="7" fill="#0F172A" />
                <circle cx="118" cy="109.5" r="2.4" fill={COLORS.white} />
                <circle cx="154" cy="109.5" r="2.4" fill={COLORS.white} />
              </g>
            )}

            {/* Nose */}
            <path d="M134 114 L131 127 Q134 130 138 127" stroke="#C88B61" strokeWidth="3" strokeLinecap="round" fill="none" />

            {/* Mouth */}
            {mood === "shocked" ? (
              <ellipse cx="134" cy="146" rx={9 + mouthOpen * 3} ry={10 + mouthOpen * 4} fill="#7F1D1D" stroke="#0F172A" strokeWidth="2.6" />
            ) : isSpeaking && mouthOpen > 0.25 ? (
              <g>
                <path
                  d={`M119 142 Q134 ${145 + mouthOpen * 19} 149 142 Q134 ${141 - mouthOpen * 2} 119 142 Z`}
                  fill="#7F1D1D"
                  stroke="#0F172A"
                  strokeWidth="2.4"
                />
                <path d="M123 143 H145" stroke={COLORS.white} strokeWidth="3" strokeLinecap="round" />
              </g>
            ) : mood === "thinking" ? (
              <path d="M125 145 Q134 142 144 145" stroke="#0F172A" strokeWidth="3.8" strokeLinecap="round" fill="none" />
            ) : (
              <path
                d={mood === "happy" ? "M118 140 Q134 157 150 140" : "M121 142 Q134 151 147 142"}
                stroke="#0F172A"
                strokeWidth="3.8"
                strokeLinecap="round"
                fill="none"
              />
            )}
          </g>

          {/* Friendly Hand Poses */}
          {mood === "thinking" && (
            <g transform={`translate(0, ${Math.sin(frame / 12) * 2})`}>
              <circle cx="114" cy="168" r="15" fill="#F2BE96" stroke="#C88B61" strokeWidth="2" />
              <rect x="110" y="154" width="8.5" height="14" rx="4" fill="#F2BE96" />
            </g>
          )}
          {mood === "explaining" && (
            <g transform={`translate(${gestureWave * 0.4}, ${-Math.abs(gestureWave) * 0.45}) rotate(18, 206, 186)`}>
              <rect x="192" y="170" width="26" height="24" rx="10" fill="#F2BE96" stroke="#C88B61" strokeWidth="2" />
              <rect x="194" y="158" width="6.5" height="16" rx="3.2" fill="#F2BE96" stroke="#C88B61" strokeWidth="1.4" />
              <rect x="201.5" y="156" width="6.5" height="18" rx="3.2" fill="#F2BE96" stroke="#C88B61" strokeWidth="1.4" />
              <rect x="209" y="159" width="6.5" height="15" rx="3.2" fill="#F2BE96" stroke="#C88B61" strokeWidth="1.4" />
            </g>
          )}
          {mood === "happy" && (
            <g transform={`translate(0, ${-Math.abs(gestureWave) * 0.55}) rotate(-12, 204, 184)`}>
              <rect x="190" y="176" width="26" height="20" rx="8" fill="#F2BE96" stroke="#C88B61" strokeWidth="2" />
              <rect x="195" y="160" width="9" height="20" rx="4.5" fill="#F2BE96" stroke="#C88B61" strokeWidth="1.8" />
            </g>
          )}

          {/* Nametag Pill */}
          <g transform="translate(76, 240)">
            <rect width="116" height="32" rx="16" fill={COLORS.bgNavy} stroke={moodAccent} strokeWidth="2.8" />
            <circle cx="20" cy="16" r="5" fill={isSpeaking ? COLORS.amber : COLORS.tealBright} />
            <text x="68" y="21.5" textAnchor="middle" fill={COLORS.white} fontSize="16" fontWeight="800" fontFamily={FONTS.display} letterSpacing="0.08em">
              SAM
            </text>
          </g>
        </svg>
      </div>

      {/* RIGHT: Speech Bubble + Voice-Reactive Audio Waveform + Single Topic Context Chips Row */}
      <div
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          height: 222,
        }}
      >
        {/* Row 1: Comic Speech Bubble Pointing Toward Sam */}
        <div
          style={{
            position: "relative",
            alignSelf: "flex-start",
            padding: "12px 24px",
            borderRadius: 22,
            background: COLORS.white,
            border: `3px solid ${moodAccent}`,
            boxShadow: `0 10px 26px rgba(0, 0, 0, 0.42), 0 0 20px ${moodAccent}44`,
            transform: `scale(${0.9 + Math.min(1, bubblePop) * 0.1})`,
            transformOrigin: "left center",
          }}
        >
          {/* Speech bubble left pointer triangle */}
          <div
            style={{
              position: "absolute",
              left: -14,
              top: "50%",
              transform: "translateY(-50%)",
              width: 0,
              height: 0,
              borderTop: "10px solid transparent",
              borderBottom: "10px solid transparent",
              borderRight: `14px solid ${moodAccent}`,
            }}
          />
          <div
            style={{
              fontFamily: FONTS.display,
              fontWeight: 800,
              fontSize: 31,
              color: COLORS.bgNavy,
              lineHeight: 1.08,
            }}
          >
            “{reactionText}”
          </div>
        </div>

        {/* Row 2: Live Voice-Reactive Audio Waveform Cluster */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            padding: "10px 16px",
            borderRadius: 16,
            background: "rgba(9, 15, 30, 0.72)",
            border: `1.5px solid ${COLORS.borderSlate}`,
          }}
        >
          <div
            style={{
              fontFamily: FONTS.display,
              fontWeight: 800,
              fontSize: 16,
              color: isSpeaking ? COLORS.amberBright : COLORS.tealBright,
              letterSpacing: "0.08em",
              flexShrink: 0,
            }}
          >
            {isSpeaking ? "● LIVE AUDIO" : "● OZ UNPACKED"}
          </div>

          <div
            style={{
              flex: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              height: 38,
              gap: 5,
            }}
          >
            {Array.from({ length: 20 }).map((_, i) => {
              const wave = isSpeaking
                ? 0.22 +
                  0.78 *
                    Math.abs(
                      Math.sin(frame * 0.42 + i * 0.65) *
                        Math.cos(frame * 0.21 + i * 0.35)
                    )
                : 0.18 + 0.12 * Math.abs(Math.sin(frame * 0.12 + i * 0.5));
              const barH = Math.max(7, Math.round(wave * 36));
              return (
                <div
                  key={i}
                  style={{
                    flex: 1,
                    height: barH,
                    borderRadius: 999,
                    background:
                      i % 3 === 0
                        ? COLORS.amber
                        : i % 2 === 0
                        ? COLORS.tealBright
                        : COLORS.sky,
                    opacity: isSpeaking ? 0.95 : 0.55,
                  }}
                />
              );
            })}
          </div>
        </div>

        {/* Row 3: Single Topic Context Ticker Chips (no duplicate hashtags on hero image) */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "nowrap", overflow: "hidden" }}>
          <span
            style={{
              fontFamily: FONTS.display,
              fontWeight: 800,
              fontSize: 15,
              color: COLORS.muted,
              letterSpacing: "0.08em",
              flexShrink: 0,
            }}
          >
            TOPICS:
          </span>
          {displayTags.map((tag, idx) => (
            <div
              key={tag}
              style={{
                padding: "6px 13px",
                borderRadius: 999,
                background: idx === 0 ? `${COLORS.teal}2A` : "rgba(15, 23, 42, 0.85)",
                border: `1.5px solid ${idx === 0 ? COLORS.tealBright : COLORS.borderSlate}`,
                fontFamily: FONTS.display,
                fontWeight: 700,
                fontSize: 17,
                color: idx === 0 ? COLORS.tealBright : COLORS.white,
                whiteSpace: "nowrap",
              }}
            >
              {tag}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
