import React from "react";
import {
  AbsoluteFill,
  Img,
  interpolate,
  Loop,
  OffthreadVideo,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { CameraMotion, VisualMode } from "../types";
import {
  getGlassCardSurface,
  GlassSpecularSweep,
} from "../longform/AdvancedModules";
import { SamRig } from "../longform/SamRig";
import { CompactSamBadge } from "./CompactSamBadge";
import {
  ScenePalette,
  StoryboardScene,
  STYLE_GUIDE,
} from "./types";

export interface ModuleRenderProps {
  scene: StoryboardScene;
  palette: ScenePalette;
  isSpeaking: boolean;
  newsPhotoFile?: string;
  brollFile?: string;
  visualMode?: VisualMode;
  keyTakeaway?: string;
  cameraMotion: CameraMotion;
  ctaQuestionFallback: string;
}

/** Shared safe vertical stage: starts below top header (156px), ends cleanly above lower-third captions (1304px). */
const MODULE_STAGE_STYLE: React.CSSProperties = {
  position: "absolute",
  top: 156,
  left: 48,
  right: 128,
  bottom: 616,
  display: "flex",
  flexDirection: "column",
  justifyContent: "space-between",
  gap: 24,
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

/** Shared compact editorial header inside each LEGO module (integrates compact Sam pose naturally). */
const ModuleHeader: React.FC<{
  eyebrow: string;
  headline: string;
  subtitle?: string;
  scene: StoryboardScene;
  palette: ScenePalette;
  isSpeaking: boolean;
  showSam?: boolean;
}> = ({ eyebrow, headline, subtitle, scene, palette, isSpeaking, showSam = true }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 190, mass: 0.65 },
  });

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 20,
        transform: `translateY(${(1 - enter) * 14}px)`,
        opacity: Math.min(1, 0.88 + enter * 0.12),
        flexShrink: 0,
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 10,
            padding: "8px 18px",
            borderRadius: 999,
            background: palette.accentSoft,
            border: `1.5px solid ${palette.accent}`,
            marginBottom: 14,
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
              fontSize: 19,
              letterSpacing: "0.1em",
              color: palette.accent,
              textTransform: "uppercase",
            }}
          >
            {eyebrow}
          </span>
        </div>

        <div
          style={{
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 800,
            fontSize: 56,
            lineHeight: 1.05,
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
              fontSize: 28,
              lineHeight: 1.32,
              color: palette.textSecondary,
            }}
          >
            {subtitle}
          </div>
        )}
      </div>

      {showSam && (
        <CompactSamBadge
          pose={scene.sam_pose}
          isSpeaking={isSpeaking}
          palette={palette}
          size={122}
        />
      )}
    </div>
  );
};

