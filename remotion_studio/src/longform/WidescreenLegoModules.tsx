import React from "react";
import {
  AbsoluteFill,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { CompactSamBadge } from "../storyboard/CompactSamBadge";
import { getGlassCardSurface, GlassSpecularSweep } from "./AdvancedModules";
import { SamRig } from "./SamRig";
import {
  ScenePalette,
  StoryboardScene,
  STYLE_GUIDE,
} from "../storyboard/types";
import { VisualMode } from "../types";

export interface WidescreenModuleProps {
  scene: StoryboardScene;
  palette: ScenePalette;
  isSpeaking: boolean;
  mediaPhotoFile?: string;
  visualMode?: VisualMode;
  ctaQuestionFallback: string;
  topicTitle: string;
}

/** Airy 16:9 safe stage: below top broadcast header (120px) and above lower-third captions (138px). */
const STAGE_16X9: React.CSSProperties = {
  position: "absolute",
  top: 120,
  left: 84,
  right: 84,
  bottom: 138,
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
};

function parseNumericToken(raw: string): {
  prefix: string;
  target: number;
  decimals: number;
  suffix: string;
} | null {
  const clean = String(raw || "").trim();
  const match = clean.match(/^([^0-9-]*)(-?\d[\d,]*(?:\.\d+)?)(.*)$/);
  if (!match) return null;
  const numStr = match[2].replace(/,/g, "");
  const target = Number(numStr);
  if (!Number.isFinite(target)) return null;
  const decimals = numStr.includes(".") ? Math.min(2, numStr.split(".")[1].length) : 0;
  return { prefix: match[1] || "", target, decimals, suffix: match[3] || "" };
}

/** Shared widescreen eyebrow badge. */
const EyebrowPill: React.FC<{ label: string; palette: ScenePalette }> = ({
  label,
  palette,
}) => (
  <div
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 10,
      padding: "8px 20px",
      borderRadius: 999,
      background: palette.accentSoft,
      border: `1.5px solid ${palette.accent}`,
      marginBottom: 16,
    }}
  >
    <div
      style={{
        width: 9,
        height: 9,
        borderRadius: "50%",
        background: palette.accent,
      }}
    />
    <span
      style={{
        fontFamily: STYLE_GUIDE.fontHeading,
        fontWeight: 800,
        fontSize: 18,
        letterSpacing: "0.11em",
        color: palette.accent,
        textTransform: "uppercase",
      }}
    >
      {label}
    </span>
  </div>
);

/** Expressive side-stage Sam card with reaction speech bubble (gives personality without clutter). */
const WidescreenSamPresenter: React.FC<{
  scene: StoryboardScene;
  palette: ScenePalette;
  isSpeaking: boolean;
  size?: number;
}> = ({ scene, palette, isSpeaking, size = 128 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 13, stiffness: 190, mass: 0.65 },
  });
  const note = scene.on_screen_data.sam_note || "";

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 20,
        padding: "16px 26px 16px 18px",
        borderRadius: 24,
        background: palette.cardBg,
        border: `2px solid ${palette.cardBorder}`,
        boxShadow: palette.cardShadow,
        transform: `translateY(${(1 - pop) * 18}px)`,
        opacity: pop,
        maxWidth: 580,
      }}
    >
      <CompactSamBadge
        pose={scene.sam_pose}
        isSpeaking={isSpeaking}
        palette={palette}
        size={size}
      />
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 800,
            fontSize: 15,
            letterSpacing: "0.12em",
            color: palette.accent,
            textTransform: "uppercase",
            marginBottom: 6,
          }}
        >
          SAM • HOST NOTE
        </div>
        <div
          style={{
            fontFamily: STYLE_GUIDE.fontBody,
            fontWeight: 600,
            fontSize: 25,
            lineHeight: 1.25,
            color: palette.textPrimary,
          }}
        >
          {note ? `“${note}”` : "Let's unpack the numbers."}
        </div>
      </div>
    </div>
  );
};

/** Full-width widescreen scene header with compact Sam companion tucked cleanly on the right. */
const FullStageHeader: React.FC<{
  eyebrow: string;
  headline: string;
  subtitle?: string;
  scene: StoryboardScene;
  palette: ScenePalette;
  isSpeaking: boolean;
}> = ({ eyebrow, headline, subtitle, scene, palette, isSpeaking }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 185, mass: 0.7 },
  });

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 36,
        marginBottom: 34,
        transform: `translateY(${(1 - enter) * 18}px)`,
        opacity: enter,
        flexShrink: 0,
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <EyebrowPill label={eyebrow} palette={palette} />
        <div
          style={{
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 800,
            fontSize: 58,
            lineHeight: 1.06,
            letterSpacing: "-0.02em",
            color: palette.textPrimary,
          }}
        >
          {headline}
        </div>
        {subtitle && (
          <div
            style={{
              marginTop: 12,
              fontFamily: STYLE_GUIDE.fontBody,
              fontWeight: 500,
              fontSize: 26,
              lineHeight: 1.32,
              color: palette.textSecondary,
              maxWidth: 1120,
            }}
          >
            {subtitle}
          </div>
        )}
      </div>

      <WidescreenSamPresenter
        scene={scene}
        palette={palette}
        isSpeaking={isSpeaking}
        size={110}
      />
    </div>
  );
};

