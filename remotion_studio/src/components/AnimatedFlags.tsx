import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONTS } from "../types";

const COUNTRY_NAMES: Record<string, string> = {
  AU: "Australia",
  US: "United States",
  CN: "China",
  GB: "United Kingdom",
  NZ: "New Zealand",
  JP: "Japan",
  IN: "India",
  CA: "Canada",
  DE: "Germany",
  FR: "France",
  ID: "Indonesia",
  SG: "Singapore",
  KR: "South Korea",
  UA: "Ukraine",
  IL: "Israel",
  PS: "Palestine",
  RU: "Russia",
  BR: "Brazil",
  ZA: "South Africa",
  IT: "Italy",
  ES: "Spain",
  MY: "Malaysia",
  TH: "Thailand",
  VN: "Vietnam",
  PH: "Philippines",
  PG: "Papua New Guinea",
  FJ: "Fiji",
  EU: "European Union",
  IR: "Iran",
  SA: "Saudi Arabia",
  AE: "UAE",
};

interface FlagBadgeStripProps {
  countries: string[];
  delay?: number;
}

export const FlagBadgeStrip: React.FC<FlagBadgeStripProps> = ({
  countries,
  delay = 10,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (!countries || countries.length === 0) return null;

  return (
    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
      {countries.slice(0, 3).map((code, idx) => {
        const lower = code.toLowerCase();
        const isAU = code === "AU";
        const enter = spring({
          frame: Math.max(0, frame - delay - idx * 5),
          fps,
          config: { damping: 11, stiffness: 190 },
        });
        const floatY = Math.sin((frame + idx * 18) / 14) * 3;
        return (
          <div
            key={code}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "8px 16px 8px 10px",
              borderRadius: 999,
              background: "rgba(15, 23, 42, 0.9)",
              border: `2px solid ${isAU ? COLORS.amber : COLORS.teal}`,
              boxShadow: isAU
                ? `0 0 18px ${COLORS.amberGlow}`
                : `0 0 14px ${COLORS.tealGlow}`,
              transform: `translateY(${floatY}px) scale(${enter})`,
              opacity: interpolate(enter, [0, 0.3], [0, 1], {
                extrapolateRight: "clamp",
              }),
            }}
          >
            <span
              className={`fi fi-${lower}`}
              style={{
                width: 34,
                height: 24,
                borderRadius: 5,
                boxShadow: "0 2px 6px rgba(0,0,0,0.4)",
                display: "inline-block",
              }}
            />
            <span
              style={{
                fontFamily: FONTS.display,
                fontWeight: 700,
                fontSize: 22,
                color: isAU ? COLORS.amberBright : COLORS.white,
                letterSpacing: "0.04em",
              }}
            >
              {code}
            </span>
          </div>
        );
      })}
    </div>
  );
};

interface HeroFlagCardsProps {
  countries: string[];
}

export const HeroFlagCards: React.FC<HeroFlagCardsProps> = ({ countries }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const list = countries.length > 0 ? countries.slice(0, 3) : ["AU"];

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: list.length >= 3 ? 24 : 38,
        width: "100%",
        padding: "16px 0",
      }}
    >
      {list.map((code, idx) => {
        const lower = code.toLowerCase();
        const isAU = code === "AU";
        const fromX = idx === 0 ? -120 : idx === list.length - 1 ? 120 : 0;
        const enter = spring({
          frame: Math.max(0, frame - 6 - idx * 6),
          fps,
          config: { damping: 11, stiffness: 140 },
        });
        const x = interpolate(enter, [0, 1], [fromX, 0]);
        const tilt =
          (idx % 2 === 0 ? -1 : 1) * (3 + Math.sin((frame + idx * 20) / 16) * 2.5);
        const floatY = Math.sin((frame + idx * 15) / 14) * 7;
        const cardW = list.length >= 3 ? 210 : 265;
        const flagW = list.length >= 3 ? 136 : 168;
        const flagH = Math.round(flagW * 0.72);

        return (
          <React.Fragment key={code}>
            <div
              style={{
                width: cardW,
                padding: "22px 18px 20px",
                borderRadius: 28,
                background: isAU
                  ? "linear-gradient(155deg, rgba(30, 41, 59, 0.96), rgba(15, 23, 42, 0.98))"
                  : "rgba(15, 23, 42, 0.88)",
                border: `3px solid ${isAU ? COLORS.amber : COLORS.teal}`,
                boxShadow: isAU
                  ? `0 18px 42px rgba(0,0,0,0.5), 0 0 34px ${COLORS.amberGlow}`
                  : `0 14px 32px rgba(0,0,0,0.45), 0 0 22px ${COLORS.tealGlow}`,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 14,
                transform: `translateX(${x}px) translateY(${floatY}px) scale(${enter}) rotate(${tilt}deg)`,
                opacity: interpolate(enter, [0, 0.25], [0, 1], {
                  extrapolateRight: "clamp",
                }),
              }}
            >
              <div
                style={{
                  position: "relative",
                  borderRadius: 14,
                  overflow: "hidden",
                  boxShadow: "0 8px 20px rgba(0,0,0,0.45)",
                  border: "2px solid rgba(255,255,255,0.16)",
                }}
              >
                <span
                  className={`fi fi-${lower}`}
                  style={{
                    width: flagW,
                    height: flagH,
                    display: "block",
                  }}
                />
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    background:
                      "linear-gradient(135deg, rgba(255,255,255,0.22) 0%, transparent 48%)",
                  }}
                />
              </div>
              <div
                style={{
                  fontFamily: FONTS.display,
                  fontWeight: 700,
                  fontSize: list.length >= 3 ? 24 : 28,
                  color: isAU ? COLORS.amberBright : COLORS.white,
                  textAlign: "center",
                  lineHeight: 1.15,
                }}
              >
                {COUNTRY_NAMES[code] || code}
              </div>
            </div>

            {idx < list.length - 1 && (
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: "50%",
                  background: COLORS.surfaceSlate,
                  border: `2px solid ${COLORS.amber}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontFamily: FONTS.display,
                  fontWeight: 800,
                  fontSize: 20,
                  color: COLORS.amberBright,
                  transform: `scale(${spring({
                    frame: Math.max(0, frame - 14),
                    fps,
                    config: { damping: 10, stiffness: 200 },
                  })})`,
                }}
              >
                ↔
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
};