// ============================================================================
// LEGO BLOCK 1: HookGate (Bold Headline + Animated Scoreboard + Framed Photo Strip)
// ============================================================================
export const HookGate: React.FC<ModuleRenderProps> = ({
  scene,
  palette,
  isSpeaking,
  newsPhotoFile,
  visualMode,
  keyTakeaway,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const osd = scene.on_screen_data;

  const slam = spring({
    frame,
    fps,
    config: { damping: 12, stiffness: 210, mass: 0.7 },
  });
  const shiftSpring = spring({
    frame: Math.max(0, frame - 16),
    fps,
    config: { damping: 13, stiffness: 150, mass: 0.75 },
  });
  const photoReveal = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 15, stiffness: 160 },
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
    : primaryRaw || "UPDATE";

  const hasShift = Boolean(secondaryRaw && primaryRaw && secondaryRaw !== primaryRaw);
  const photoScale = interpolate(
    frame / Math.max(1, durationInFrames - 1),
    [0, 1],
    [1.03, 1.13]
  );

  return (
    <div style={MODULE_STAGE_STYLE}>
      <ModuleHeader
        eyebrow="THE BIG SHIFT"
        headline={osd.headline}
        subtitle={osd.subtitle}
        scene={scene}
        palette={palette}
        isSpeaking={isSpeaking}
      />

      {/* Animated Scoreboard / Number Shift Vault */}
      <div
        style={{
          flex: 1,
          borderRadius: 30,
          background: palette.cardBg,
          border: `2.5px solid ${palette.accent}`,
          boxShadow: palette.cardShadow,
          padding: "36px 38px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          transform: `scale(${0.92 + slam * 0.08})`,
          opacity: slam,
          position: "relative",
          overflow: "hidden",
        }}
      >
        {/* Top Accent Sweep Bar */}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            height: 7,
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
              gap: 20,
            }}
          >
            {/* Before / Initial Stat */}
            <div style={{ flex: 1, textAlign: "center" }}>
              <div
                style={{
                  fontFamily: STYLE_GUIDE.fontBody,
                  fontWeight: 700,
                  fontSize: 21,
                  letterSpacing: "0.1em",
                  color: palette.textSecondary,
                  textTransform: "uppercase",
                  marginBottom: 12,
                }}
              >
                BEFORE / INITIAL
              </div>
              <div
                style={{
                  position: "relative",
                  display: "inline-block",
                  fontFamily: STYLE_GUIDE.fontHeading,
                  fontWeight: 800,
                  fontSize: 78,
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
                    width: `${shiftSpring * 110}%`,
                    background: STYLE_GUIDE.coral,
                    borderRadius: 999,
                    transform: "rotate(-6deg)",
                  }}
                />
              </div>
            </div>

            {/* Animated Shift Arrow */}
            <div
              style={{
                width: 76,
                height: 76,
                borderRadius: "50%",
                background: palette.accentSoft,
                border: `2.5px solid ${palette.accent}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                transform: `scale(${0.8 + shiftSpring * 0.2})`,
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

            {/* After / Confirmed Stat */}
            <div style={{ flex: 1.25, textAlign: "center" }}>
              <div
                style={{
                  fontFamily: STYLE_GUIDE.fontBody,
                  fontWeight: 700,
                  fontSize: 21,
                  letterSpacing: "0.1em",
                  color: palette.accent,
                  textTransform: "uppercase",
                  marginBottom: 12,
                }}
              >
                NOW / CONFIRMED
              </div>
              <div
                style={{
                  fontFamily: STYLE_GUIDE.fontHeading,
                  fontWeight: 800,
                  fontSize: displayPrimary.length > 7 ? 68 : 98,
                  color: palette.accent,
                  lineHeight: 0.98,
                }}
              >
                {displayPrimary}
              </div>
            </div>
          </div>
        ) : (
          <div style={{ textAlign: "center", padding: "12px 0" }}>
            <div
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: displayPrimary.length > 8 ? 78 : 116,
                lineHeight: 0.98,
                color: palette.accent,
                marginBottom: 16,
              }}
            >
              {displayPrimary}
            </div>
            <div
              style={{
                fontFamily: STYLE_GUIDE.fontBody,
                fontWeight: 600,
                fontSize: 30,
                color: palette.textPrimary,
              }}
            >
              {osd.items?.[0]?.label || osd.subtitle || osd.headline}
            </div>
          </div>
        )}

        {/* Supporting Key Chips Row (only real data items) */}
        {osd.items && osd.items.length > 0 && (
          <div
            style={{
              marginTop: 32,
              paddingTop: 24,
              borderTop: `1.5px solid ${palette.cardBorder}`,
              display: "flex",
              gap: 16,
            }}
          >
            {osd.items.slice(0, 3).map((item, i) => {
              const chipPop = spring({
                frame: Math.max(0, frame - 14 - i * 6),
                fps,
                config: { damping: 14, stiffness: 200 },
              });
              return (
                <div
                  key={i}
                  style={{
                    flex: 1,
                    padding: "16px 20px",
                    borderRadius: 18,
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
                      fontSize: 30,
                      color: item.highlight ? palette.accent : palette.textPrimary,
                      marginBottom: 4,
                    }}
                  >
                    {item.value || "•"}
                  </div>
                  <div
                    style={{
                      fontFamily: STYLE_GUIDE.fontBody,
                      fontWeight: 600,
                      fontSize: 21,
                      color: palette.textSecondary,
                      lineHeight: 1.2,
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

      {/* Framed Editorial Photo Anchor Strip OR Kinetic Key-Takeaway Card when no media exists */}
      {newsPhotoFile && visualMode !== "editorial_typographic" ? (
        <div
          style={{
            height: 310,
            borderRadius: 26,
            overflow: "hidden",
            border: `2px solid ${palette.cardBorder}`,
            boxShadow: palette.cardShadow,
            position: "relative",
            flexShrink: 0,
            transform: `translateY(${(1 - photoReveal) * 20}px)`,
            opacity: photoReveal,
          }}
        >
          <Img
            src={staticFile(newsPhotoFile)}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: "center",
              transform: `scale(${photoScale.toFixed(4)})`,
            }}
          />
          <div
            style={{
              position: "absolute",
              inset: 0,
              background:
                "linear-gradient(180deg, rgba(15,23,42,0.08) 0%, rgba(15,23,42,0.52) 100%)",
            }}
          />
        </div>
      ) : (
        <div
          style={{
            borderRadius: 26,
            background: palette.cardBg,
            border: `2px solid ${palette.accent}`,
            boxShadow: palette.cardShadow,
            padding: "28px 32px",
            position: "relative",
            overflow: "hidden",
            flexShrink: 0,
            transform: `translateY(${(1 - photoReveal) * 20}px)`,
            opacity: photoReveal,
          }}
        >
          {/* Animated Kinetic Left Accent Rail */}
          <div
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: 9,
              background: palette.accent,
            }}
          />
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              marginBottom: 10,
              paddingLeft: 8,
            }}
          >
            <div
              style={{
                width: 10,
                height: 10,
                borderRadius: "50%",
                background: palette.accent,
              }}
            />
            <span
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 19,
                letterSpacing: "0.1em",
                color: palette.accent,
                textTransform: "uppercase",
              }}
            >
              KEY TAKEAWAY
            </span>
          </div>
          <div
            style={{
              paddingLeft: 8,
              fontFamily: STYLE_GUIDE.fontBody,
              fontWeight: 600,
              fontSize: 28,
              lineHeight: 1.32,
              color: palette.textPrimary,
            }}
          >
            {keyTakeaway || osd.subtitle || osd.headline}
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// LEGO BLOCK 2: ComparisonBars (Horizontal Animated Stat Bars + Share Strip)
// ============================================================================
export const ComparisonBars: React.FC<ModuleRenderProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;
  const items = (osd.items || []).slice(0, 4);
  const maxNumeric = Math.max(1, ...items.map((it) => Number(it.numeric) || 0));
  const totalNumeric = items.reduce((acc, it) => acc + Math.max(0, Number(it.numeric) || 0), 0);

  const cardEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 170, mass: 0.7 },
  });

  const secondaryColor = palette.isLight ? "#334155" : "#64748B";

  return (
    <div style={MODULE_STAGE_STYLE}>
      <ModuleHeader
        eyebrow="BY THE NUMBERS"
        headline={osd.headline}
        subtitle={osd.subtitle}
        scene={scene}
        palette={palette}
        isSpeaking={isSpeaking}
      />

      {/* Main Animated Bar Comparison Card */}
      <div
        style={{
          flex: 1,
          borderRadius: 30,
          background: palette.cardBg,
          border: `2.5px solid ${palette.cardBorder}`,
          boxShadow: palette.cardShadow,
          padding: "40px 36px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: 28,
          transform: `translateY(${(1 - cardEnter) * 18}px)`,
          opacity: cardEnter,
        }}
      >
        {/* Top Summary Metric Row if primary_stat or total exists */}
        {(osd.primary_stat || totalNumeric > 0) && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              paddingBottom: 20,
              borderBottom: `1.5px solid ${palette.cardBorder}`,
            }}
          >
            <span
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 21,
                letterSpacing: "0.1em",
                color: palette.textSecondary,
                textTransform: "uppercase",
              }}
            >
              TOTAL BREAKDOWN
            </span>
            <span
              style={{
                padding: "8px 20px",
                borderRadius: 999,
                background: palette.accent,
                color: palette.accentFg,
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 28,
              }}
            >
              {osd.primary_stat || totalNumeric.toLocaleString("en-AU")}
            </span>
          </div>
        )}

        {/* Horizontal Animated Bars */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: items.length <= 2 ? 42 : 28,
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
                : Math.max(0.32, 0.92 - idx * 0.2);
            const pct = Math.max(18, Math.min(100, rawRatio * 100)) * barSpring;
            const sharePct =
              totalNumeric > 0 && item.numeric > 0
                ? Math.round((item.numeric / totalNumeric) * 100)
                : null;

            return (
              <div key={idx}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "baseline",
                    marginBottom: 12,
                    gap: 16,
                  }}
                >
                  <span
                    style={{
                      fontFamily: STYLE_GUIDE.fontBody,
                      fontWeight: 700,
                      fontSize: 30,
                      color: palette.textPrimary,
                    }}
                  >
                    {item.label}
                  </span>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexShrink: 0 }}>
                    <span
                      style={{
                        fontFamily: STYLE_GUIDE.fontHeading,
                        fontWeight: 800,
                        fontSize: 36,
                        color: item.highlight ? palette.accent : palette.textPrimary,
                      }}
                    >
                      {item.value || `${item.numeric}`}
                    </span>
                    {sharePct !== null && (
                      <span
                        style={{
                          fontFamily: STYLE_GUIDE.fontBody,
                          fontWeight: 700,
                          fontSize: 22,
                          color: palette.textSecondary,
                        }}
                      >
                        ({sharePct}%)
                      </span>
                    )}
                  </div>
                </div>

                <div
                  style={{
                    height: items.length <= 2 ? 52 : 40,
                    borderRadius: 16,
                    background: palette.isLight
                      ? "rgba(15, 23, 42, 0.08)"
                      : "rgba(248, 250, 252, 0.10)",
                    overflow: "hidden",
                    position: "relative",
                  }}
                >
                  <div
                    style={{
                      width: `${pct}%`,
                      height: "100%",
                      borderRadius: 16,
                      background: item.highlight ? palette.accent : secondaryColor,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {/* Bottom Proportional Split Bar (when >= 2 numeric items exist) */}
        {items.length >= 2 && totalNumeric > 0 && (
          <div
            style={{
              paddingTop: 22,
              borderTop: `1.5px solid ${palette.cardBorder}`,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                marginBottom: 10,
                fontFamily: STYLE_GUIDE.fontBody,
                fontWeight: 700,
                fontSize: 20,
                color: palette.textSecondary,
                textTransform: "uppercase",
                letterSpacing: "0.08em",
              }}
            >
              <span>SHARE COMPARISON</span>
              <span>100%</span>
            </div>
            <div
              style={{
                height: 22,
                borderRadius: 999,
                overflow: "hidden",
                display: "flex",
                gap: 4,
              }}
            >
              {items.map((item, idx) => {
                const share = Math.max(8, (Math.max(0, item.numeric) / totalNumeric) * 100);
                return (
                  <div
                    key={`split-${idx}`}
                    style={{
                      width: `${share}%`,
                      height: "100%",
                      background: item.highlight ? palette.accent : secondaryColor,
                      borderRadius: 999,
                    }}
                  />
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// ============================================================================
// LEGO BLOCK 3: FlippingCards (2-3 Cards Fanning / Flipping In)
// ============================================================================
export const FlippingCards: React.FC<ModuleRenderProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;
  const cards = (osd.items || []).slice(0, 3);

  return (
    <div style={MODULE_STAGE_STYLE}>
      <ModuleHeader
        eyebrow="WHAT CHANGES"
        headline={osd.headline}
        subtitle={osd.subtitle}
        scene={scene}
        palette={palette}
        isSpeaking={isSpeaking}
      />

      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          gap: 26,
          perspective: 1200,
        }}
      >
        {cards.map((card, idx) => {
          const flip = spring({
            frame: Math.max(0, frame - 5 - idx * 10),
            fps,
            config: { damping: 14, stiffness: 150, mass: 0.7 },
          });
          const rotY = interpolate(flip, [0, 1], [-72, 0]);
          const fanTilt = (idx - 1) * 1.1;
          const cardGlass = getGlassCardSurface(palette, Boolean(card.highlight));

          return (
            <div
              key={idx}
              style={{
                borderRadius: 26,
                ...cardGlass,
                padding: "36px 32px",
                display: "flex",
                alignItems: "center",
                gap: 24,
                position: "relative",
                overflow: "hidden",
                transform: `rotateY(${rotY}deg) rotate(${fanTilt}deg) scale(${0.92 + flip * 0.08})`,
                opacity: flip,
              }}
            >
              <GlassSpecularSweep
                frame={frame}
                isLight={palette.isLight}
                highlighted={Boolean(card.highlight)}
                delayFrames={idx * 18}
                period={130}
                travelPx={920}
              />
              <div
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: 20,
                  background: card.highlight
                    ? "rgba(15, 23, 42, 0.20)"
                    : palette.accentSoft,
                  border: `2px solid ${card.highlight ? "rgba(255,255,255,0.45)" : palette.accent}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <span
                  style={{
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 32,
                    color: card.highlight ? palette.accentFg : palette.accent,
                  }}
                >
                  0{idx + 1}
                </span>
              </div>

              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 34,
                    lineHeight: 1.12,
                    color: card.highlight ? palette.accentFg : palette.textPrimary,
                    marginBottom: 8,
                  }}
                >
                  {card.label}
                </div>
                {card.value && (
                  <div
                    style={{
                      fontFamily: STYLE_GUIDE.fontBody,
                      fontWeight: 600,
                      fontSize: 26,
                      lineHeight: 1.25,
                      color: card.highlight
                        ? palette.accentFg
                        : palette.textSecondary,
                      opacity: card.highlight ? 0.92 : 1,
                    }}
                  >
                    {card.value}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ============================================================================
// LEGO BLOCK 4: ChecklistBoosters (Animated Badges Snapping In Sequentially)
// ============================================================================
export const ChecklistBoosters: React.FC<ModuleRenderProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;
  const items = (osd.items || []).slice(0, 4);

  return (
    <div style={MODULE_STAGE_STYLE}>
      <ModuleHeader
        eyebrow="KEY CHECKLIST"
        headline={osd.headline}
        subtitle={osd.subtitle}
        scene={scene}
        palette={palette}
        isSpeaking={isSpeaking}
      />

      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          gap: 24,
        }}
      >
        {items.map((item, idx) => {
          const snap = spring({
            frame: Math.max(0, frame - 6 - idx * 9),
            fps,
            config: { damping: 11, stiffness: 230, mass: 0.55 },
          });
          return (
            <div
              key={idx}
              style={{
                borderRadius: 24,
                background: palette.cardBg,
                border: `2.5px solid ${item.highlight ? palette.accent : palette.cardBorder}`,
                boxShadow: palette.cardShadow,
                padding: "30px 28px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 20,
                transform: `translateX(${(1 - snap) * -40}px) scale(${0.92 + snap * 0.08})`,
                opacity: snap,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 20, flex: 1 }}>
                <div
                  style={{
                    width: 60,
                    height: 60,
                    borderRadius: "50%",
                    background: palette.accent,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    transform: `scale(${0.6 + snap * 0.4})`,
                  }}
                >
                  <svg width="30" height="30" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M5 13l4 4L19 7"
                      stroke={palette.accentFg}
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>

                <div
                  style={{
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 32,
                    lineHeight: 1.15,
                    color: palette.textPrimary,
                  }}
                >
                  {item.label}
                </div>
              </div>

              {item.value && (
                <div
                  style={{
                    padding: "12px 20px",
                    borderRadius: 16,
                    background: palette.accentSoft,
                    border: `1.5px solid ${palette.accent}`,
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 23,
                    color: palette.accent,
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
  );
};

// ============================================================================
// LEGO BLOCK 5: LeaderboardMeter (Visual Threshold Line: Min vs Target Zone)
// ============================================================================
export const LeaderboardMeter: React.FC<ModuleRenderProps> = ({
  scene,
  palette,
  isSpeaking,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;
  const items = (osd.items || []).slice(0, 3);

  const numericValues = items.map((i) => Number(i.numeric) || 0).filter((n) => n > 0);
  const thresholdVal =
    Number(osd.threshold_value) || (numericValues.length ? Math.min(...numericValues) : 65);
  const maxVal = Math.max(thresholdVal * 1.35, ...numericValues, 100);
  const thresholdPct = Math.min(82, Math.max(22, (thresholdVal / maxVal) * 100));

  const sweep = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 14, stiffness: 110, mass: 0.8 },
  });

  return (
    <div style={MODULE_STAGE_STYLE}>
      <ModuleHeader
        eyebrow="THRESHOLD METER"
        headline={osd.headline}
        subtitle={osd.subtitle}
        scene={scene}
        palette={palette}
        isSpeaking={isSpeaking}
      />

      <div
        style={{
          flex: 1,
          borderRadius: 30,
          background: palette.cardBg,
          border: `2.5px solid ${palette.cardBorder}`,
          boxShadow: palette.cardShadow,
          padding: "40px 36px",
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
            marginBottom: 24,
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 800,
            fontSize: 19,
            letterSpacing: "0.08em",
          }}
        >
          <span style={{ color: STYLE_GUIDE.coral }}>● BASE / MINIMUM ZONE</span>
          <span style={{ color: STYLE_GUIDE.mint }}>● TARGET / COMPETITIVE ZONE</span>
        </div>

        {/* Meter Tracks with Shared Vertical Threshold Line */}
        <div style={{ position: "relative", paddingTop: 34, paddingBottom: 18 }}>
          <div
            style={{
              position: "absolute",
              left: `${thresholdPct}%`,
              top: 0,
              bottom: 0,
              width: 4,
              borderLeft: `4px dashed ${STYLE_GUIDE.amber}`,
              zIndex: 12,
            }}
          />
          <div
            style={{
              position: "absolute",
              left: `${thresholdPct}%`,
              top: -8,
              transform: "translateX(-50%)",
              padding: "6px 16px",
              borderRadius: 999,
              background: STYLE_GUIDE.amber,
              color: STYLE_GUIDE.navy,
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 18,
              whiteSpace: "nowrap",
              zIndex: 15,
            }}
          >
            {osd.threshold_label || "THRESHOLD"} ({thresholdVal})
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 34, marginTop: 22 }}>
            {items.map((item, idx) => {
              const val =
                item.numeric > 0 ? item.numeric : idx === 0 ? thresholdVal : maxVal * 0.85;
              const barPct = Math.min(100, Math.max(15, (val / maxVal) * 100)) * sweep;
              const isAbove = val >= thresholdVal;
              return (
                <div key={idx}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      marginBottom: 10,
                    }}
                  >
                    <span
                      style={{
                        fontFamily: STYLE_GUIDE.fontBody,
                        fontWeight: 700,
                        fontSize: 28,
                        color: palette.textPrimary,
                      }}
                    >
                      {item.label}
                    </span>
                    <span
                      style={{
                        fontFamily: STYLE_GUIDE.fontHeading,
                        fontWeight: 800,
                        fontSize: 32,
                        color: isAbove ? STYLE_GUIDE.mint : STYLE_GUIDE.coral,
                      }}
                    >
                      {item.value || `${val}`}
                    </span>
                  </div>
                  <div
                    style={{
                      height: 44,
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
                        background: isAbove ? STYLE_GUIDE.mint : STYLE_GUIDE.coral,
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
// LEGO BLOCK 6: MediaKenBurns (Real Photo / Stock B-Roll OR Kinetic Fact-Card Fallback)
// ============================================================================
const KineticEditorialFactStage: React.FC<ModuleRenderProps> = ({
  scene,
  palette,
  isSpeaking,
  keyTakeaway,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;

  const vaultSlam = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 13, stiffness: 190, mass: 0.7 },
  });
  const barSweep = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 14, stiffness: 130 },
  });

  const parsedStat = osd.primary_stat ? parseNumericToken(osd.primary_stat) : null;
  const animatedStat = parsedStat
    ? `${parsedStat.prefix}${(parsedStat.target * barSweep).toLocaleString("en-AU", {
        minimumFractionDigits: parsedStat.decimals,
        maximumFractionDigits: parsedStat.decimals,
      })}${parsedStat.suffix}`
    : osd.primary_stat || "";

  const factItems =
    osd.items && osd.items.length > 0
      ? osd.items.slice(0, 3)
      : [
          {
            label: "CORE INSIGHT",
            value: osd.subtitle || osd.headline,
            numeric: 0,
            highlight: true,
          },
          ...(keyTakeaway && keyTakeaway !== osd.subtitle
            ? [
                {
                  label: "WHY IT MATTERS",
                  value: keyTakeaway,
                  numeric: 0,
                  highlight: false,
                },
              ]
            : []),
        ];

  return (
    <div style={MODULE_STAGE_STYLE}>
      {/* Animated Kinetic Accent Rails framing the editorial stage */}
      <div
        style={{
          position: "absolute",
          left: -48,
          top: -156,
          bottom: -616,
          width: 10,
          background: palette.accent,
          transform: `scaleY(${barSweep})`,
          transformOrigin: "top center",
        }}
      />

      <ModuleHeader
        eyebrow="EDITORIAL BRIEF"
        headline={osd.headline}
        subtitle={osd.subtitle}
        scene={scene}
        palette={palette}
        isSpeaking={isSpeaking}
      />

      {/* Full-Height Kinetic Typography & Animated Fact-Card Centerpiece */}
      <div
        style={{
          flex: 1,
          borderRadius: 30,
          background: palette.cardBg,
          border: `2.5px solid ${palette.accent}`,
          boxShadow: palette.cardShadow,
          padding: "38px 36px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: 24,
          position: "relative",
          overflow: "hidden",
          transform: `scale(${0.93 + vaultSlam * 0.07})`,
          opacity: vaultSlam,
        }}
      >
        {/* Top Kinetic Sweep Bar */}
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

        {/* Hero Stat or Kinetic Callout Headline */}
        {animatedStat ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 22,
              paddingBottom: 24,
              borderBottom: `1.5px solid ${palette.cardBorder}`,
            }}
          >
            <div>
              <div
                style={{
                  fontFamily: STYLE_GUIDE.fontHeading,
                  fontWeight: 800,
                  fontSize: 20,
                  letterSpacing: "0.1em",
                  color: palette.textSecondary,
                  textTransform: "uppercase",
                  marginBottom: 8,
                }}
              >
                KEY FIGURE
              </div>
              <div
                style={{
                  fontFamily: STYLE_GUIDE.fontHeading,
                  fontWeight: 800,
                  fontSize: animatedStat.length > 7 ? 68 : 96,
                  lineHeight: 0.96,
                  color: palette.accent,
                }}
              >
                {animatedStat}
              </div>
            </div>
            <div
              style={{
                width: 96,
                height: 96,
                borderRadius: 24,
                background: palette.accentSoft,
                border: `2.5px solid ${palette.accent}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                transform: `scale(${0.78 + barSweep * 0.22})`,
              }}
            >
              <svg width="46" height="46" viewBox="0 0 24 24" fill="none">
                <path
                  d="M4 17l6-6 4 4 6-8"
                  stroke={palette.accent}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M15 7h5v5"
                  stroke={palette.accent}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          </div>
        ) : (
          <div
            style={{
              paddingBottom: 20,
              borderBottom: `1.5px solid ${palette.cardBorder}`,
            }}
          >
            <div
              style={{
                width: `${40 + barSweep * 120}px`,
                height: 8,
                borderRadius: 999,
                background: palette.accent,
                marginBottom: 16,
              }}
            />
            <div
              style={{
                fontFamily: STYLE_GUIDE.fontHeading,
                fontWeight: 800,
                fontSize: 46,
                lineHeight: 1.08,
                color: palette.textPrimary,
              }}
            >
              {osd.headline}
            </div>
          </div>
        )}

        {/* Animated Sequential Key Fact / Takeaway Pop Cards */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: 20,
          }}
        >
          {factItems.map((item, idx) => {
            const pop = spring({
              frame: Math.max(0, frame - 10 - idx * 9),
              fps,
              config: { damping: 12, stiffness: 210, mass: 0.6 },
            });
            return (
              <div
                key={idx}
                style={{
                  borderRadius: 20,
                  padding: "22px 24px",
                  background: item.highlight ? palette.accentSoft : palette.bgSubtle,
                  border: `2px solid ${item.highlight ? palette.accent : palette.cardBorder}`,
                  display: "flex",
                  alignItems: "center",
                  gap: 20,
                  transform: `translateX(${(1 - pop) * -32}px) scale(${0.94 + pop * 0.06})`,
                  opacity: pop,
                }}
              >
                <div
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: 15,
                    background: palette.accent,
                    color: palette.accentFg,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontFamily: STYLE_GUIDE.fontHeading,
                    fontWeight: 800,
                    fontSize: 24,
                    flexShrink: 0,
                  }}
                >
                  0{idx + 1}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontFamily: STYLE_GUIDE.fontHeading,
                      fontWeight: 800,
                      fontSize: 21,
                      letterSpacing: "0.08em",
                      color: item.highlight ? palette.accent : palette.textSecondary,
                      textTransform: "uppercase",
                      marginBottom: 4,
                    }}
                  >
                    {item.label}
                  </div>
                  <div
                    style={{
                      fontFamily: STYLE_GUIDE.fontBody,
                      fontWeight: 600,
                      fontSize: 27,
                      lineHeight: 1.26,
                      color: palette.textPrimary,
                    }}
                  >
                    {item.value}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const MediaKenBurns: React.FC<ModuleRenderProps> = (props) => {
  const { newsPhotoFile, brollFile, visualMode } = props;

  // Step 3 Fallback: If no article image and no stock B-roll (or explicit editorial_typographic),
  // switch seamlessly into Full-Screen Kinetic Typography & Animated Fact-Card mode (never blank!)
  const hasMedia =
    visualMode !== "editorial_typographic" &&
    (Boolean(newsPhotoFile) || Boolean(brollFile));

  if (!hasMedia) {
    return <KineticEditorialFactStage {...props} />;
  }

  return <MediaKenBurnsWithMedia {...props} />;
};

const MediaKenBurnsWithMedia: React.FC<ModuleRenderProps> = ({
  scene,
  palette,
  isSpeaking,
  newsPhotoFile,
  brollFile,
  cameraMotion,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames, fps } = useVideoConfig();
  const osd = scene.on_screen_data;
  const p = frame / Math.max(1, durationInFrames - 1);

  const scale =
    cameraMotion === "zoom-out"
      ? interpolate(p, [0, 1], [1.16, 1.02])
      : interpolate(p, [0, 1], [1.02, 1.15]);
  const tx =
    cameraMotion === "pan-left"
      ? interpolate(p, [0, 1], [3.5, -3.5])
      : cameraMotion === "pan-right"
      ? interpolate(p, [0, 1], [-3.5, 3.5])
      : 0;

  const enter = spring({
    frame,
    fps,
    config: { damping: 13, stiffness: 195 },
  });
  const statPop = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 11, stiffness: 210 },
  });
  const sweepW = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 16, stiffness: 120 },
  });

  const parsedPrimary = osd.primary_stat ? parseNumericToken(osd.primary_stat) : null;
  const rollingStat = parsedPrimary
    ? `${parsedPrimary.prefix}${(parsedPrimary.target * statPop).toLocaleString("en-AU", {
        minimumFractionDigits: parsedPrimary.decimals,
        maximumFractionDigits: parsedPrimary.decimals,
      })}${parsedPrimary.suffix}`
    : osd.primary_stat || "";

  const useBroll = Boolean(brollFile) && (scene.scene_index || 0) > 0;

  return (
    <AbsoluteFill>
      {/* Full-Bleed Real Article Photo (or Stock B-Roll) — ZERO SOURCE/PHOTO overlays */}
      <AbsoluteFill style={{ overflow: "hidden", background: STYLE_GUIDE.navyDeep }}>
        {useBroll ? (
          <Loop durationInFrames={Math.round(fps * 10)}>
            <OffthreadVideo
              src={staticFile(brollFile!)}
              muted
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                objectPosition: "center",
                transform: `scale(${scale.toFixed(4)}) translate3d(${tx.toFixed(2)}%, 0, 0)`,
              }}
            />
          </Loop>
        ) : newsPhotoFile ? (
          <Img
            src={staticFile(newsPhotoFile)}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: "center",
              transform: `scale(${scale.toFixed(4)}) translate3d(${tx.toFixed(2)}%, 0, 0)`,
            }}
          />
        ) : null}
      </AbsoluteFill>

      {/* Editorial Navy Scrim protecting top header and lower-third captions cleanly */}
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(15,23,42,0.78) 0%, rgba(15,23,42,0.14) 24%, rgba(15,23,42,0.16) 56%, rgba(15,23,42,0.92) 76%, rgba(15,23,42,0.98) 100%)",
        }}
      />

      {/* Hybrid Kinetic SVG Corner Scan Brackets + Accent Sweep Line */}
      <svg
        width="1080"
        height="1920"
        viewBox="0 0 1080 1920"
        style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      >
        <g stroke={palette.accent} strokeWidth="5" strokeLinecap="round" opacity={enter * 0.9}>
          <path d="M48 214 V162 H102" fill="none" />
          <path d="M952 214 V162 H898" fill="none" />
          <path d="M48 928 V980 H102" fill="none" />
          <path d="M952 928 V980 H898" fill="none" />
        </g>
        <line
          x1="48"
          y1="162"
          x2={48 + 904 * sweepW}
          y2="162"
          stroke={palette.accent}
          strokeWidth="3"
          strokeOpacity="0.45"
        />
      </svg>

      {/* Floating Animated Stat Callout Pill (upper-left inside photo frame) */}
      {rollingStat && (
        <div
          style={{
            position: "absolute",
            left: 56,
            top: 204,
            padding: "14px 26px",
            borderRadius: 20,
            background: "rgba(15, 23, 42, 0.90)",
            border: `2.5px solid ${palette.accent}`,
            boxShadow: `0 16px 36px rgba(0, 0, 0, 0.55)`,
            transform: `scale(${0.8 + statPop * 0.2}) translateY(${(1 - statPop) * -18}px)`,
            opacity: statPop,
          }}
        >
          <div
            style={{
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 16,
              letterSpacing: "0.12em",
              color: palette.accent,
              textTransform: "uppercase",
              marginBottom: 4,
            }}
          >
            LIVE METRIC
          </div>
          <div
            style={{
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 52,
              lineHeight: 1.0,
              color: "#FFFFFF",
            }}
          >
            {rollingStat}
          </div>
        </div>
      )}

      {/* Crisp Floating Editorial Headline Card tucked cleanly right above lower-third captions */}
      <div
        style={{
          position: "absolute",
          left: 48,
          right: 128,
          top: 1004,
          borderRadius: 24,
          background: "rgba(15, 23, 42, 0.90)",
          border: `2px solid ${palette.accent}`,
          padding: "26px 28px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 18,
          transform: `translateY(${(1 - enter) * 16}px)`,
          opacity: Math.min(1, 0.88 + enter * 0.12),
        }}
      >
        <div style={{ flex: 1 }}>
          <div
            style={{
              width: 24 + 48 * sweepW,
              height: 6,
              borderRadius: 999,
              background: palette.accent,
              marginBottom: 12,
            }}
          />
          <div
            style={{
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: 42,
              lineHeight: 1.08,
              color: "#FFFFFF",
              marginBottom: 8,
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
                lineHeight: 1.28,
                color: "#CBD5E1",
              }}
            >
              {osd.subtitle}
            </div>
          )}
        </div>

        <CompactSamBadge
          pose={scene.sam_pose}
          isSpeaking={isSpeaking}
          palette={{ ...palette, isLight: false }}
          size={104}
        />
      </div>
    </AbsoluteFill>
  );
};

// ============================================================================
// LEGO BLOCK 7: StampOutro (Clean OZ UNPACKED CTA + Animated Ink Stamp Pulse)
// ============================================================================
export const StampOutro: React.FC<ModuleRenderProps> = ({
  scene,
  palette,
  isSpeaking,
  ctaQuestionFallback,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const osd = scene.on_screen_data;

  const stampSlam = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 10, stiffness: 260, mass: 0.7 },
  });
  const cardPop = spring({
    frame: Math.max(0, frame - 12),
    fps,
    config: { damping: 14, stiffness: 170 },
  });
  const pulse = 1 + 0.04 * Math.sin(frame / 6);

  const question = osd.cta_question || ctaQuestionFallback || "What do you make of this?";

  return (
    <div
      style={{
        position: "absolute",
        top: 156,
        left: 48,
        right: 128,
        bottom: 616,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
      }}
    >
      {/* Articulated Celebrating Sam Rig */}
      <div style={{ marginBottom: 14 }}>
        <SamRig
          pose={scene.sam_pose || "celebrating"}
          isSpeaking={isSpeaking}
          palette={palette}
          height={240}
          wordTimings={scene.word_timings || scene.wordTimings}
          tone="tip_excited"
        />
      </div>

      {/* Animated Ink Stamp Slam */}
      <div
        style={{
          display: "inline-block",
          padding: "16px 38px",
          borderRadius: 16,
          border: `5px solid ${palette.accent}`,
          background: palette.accentSoft,
          transform: `rotate(-4deg) scale(${interpolate(stampSlam, [0, 1], [1.75, 1.0])})`,
          opacity: stampSlam,
          marginBottom: 38,
        }}
      >
        <span
          style={{
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 800,
            fontSize: 36,
            letterSpacing: "0.14em",
            color: palette.accent,
          }}
        >
          OZ UNPACKED
        </span>
      </div>

      {/* Debate CTA Question */}
      <div
        style={{
          fontFamily: STYLE_GUIDE.fontHeading,
          fontWeight: 800,
          fontSize: 60,
          lineHeight: 1.1,
          color: palette.textPrimary,
          marginBottom: 40,
          transform: `translateY(${(1 - cardPop) * 20}px)`,
          opacity: cardPop,
        }}
      >
        {question}
      </div>

      {/* Pulsing Follow CTA Pill */}
      <div
        style={{
          padding: "22px 44px",
          borderRadius: 999,
          background: palette.accent,
          color: palette.accentFg,
          boxShadow: `0 14px 36px ${palette.accentSoft}`,
          transform: `scale(${pulse * (0.9 + cardPop * 0.1)})`,
          opacity: cardPop,
        }}
      >
        <span
          style={{
            fontFamily: STYLE_GUIDE.fontHeading,
            fontWeight: 800,
            fontSize: 28,
            letterSpacing: "0.04em",
          }}
        >
          Follow @OzUnpacked for daily updates
        </span>
      </div>
    </div>
  );
};