// ============================================================================
// 16:9 BLOCK 1: HookGate16x9 (2-Column Headline + Sam Reaction | Animated Scoreboard)
// ============================================================================
export const HookGate16x9: React.FC<WidescreenModuleProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;

  const leftEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 180, mass: 0.7 },
  });
  const vaultSlam = spring({
    frame: Math.max(0, frame - 6),
    fps,
    config: { damping: 12, stiffness: 200, mass: 0.75 },
  });
  const shiftSpring = spring({
    frame: Math.max(0, frame - 18),
    fps,
    config: { damping: 13, stiffness: 140, mass: 0.8 },
  });

  const primaryRaw = osd.primary_stat || osd.items?.[0]?.value || "";
  const secondaryRaw =
    osd.secondary_stat || (osd.items && osd.items.length > 1 ? osd.items[1].value : "");
  const parsedPrimary = parseNumericToken(primaryRaw);
  const displayPrimary = parsedPrimary
    ? `${parsedPrimary.prefix}${(parsedPrimary.target * shiftSpring).toLocaleString("en-AU", {
        minimumFractionDigits: parsedPrimary.decimals,
        maximumFractionDigits: parsedPrimary.decimals,
      })}${parsedPrimary.suffix}`
    : primaryRaw || "KEY SHIFT";

  const hasShift = Boolean(secondaryRaw && primaryRaw && secondaryRaw !== primaryRaw);

  return (
    <div style={STAGE_16X9}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 56,
          height: "100%",
        }}
      >
        {/* Left Editorial Column (47%) */}
        <div
          style={{
            flex: "0 0 47%",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: 28,
            transform: `translateX(${(1 - leftEnter) * -32}px)`,
            opacity: leftEnter,
          }}
        >
          <div>
            <EyebrowPill label={scene.chapter_label || "THE BIG SHIFT"} palette={palette} />
            <div
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 66,
                lineHeight: 1.05,
                letterSpacing: "-0.02em",
                color: palette.textPrimary,
              }}
            >
              {osd.headline}
            </div>
            {osd.subtitle && (
              <div
                style={{
                  marginTop: 18,
                  fontFamily: STYLE_GUIDE.fontBody,
                  fontWeight: 500,
                  fontSize: 28,
                  lineHeight: 1.38,
                  color: palette.textSecondary,
                }}
              >
                {osd.subtitle}
              </div>
            )}
          </div>

          <WidescreenSamPresenter
            scene={scene}
            palette={palette}
            isSpeaking={isSpeaking}
            size={128}
          />
        </div>

        {/* Right Hero Scoreboard / Threshold Shift Vault (50%) */}
        <div
          style={{
            flex: 1,
            borderRadius: 34,
            background: palette.cardBg,
            border: `2.5px solid ${palette.accent}`,
            boxShadow: palette.cardShadow,
            padding: "52px 46px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: 36,
            position: "relative",
            overflow: "hidden",
            transform: `scale(${0.92 + vaultSlam * 0.08})`,
            opacity: vaultSlam,
            minHeight: 540,
          }}
        >
          {/* Top Kinetic Sweep Accent Bar */}
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              height: 9,
              width: `${shiftSpring * 100}%`,
              background: palette.accent,
            }}
          />

          {hasShift ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 24,
              }}
            >
              {/* Baseline / Minimum Stat */}
              <div style={{ flex: 1, textAlign: "center" }}>
                <div
                  style={{
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 19,
                    letterSpacing: "0.1em",
                    color: palette.textSecondary,
                    textTransform: "uppercase",
                    marginBottom: 14,
                  }}
                >
                  ON PAPER / MINIMUM
                </div>
                <div
                  style={{
                    position: "relative",
                    display: "inline-block",
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: secondaryRaw.length > 8 ? 58 : 76,
                    color: palette.textSecondary,
                    opacity: interpolate(shiftSpring, [0, 1], [1, 0.55]),
                  }}
                >
                  {secondaryRaw}
                  <div
                    style={{
                      position: "absolute",
                      left: -8,
                      top: "50%",
                      height: 8,
                      width: `${shiftSpring * 108}%`,
                      background: STYLE_GUIDE.coral,
                      borderRadius: 999,
                      transform: "rotate(-6deg)",
                    }}
                  />
                </div>
              </div>

              {/* Animated Arrow */}
              <div
                style={{
                  width: 78,
                  height: 78,
                  borderRadius: "50%",
                  background: palette.accentSoft,
                  border: `2.5px solid ${palette.accent}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  transform: `scale(${0.78 + shiftSpring * 0.22})`,
                  flexShrink: 0,
                }}
              >
                <span
                  style={{
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 40,
                    color: palette.accent,
                  }}
                >
                  →
                </span>
              </div>

              {/* Confirmed / Reality Stat */}
              <div style={{ flex: 1.25, textAlign: "center" }}>
                <div
                  style={{
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 19,
                    letterSpacing: "0.1em",
                    color: palette.accent,
                    textTransform: "uppercase",
                    marginBottom: 14,
                  }}
                >
                  REALITY / TARGET
                </div>
                <div
                  style={{
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: displayPrimary.length > 7 ? 72 : 102,
                    color: palette.accent,
                    lineHeight: 0.98,
                  }}
                >
                  {displayPrimary}
                </div>
              </div>
            </div>
          ) : (
            <div style={{ textAlign: "center" }}>
              <div
                style={{
                  fontFamily: STYLE_GUIDE.fontHeading,
                  fontWeight: 800,
                  fontSize: displayPrimary.length > 8 ? 82 : 118,
                  color: palette.accent,
                  lineHeight: 0.98,
                  marginBottom: 16,
                }}
              >
                {displayPrimary}
              </div>
              <div
                style={{
                  fontFamily: STYLE_GUIDE.fontBody,
                  fontWeight: 600,
                  fontSize: 28,
                  color: palette.textPrimary,
                }}
              >
                {osd.items?.[0]?.label || osd.subtitle || osd.headline}
              </div>
            </div>
          )}

          {/* Optional Supporting Fact Chips */}
          {osd.items && osd.items.length > 0 && (
            <div
              style={{
                paddingTop: 28,
                borderTop: `1.5px solid ${palette.cardBorder}`,
                display: "grid",
                gridTemplateColumns: `repeat(${Math.min(3, osd.items.length)}, 1fr)`,
                gap: 18,
              }}
            >
              {osd.items.slice(0, 3).map((item, idx) => {
                const chipPop = spring({
                  frame: Math.max(0, frame - 16 - idx * 7),
                  fps,
                  config: { damping: 14, stiffness: 195 },
                });
                return (
                  <div
                    key={idx}
                    style={{
                      padding: "18px 20px",
                      borderRadius: 20,
                      background: item.highlight ? palette.accentSoft : palette.bgSubtle,
                      border: `1.5px solid ${item.highlight ? palette.accent : palette.cardBorder}`,
                      transform: `translateY(${(1 - chipPop) * 14}px)`,
                      opacity: chipPop,
                    }}
                  >
                    <div
                      style={{
                        fontFamily: STYLE_GUIDE.fontHeading,
                        fontWeight: 800,
                        fontSize: 28,
                        color: item.highlight ? palette.accent : palette.textPrimary,
                        marginBottom: 6,
                      }}
                    >
                      {item.value}
                    </div>
                    <div
                      style={{
                        fontFamily: STYLE_GUIDE.fontBody,
                        fontWeight: 600,
                        fontSize: 19,
                        color: palette.textSecondary,
                        lineHeight: 1.25,
                      }}
                    >
                      {item.label}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 16:9 BLOCK 2: LeaderboardMeter16x9 (Wide Threshold Cutoff vs Competitive Zone)
// ============================================================================
export const LeaderboardMeter16x9: React.FC<WidescreenModuleProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;
  const items = (osd.items || []).slice(0, 4);

  const numericVals = items.map((i) => Number(i.numeric) || 0).filter((n) => n > 0);
  const thresholdVal =
    Number(osd.threshold_value) || (numericVals.length ? Math.min(...numericVals) : 65);
  const maxVal = Math.max(thresholdVal * 1.45, ...numericVals, 100);
  const thresholdPct = Math.min(78, Math.max(24, (thresholdVal / maxVal) * 100));

  const sweep = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 14, stiffness: 105, mass: 0.8 },
  });

  return (
    <div style={STAGE_16X9}>
      <FullStageHeader
        eyebrow={scene.chapter_label || "THRESHOLD METER"}
        headline={osd.headline}
        subtitle={osd.subtitle}
        scene={scene}
        palette={palette}
        isSpeaking={isSpeaking}
      />

      <div
        style={{
          flex: 1,
          borderRadius: 32,
          background: palette.cardBg,
          border: `2.5px solid ${palette.cardBorder}`,
          boxShadow: palette.cardShadow,
          padding: "38px 48px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
        }}
      >
        {/* Zone Legend */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 22,
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 800,
            fontSize: 20,
            letterSpacing: "0.08em",
          }}
        >
          <span style={{ color: STYLE_GUIDE.coral }}>● ELIGIBLE / MINIMUM CUTOFF ZONE</span>
          <span style={{ color: STYLE_GUIDE.mint }}>● INVITATION / COMPETITIVE ZONE</span>
        </div>

        {/* Wide Horizontal Threshold Meter with Vertical Cutoff Line */}
        <div style={{ position: "relative", paddingTop: 46, paddingBottom: 14 }}>
          {/* Subtle Green Competitive Zone Shaded Backdrop */}
          <div
            style={{
              position: "absolute",
              left: `${thresholdPct}%`,
              right: 0,
              top: 38,
              bottom: 0,
              background: palette.isLight
                ? "rgba(16, 185, 129, 0.08)"
                : "rgba(16, 185, 129, 0.11)",
              borderRadius: "0 18px 18px 0",
            }}
          />

          {/* Vertical Dashed Cutoff Line */}
          <div
            style={{
              position: "absolute",
              left: `${thresholdPct}%`,
              top: 12,
              bottom: 0,
              width: 4,
              borderLeft: `4px dashed ${STYLE_GUIDE.amber}`,
              zIndex: 12,
            }}
          />

          {/* Top Cutoff Pill */}
          <div
            style={{
              position: "absolute",
              left: `${thresholdPct}%`,
              top: -6,
              transform: "translateX(-50%)",
              padding: "7px 20px",
              borderRadius: 999,
              background: STYLE_GUIDE.amber,
              color: STYLE_GUIDE.navy,
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 18,
              whiteSpace: "nowrap",
              zIndex: 15,
              boxShadow: "0 8px 20px rgba(245, 158, 11, 0.35)",
            }}
          >
            {osd.threshold_label || "CUTOFF"} ({thresholdVal})
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: items.length <= 3 ? 34 : 24,
              position: "relative",
              zIndex: 8,
            }}
          >
            {items.map((item, idx) => {
              const val =
                item.numeric > 0 ? item.numeric : idx === 0 ? thresholdVal : maxVal * 0.82;
              const barPct = Math.min(100, Math.max(16, (val / maxVal) * 100)) * sweep;
              const isCompetitive = val > thresholdVal;
              const barColor = isCompetitive ? STYLE_GUIDE.mint : STYLE_GUIDE.coral;
              return (
                <div key={idx}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "baseline",
                      marginBottom: 10,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
                      <span
                        style={{
                          fontFamily: STYLE_GUIDE.fontHeading,
                          fontWeight: 800,
                          fontSize: 27,
                          color: palette.textPrimary,
                        }}
                      >
                        {item.label}
                      </span>
                      {item.subtext && (
                        <span
                          style={{
                            fontFamily: STYLE_GUIDE.fontBody,
                            fontWeight: 500,
                            fontSize: 21,
                            color: palette.textSecondary,
                          }}
                        >
                          — {item.subtext}
                        </span>
                      )}
                    </div>
                    <span
                      style={{
                        fontFamily: STYLE_GUIDE.fontHeading,
                        fontWeight: 800,
                        fontSize: 32,
                        color: barColor,
                      }}
                    >
                      {item.value || `${val}`}
                    </span>
                  </div>
                  <div
                    style={{
                      height: items.length <= 3 ? 46 : 36,
                      borderRadius: 14,
                      background: palette.isLight
                        ? "rgba(15, 23, 42, 0.08)"
                        : "rgba(248, 250, 252, 0.10)",
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: `${barPct}%`,
                        height: "100%",
                        borderRadius: 14,
                        background: barColor,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 16:9 BLOCK 3: ComparisonBars16x9 (2-Column Editorial + Sam | Wide Pillar Bars)
// ============================================================================
export const ComparisonBars16x9: React.FC<WidescreenModuleProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;
  const items = (osd.items || []).slice(0, 4);
  const maxNumeric = Math.max(1, ...items.map((it) => Number(it.numeric) || 0));
  const totalNumeric = items.reduce((a, b) => a + Math.max(0, Number(b.numeric) || 0), 0);

  const leftEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 175 },
  });
  const secondaryBar = palette.isLight ? "#334155" : "#64748B";

  return (
    <div style={STAGE_16X9}>
      <div
        style={{
          display: "flex",
          alignItems: "stretch",
          gap: 48,
          height: "100%",
        }}
      >
        {/* Left Editorial Column (38%) */}
        <div
          style={{
            flex: "0 0 38%",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            transform: `translateX(${(1 - leftEnter) * -28}px)`,
            opacity: leftEnter,
          }}
        >
          <div>
            <EyebrowPill label={scene.chapter_label || "BY THE NUMBERS"} palette={palette} />
            <div
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 58,
                lineHeight: 1.06,
                letterSpacing: "-0.02em",
                color: palette.textPrimary,
              }}
            >
              {osd.headline}
            </div>
            {osd.subtitle && (
              <div
                style={{
                  marginTop: 16,
                  fontFamily: STYLE_GUIDE.fontBody,
                  fontWeight: 500,
                  fontSize: 25,
                  lineHeight: 1.38,
                  color: palette.textSecondary,
                }}
              >
                {osd.subtitle}
              </div>
            )}

            {osd.primary_stat && (
              <div
                style={{
                  marginTop: 26,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 16,
                  padding: "16px 26px",
                  borderRadius: 20,
                  background: palette.accentSoft,
                  border: `2px solid ${palette.accent}`,
                }}
              >
                <span
                  style={{
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 44,
                    color: palette.accent,
                  }}
                >
                  {osd.primary_stat}
                </span>
                <span
                  style={{
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 17,
                    letterSpacing: "0.08em",
                    color: palette.textSecondary,
                    textTransform: "uppercase",
                  }}
                >
                  TOP PILLAR
                </span>
              </div>
            )}
          </div>

          <WidescreenSamPresenter
            scene={scene}
            palette={palette}
            isSpeaking={isSpeaking}
            size={114}
          />
        </div>

        {/* Right Wide Animated Bar Chart Card (62%) */}
        <div
          style={{
            flex: 1,
            borderRadius: 32,
            background: palette.cardBg,
            border: `2.5px solid ${palette.cardBorder}`,
            boxShadow: palette.cardShadow,
            padding: "42px 44px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              gap: items.length <= 3 ? 38 : 26,
            }}
          >
            {items.map((item, idx) => {
              const barSpring = spring({
                frame: Math.max(0, frame - 6 - idx * 8),
                fps,
                config: { damping: 14, stiffness: 120, mass: 0.75 },
              });
              const rawRatio =
                item.numeric > 0
                  ? item.numeric / maxNumeric
                  : Math.max(0.32, 0.92 - idx * 0.18);
              const pct = Math.max(18, Math.min(100, rawRatio * 100)) * barSpring;

              return (
                <div key={idx}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "baseline",
                      marginBottom: 10,
                      gap: 16,
                    }}
                  >
                    <div>
                      <span
                        style={{
                          fontFamily: STYLE_GUIDE.fontHeading,
                          fontWeight: 800,
                          fontSize: 28,
                          color: palette.textPrimary,
                        }}
                      >
                        {item.label}
                      </span>
                      {item.subtext && (
                        <span
                          style={{
                            marginLeft: 12,
                            fontFamily: STYLE_GUIDE.fontBody,
                            fontWeight: 500,
                            fontSize: 20,
                            color: palette.textSecondary,
                          }}
                        >
                          {item.subtext}
                        </span>
                      )}
                    </div>
                    <span
                      style={{
                        fontFamily: STYLE_GUIDE.fontHeading,
                        fontWeight: 800,
                        fontSize: 34,
                        color: item.highlight ? palette.accent : palette.textPrimary,
                        flexShrink: 0,
                      }}
                    >
                      {item.value || `${item.numeric}`}
                    </span>
                  </div>

                  <div
                    style={{
                      height: items.length <= 3 ? 46 : 36,
                      borderRadius: 14,
                      background: palette.isLight
                        ? "rgba(15, 23, 42, 0.08)"
                        : "rgba(248, 250, 252, 0.10)",
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: `${pct}%`,
                        height: "100%",
                        borderRadius: 14,
                        background: item.highlight ? palette.accent : secondaryBar,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bottom Share Strip */}
          {items.length >= 2 && totalNumeric > 0 && (
            <div
              style={{
                paddingTop: 22,
                borderTop: `1.5px solid ${palette.cardBorder}`,
              }}
            >
              <div
                style={{
                  height: 18,
                  borderRadius: 999,
                  overflow: "hidden",
                  display: "flex",
                  gap: 5,
                }}
              >
                {items.map((it, idx) => (
                  <div
                    key={`sp-${idx}`}
                    style={{
                      width: `${Math.max(8, (Math.max(0, it.numeric) / totalNumeric) * 100)}%`,
                      height: "100%",
                      borderRadius: 999,
                      background: it.highlight ? palette.accent : secondaryBar,
                    }}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 16:9 BLOCK 4: FlippingCards16x9 (2-3 Wide Cards Flipping Side-by-Side!)
// ============================================================================
export const FlippingCards16x9: React.FC<WidescreenModuleProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;
  const cards = (osd.items || []).slice(0, 3);

  return (
    <div style={STAGE_16X9}>
      <FullStageHeader
        eyebrow={scene.chapter_label || "PATHWAY COMPARISON"}
        headline={osd.headline}
        subtitle={osd.subtitle}
        scene={scene}
        palette={palette}
        isSpeaking={isSpeaking}
      />

      {/* Side-by-Side Widescreen Card Row */}
      <div
        style={{
          flex: 1,
          display: "grid",
          gridTemplateColumns: `repeat(${Math.max(2, cards.length)}, 1fr)`,
          gap: 32,
          perspective: 1400,
          alignItems: "stretch",
        }}
      >
        {cards.map((card, idx) => {
          const flip = spring({
            frame: Math.max(0, frame - 6 - idx * 10),
            fps,
            config: { damping: 14, stiffness: 145, mass: 0.72 },
          });
          const rotY = interpolate(flip, [0, 1], [-75, 0]);
          const accentFill = card.highlight;
          const cardGlass = getGlassCardSurface(palette, Boolean(accentFill));

          return (
            <div
              key={idx}
              style={{
                borderRadius: 30,
                ...cardGlass,
                padding: "36px 34px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                position: "relative",
                overflow: "hidden",
                transform: `rotateY(${rotY}deg) scale(${0.92 + flip * 0.08})`,
                opacity: flip,
              }}
            >
              <GlassSpecularSweep
                frame={frame}
                isLight={palette.isLight}
                highlighted={Boolean(accentFill)}
                delayFrames={idx * 18}
                period={135}
                travelPx={860}
              />
              {/* Top Accent Rail on non-filled cards */}
              {!accentFill && (
                <div
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    right: 0,
                    height: 8,
                    background: palette.accent,
                  }}
                />
              )}

              <div>
                {/* Card Index Badge + Highlight Pill */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: 24,
                  }}
                >
                  <div
                    style={{
                      width: 62,
                      height: 62,
                      borderRadius: 18,
                      background: accentFill
                        ? "rgba(15, 23, 42, 0.22)"
                        : palette.accentSoft,
                      border: `2px solid ${accentFill ? "rgba(255,255,255,0.45)" : palette.accent}`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontFamily: STYLE_GUIDE.fontHeading,
                      fontWeight: 800,
                      fontSize: 28,
                      color: accentFill ? palette.accentFg : palette.accent,
                    }}
                  >
                    0{idx + 1}
                  </div>

                  {card.highlight && (
                    <span
                      style={{
                        padding: "7px 16px",
                        borderRadius: 999,
                        background: "rgba(15, 23, 42, 0.22)",
                        fontFamily: STYLE_GUIDE.fontHeading,
                        fontWeight: 800,
                        fontSize: 16,
                        letterSpacing: "0.08em",
                        color: palette.accentFg,
                        textTransform: "uppercase",
                      }}
                    >
                      TOP PICK
                    </span>
                  )}
                </div>

                {/* Card Headline (e.g. Subclass 189 / 190 / 491) */}
                <div
                  style={{
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 40,
                    lineHeight: 1.08,
                    color: accentFill ? palette.accentFg : palette.textPrimary,
                    marginBottom: 16,
                  }}
                >
                  {card.label}
                </div>

                {/* Card Detail Subtext */}
                {card.subtext && (
                  <div
                    style={{
                      fontFamily: STYLE_GUIDE.fontBody,
                      fontWeight: 500,
                      fontSize: 24,
                      lineHeight: 1.38,
                      color: accentFill ? palette.accentFg : palette.textSecondary,
                      opacity: accentFill ? 0.92 : 1,
                    }}
                  >
                    {card.subtext}
                  </div>
                )}
              </div>

              {/* Bottom Hero Stat / Value Pill */}
              {card.value && (
                <div
                  style={{
                    marginTop: 26,
                    padding: "16px 22px",
                    borderRadius: 18,
                    background: accentFill
                      ? "rgba(15, 23, 42, 0.20)"
                      : palette.accentSoft,
                    border: `1.5px solid ${accentFill ? "rgba(255,255,255,0.35)" : palette.accent}`,
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 30,
                    color: accentFill ? palette.accentFg : palette.accent,
                    textAlign: "center",
                  }}
                >
                  {card.value}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ============================================================================
// 16:9 BLOCK 5: ChecklistBoosters16x9 (2-Col Editorial + Sam | Snapping Boosters)
// ============================================================================
export const ChecklistBoosters16x9: React.FC<WidescreenModuleProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;
  const items = (osd.items || []).slice(0, 4);

  const leftEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 175 },
  });

  return (
    <div style={STAGE_16X9}>
      <div
        style={{
          display: "flex",
          alignItems: "stretch",
          gap: 50,
          height: "100%",
        }}
      >
        {/* Left Editorial Column (38%) */}
        <div
          style={{
            flex: "0 0 38%",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            transform: `translateX(${(1 - leftEnter) * -28}px)`,
            opacity: leftEnter,
          }}
        >
          <div>
            <EyebrowPill label={scene.chapter_label || "ACTION BOOSTERS"} palette={palette} />
            <div
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 58,
                lineHeight: 1.06,
                letterSpacing: "-0.02em",
                color: palette.textPrimary,
              }}
            >
              {osd.headline}
            </div>
            {osd.subtitle && (
              <div
                style={{
                  marginTop: 16,
                  fontFamily: STYLE_GUIDE.fontBody,
                  fontWeight: 500,
                  fontSize: 25,
                  lineHeight: 1.38,
                  color: palette.textSecondary,
                }}
              >
                {osd.subtitle}
              </div>
            )}
          </div>

          <WidescreenSamPresenter
            scene={scene}
            palette={palette}
            isSpeaking={isSpeaking}
            size={118}
          />
        </div>

        {/* Right Sequential Snapping Booster Badges (62%) */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: items.length <= 3 ? 26 : 18,
          }}
        >
          {items.map((item, idx) => {
            const snap = spring({
              frame: Math.max(0, frame - 6 - idx * 9),
              fps,
              config: { damping: 11, stiffness: 225, mass: 0.58 },
            });
            return (
              <div
                key={idx}
                style={{
                  borderRadius: 24,
                  background: palette.cardBg,
                  border: `2.5px solid ${item.highlight ? palette.accent : palette.cardBorder}`,
                  boxShadow: palette.cardShadow,
                  padding: "24px 30px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 24,
                  transform: `translateX(${(1 - snap) * 44}px) scale(${0.93 + snap * 0.07})`,
                  opacity: snap,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 22, flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      width: 58,
                      height: 58,
                      borderRadius: "50%",
                      background: palette.accent,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                      transform: `scale(${0.65 + snap * 0.35})`,
                    }}
                  >
                    <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M5 13l4 4L19 7"
                        stroke={palette.accentFg}
                        strokeWidth="3.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>

                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontFamily: STYLE_GUIDE.fontHeading,
                        fontWeight: 800,
                        fontSize: 30,
                        lineHeight: 1.15,
                        color: palette.textPrimary,
                      }}
                    >
                      {item.label}
                    </div>
                    {item.subtext && (
                      <div
                        style={{
                          marginTop: 4,
                          fontFamily: STYLE_GUIDE.fontBody,
                          fontWeight: 500,
                          fontSize: 21,
                          color: palette.textSecondary,
                        }}
                      >
                        {item.subtext}
                      </div>
                    )}
                  </div>
                </div>

                {item.value && (
                  <div
                    style={{
                      padding: "12px 24px",
                      borderRadius: 16,
                      background: item.highlight ? palette.accent : palette.accentSoft,
                      border: `2px solid ${palette.accent}`,
                      fontFamily: STYLE_GUIDE.fontHeading,
                      fontWeight: 800,
                      fontSize: 26,
                      color: item.highlight ? palette.accentFg : palette.accent,
                      flexShrink: 0,
                    }}
                  >
                    {item.value}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 16:9 BLOCK 6: MediaKenBurns16x9 (Photo Ken Burns OR Kinetic Fact-Card Fallback)
// ============================================================================
export const MediaKenBurns16x9: React.FC<WidescreenModuleProps> = (props) => {
  const { scene, palette, isSpeaking, mediaPhotoFile, visualMode } = props;
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const osd = scene.on_screen_data;

  const hasPhoto = Boolean(mediaPhotoFile) && visualMode !== "editorial_typographic";

  if (!hasPhoto) {
    // Seamless 16:9 Kinetic Editorial Fact-Card Fallback (NEVER blank!)
    const barSweep = spring({
      frame: Math.max(0, frame - 6),
      fps,
      config: { damping: 14, stiffness: 140 },
    });
    const factItems =
      osd.items && osd.items.length > 0
        ? osd.items.slice(0, 3)
        : [
            {
              label: "KEY INSIGHT",
              value: osd.primary_stat || "CONFIRMED",
              numeric: 0,
              highlight: true,
              subtext: osd.subtitle || osd.headline,
            },
          ];

    return (
      <div style={STAGE_16X9}>
        <FullStageHeader
          eyebrow={scene.chapter_label || "DEEP DIVE"}
          headline={osd.headline}
          subtitle={osd.subtitle}
          scene={scene}
          palette={palette}
          isSpeaking={isSpeaking}
        />

        <div
          style={{
            flex: 1,
            borderRadius: 32,
            background: palette.cardBg,
            border: `2.5px solid ${palette.accent}`,
            boxShadow: palette.cardShadow,
            padding: "42px 46px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            position: "relative",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              height: 8,
              width: `${barSweep * 100}%`,
              background: palette.accent,
            }}
          />

          <div
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${Math.min(3, factItems.length)}, 1fr)`,
              gap: 26,
              flex: 1,
              alignItems: "center",
            }}
          >
            {factItems.map((item, idx) => {
              const pop = spring({
                frame: Math.max(0, frame - 8 - idx * 8),
                fps,
                config: { damping: 13, stiffness: 185 },
              });
              return (
                <div
                  key={idx}
                  style={{
                    height: "100%",
                    borderRadius: 24,
                    padding: "30px 28px",
                    background: item.highlight ? palette.accentSoft : palette.bgSubtle,
                    border: `2px solid ${item.highlight ? palette.accent : palette.cardBorder}`,
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "center",
                    gap: 12,
                    transform: `translateY(${(1 - pop) * 20}px)`,
                    opacity: pop,
                  }}
                >
                  <div
                    style={{
                      fontFamily: STYLE_GUIDE.fontHeading,
                      fontWeight: 800,
                      fontSize: 44,
                      color: item.highlight ? palette.accent : palette.textPrimary,
                    }}
                  >
                    {item.value}
                  </div>
                  <div
                    style={{
                      fontFamily: STYLE_GUIDE.fontHeading,
                      fontWeight: 800,
                      fontSize: 24,
                      color: palette.textPrimary,
                    }}
                  >
                    {item.label}
                  </div>
                  {item.subtext && (
                    <div
                      style={{
                        fontFamily: STYLE_GUIDE.fontBody,
                        fontWeight: 500,
                        fontSize: 21,
                        lineHeight: 1.35,
                        color: palette.textSecondary,
                      }}
                    >
                      {item.subtext}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  const p = frame / Math.max(1, durationInFrames - 1);
  const scale = interpolate(p, [0, 1], [1.02, 1.13]);
  const enter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 175 },
  });

  return (
    <AbsoluteFill>
      {/* Full-Bleed 16:9 Photo with smooth Ken Burns zoom — ZERO SOURCE/PHOTO overlays */}
      <AbsoluteFill style={{ overflow: "hidden", background: STYLE_GUIDE.navyDeep }}>
        <Img
          src={staticFile(mediaPhotoFile!)}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition: "center",
            transform: `scale(${scale.toFixed(4)})`,
          }}
        />
      </AbsoluteFill>
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(15,23,42,0.72) 0%, rgba(15,23,42,0.18) 28%, rgba(15,23,42,0.22) 58%, rgba(15,23,42,0.92) 86%, rgba(15,23,42,0.98) 100%)",
        }}
      />

      {/* Crisp Lower-Left Floating Editorial Card */}
      <div
        style={{
          position: "absolute",
          left: 84,
          right: 84,
          bottom: 162,
          borderRadius: 28,
          background: "rgba(15, 23, 42, 0.90)",
          border: `2px solid ${palette.accent}`,
          padding: "30px 38px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 32,
          transform: `translateY(${(1 - enter) * 24}px)`,
          opacity: enter,
        }}
      >
        <div style={{ flex: 1 }}>
          <div
            style={{
              width: 84,
              height: 6,
              borderRadius: 999,
              background: palette.accent,
              marginBottom: 14,
            }}
          />
          <div
            style={{
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 48,
              lineHeight: 1.08,
              color: "#FFFFFF",
              marginBottom: 10,
            }}
          >
            {osd.headline}
          </div>
          {osd.subtitle && (
            <div
              style={{
                fontFamily: STYLE_GUIDE.fontBody,
                fontWeight: 500,
                fontSize: 25,
                lineHeight: 1.32,
                color: "#CBD5E1",
              }}
            >
              {osd.subtitle}
            </div>
          )}
        </div>

        {osd.primary_stat ? (
          <div
            style={{
              padding: "20px 34px",
              borderRadius: 22,
              background: palette.accent,
              color: palette.accentFg,
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 52,
              flexShrink: 0,
            }}
          >
            {osd.primary_stat}
          </div>
        ) : (
          <CompactSamBadge
            pose={scene.sam_pose}
            isSpeaking={isSpeaking}
            palette={{ ...palette, isLight: false }}
            size={116}
          />
        )}
      </div>
    </AbsoluteFill>
  );
};

// ============================================================================
// 16:9 BLOCK 7: StampOutro16x9 (Sam + Stamp Reveal + OZ UNPACKED Subscribe Pulse)
// ============================================================================
export const StampOutro16x9: React.FC<WidescreenModuleProps> = ({
  scene,
  palette,
  isSpeaking,
  ctaQuestionFallback,
  topicTitle,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;

  const stampSlam = spring({
    frame: Math.max(0, frame - 5),
    fps,
    config: { damping: 10, stiffness: 250, mass: 0.7 },
  });
  const cardPop = spring({
    frame: Math.max(0, frame - 14),
    fps,
    config: { damping: 14, stiffness: 165 },
  });
  const pulse = 1 + 0.035 * Math.sin(frame / 6);

  const question =
    osd.cta_question || ctaQuestionFallback || "What is your take on this?";

  return (
    <div
      style={{
        ...STAGE_16X9,
        alignItems: "center",
        textAlign: "center",
      }}
    >
      {/* Top Articulated Celebrating Sam + Angled Stamp Row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 36,
          marginBottom: 22,
        }}
      >
        <SamRig
          pose={scene.sam_pose || "celebrating"}
          isSpeaking={isSpeaking}
          palette={palette}
          height={235}
          wordTimings={scene.word_timings || scene.wordTimings}
          tone="tip_excited"
        />

        <div
          style={{
            display: "inline-block",
            padding: "18px 46px",
            borderRadius: 18,
            border: `5px solid ${palette.accent}`,
            background: palette.accentSoft,
            transform: `rotate(-3.5deg) scale(${interpolate(stampSlam, [0, 1], [1.7, 1.0])})`,
            opacity: stampSlam,
          }}
        >
          <span
            style={{
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 44,
              letterSpacing: "0.14em",
              color: palette.accent,
            }}
          >
            OZ UNPACKED
          </span>
        </div>
      </div>

      {/* Debate / Engagement CTA Question */}
      <div
        style={{
          fontFamily: STYLE_GUIDE.fontHeading,
          fontWeight: 800,
          fontSize: 66,
          lineHeight: 1.1,
          color: palette.textPrimary,
          maxWidth: 1360,
          marginBottom: 20,
          transform: `translateY(${(1 - cardPop) * 20}px)`,
          opacity: cardPop,
        }}
      >
        {question}
      </div>

      {/* Episode Subtitle */}
      <div
        style={{
          fontFamily: STYLE_GUIDE.fontBody,
          fontWeight: 500,
          fontSize: 26,
          color: palette.textSecondary,
          marginBottom: 40,
          opacity: cardPop,
        }}
      >
        {osd.subtitle || topicTitle}
      </div>

      {/* Pulsing Follow & Subscribe CTA Pill */}
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 16,
          padding: "22px 52px",
          borderRadius: 999,
          background: palette.accent,
          color: palette.accentFg,
          boxShadow: `0 16px 40px ${palette.accentSoft}`,
          transform: `scale(${pulse * (0.9 + cardPop * 0.1)})`,
          opacity: cardPop,
        }}
      >
        <span
          style={{
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 800,
            fontSize: 30,
            letterSpacing: "0.04em",
          }}
        >
          Subscribe & Follow @OzUnpacked for weekly Australian explainers
        </span>
      </div>
    </div>
  );
};
