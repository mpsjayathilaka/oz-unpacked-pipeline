import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ScenePalette, STYLE_GUIDE } from "../storyboard/types";

export type ArticulatedSamPose =
  | "walking_in"
  | "pointing_at_graph"
  | "surprised_jump"
  | "thinking_tilt"
  | "celebrating";

export function mapToArticulatedPose(rawPose?: string): ArticulatedSamPose {
  const key = String(rawPose || "").trim().toLowerCase();
  if (key === "walking_in" || key === "idle") return "walking_in";
  if (key === "pointing_at_graph" || key === "pointing") return "pointing_at_graph";
  if (key === "surprised_jump" || key === "surprised" || key === "shocked") return "surprised_jump";
  if (key === "thinking_tilt" || key === "idea" || key === "thinking") return "thinking_tilt";
  if (key === "celebrating" || key === "happy") return "celebrating";
  return "pointing_at_graph";
}

interface SamRigProps {
  pose?: string;
  isSpeaking: boolean;
  palette: ScenePalette;
  height?: number;
  note?: string;
  flipX?: boolean;
  compactBubble?: boolean;
}

/**
 * Articulated Full-Body SVG Character Rig for Sam:
 * - Independent animated joints: torso (breathing), head (tilt/bob), blinking eyes,
 *   expressive eyebrows/mouth (lip-sync + jaw drop), left/right arms, legs, and dynamic props.
 * - Dynamic states: walking_in, pointing_at_graph, surprised_jump, thinking_tilt, celebrating.
 */
export const SamRig: React.FC<SamRigProps> = ({
  pose,
  isSpeaking,
  palette,
  height = 350,
  note,
  flipX = false,
  compactBubble = false,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const activePose = mapToArticulatedPose(pose);

  const enter = spring({
    frame,
    fps,
    config: { damping: 12, stiffness: 150, mass: 0.75 },
  });

  // Continuous natural breathing + eye blink cycle
  const breatheY = Math.sin(frame / 14) * 2.4;
  const blinkCycle = frame % 108;
  const isBlinking =
    activePose !== "surprised_jump" &&
    (blinkCycle === 62 || blinkCycle === 63 || blinkCycle === 64);

  // Speech mouth openness oscillation
  const speakOpen = isSpeaking ? 0.5 + 0.5 * Math.sin(frame * 0.85) : 0;

  // Pose-specific joint kinematics
  let bodyX = 0;
  let bodyY = breatheY;
  let headRot = Math.sin(frame / 18) * 2.5;
  let leftArmRot = 12 + Math.sin(frame / 16) * 4;
  let rightArmRot = -12 - Math.sin(frame / 16) * 4;
  let leftLegRot = 0;
  let rightLegRot = 0;
  let leftBrowDy = 0;
  let rightBrowDy = 0;

  if (activePose === "walking_in") {
    const walkProgress = Math.min(1, frame / 34);
    const stride = walkProgress < 1 ? Math.sin(frame * 0.42) * 24 : Math.sin(frame / 20) * 2;
    bodyX = interpolate(walkProgress, [0, 1], [-120, 0]);
    bodyY = (walkProgress < 1 ? -Math.abs(Math.sin(frame * 0.42)) * 9 : 0) + breatheY;
    leftLegRot = stride;
    rightLegRot = -stride;
    leftArmRot = -stride * 0.8 + 8;
    rightArmRot = stride * 0.6 - 10;
  } else if (activePose === "pointing_at_graph") {
    headRot = -4 + Math.sin(frame / 16) * 2.5;
    leftArmRot = 18 + Math.sin(frame / 14) * 4;
    // Right arm extended cleanly toward graph on the right with subtle emphasis pulse
    rightArmRot = -112 + Math.sin(frame / 9) * 6;
    leftBrowDy = -2;
  } else if (activePose === "surprised_jump") {
    const jumpSpring = spring({
      frame: Math.max(0, frame - 6),
      fps,
      config: { damping: 7, stiffness: 210, mass: 0.65 },
    });
    const jumpArc = Math.sin(Math.min(1, Math.max(0, (frame - 6) / 22)) * Math.PI);
    bodyY = -jumpArc * 34 + (1 - jumpSpring) * 14 + breatheY;
    headRot = -8 * jumpArc + Math.sin(frame / 7) * 2;
    leftArmRot = 128 + jumpArc * 22;
    rightArmRot = -128 - jumpArc * 22;
    leftLegRot = -14 * jumpArc;
    rightLegRot = 14 * jumpArc;
    leftBrowDy = -6;
    rightBrowDy = -6;
  } else if (activePose === "thinking_tilt") {
    headRot = 9 + Math.sin(frame / 22) * 2;
    leftArmRot = 16;
    // Right hand raised to chin
    rightArmRot = -146 + Math.sin(frame / 18) * 3;
    leftBrowDy = -3.5;
    rightBrowDy = 1.5;
  } else if (activePose === "celebrating") {
    const bounce = Math.abs(Math.sin(frame / 8)) * 12;
    bodyY = -bounce + breatheY;
    headRot = Math.sin(frame / 8) * 5;
    leftArmRot = 148 + Math.sin(frame / 6) * 12;
    rightArmRot = -148 - Math.sin(frame / 6) * 12;
    leftLegRot = -8 * Math.sin(frame / 8);
    rightLegRot = 8 * Math.sin(frame / 8);
    leftBrowDy = -4;
    rightBrowDy = -4;
  }

  const width = Math.round(height * 0.72);
  const bubblePop = spring({
    frame: Math.max(0, frame - 10),
    fps,
    config: { damping: 13, stiffness: 200 },
  });

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        position: "relative",
        transform: `translateX(${bodyX.toFixed(1)}px) scale(${0.86 + enter * 0.14})`,
        opacity: enter,
      }}
    >
      {/* Speech Bubble Callout above Sam */}
      {note && (
        <div
          style={{
            marginBottom: compactBubble ? 4 : 8,
            padding: compactBubble ? "7px 14px" : "11px 22px",
            borderRadius: compactBubble ? 14 : 18,
            background: palette.cardBg,
            border: `2px solid ${palette.accent}`,
            boxShadow: palette.cardShadow,
            maxWidth: compactBubble ? 230 : 320,
            textAlign: "center",
            position: "relative",
            transform: `scale(${0.84 + bubblePop * 0.16}) translateY(${(1 - bubblePop) * 12}px)`,
            opacity: bubblePop,
          }}
        >
          <span
            style={{
              fontFamily: STYLE_GUIDE.fontHeading,
              fontWeight: 800,
              fontSize: compactBubble ? 16 : 20,
              lineHeight: 1.2,
              color: palette.textPrimary,
            }}
          >
            {note}
          </span>
        </div>
      )}

      {/* Full-Body Articulated SVG Rig */}
      <svg
        width={width}
        height={height}
        viewBox="0 0 260 360"
        fill="none"
        style={{
          overflow: "visible",
          transform: flipX ? "scaleX(-1)" : undefined,
        }}
      >
        {/* Ground Contact Shadow (scales inversely with jump height!) */}
        <ellipse
          cx="130"
          cy="340"
          rx={Math.max(36, 62 + bodyY * 0.5)}
          ry={11}
          fill={palette.isLight ? "rgba(15, 23, 42, 0.14)" : "rgba(0, 0, 0, 0.42)"}
        />

        {/* Celebrating Confetti Burst */}
        {activePose === "celebrating" &&
          [
            { dx: -75, dy: -28, c: STYLE_GUIDE.amber, r: 6 },
            { dx: 82, dy: -36, c: STYLE_GUIDE.mint, r: 7 },
            { dx: -52, dy: -66, c: STYLE_GUIDE.coral, r: 5 },
            { dx: 58, dy: -70, c: STYLE_GUIDE.amber, r: 6 },
            { dx: 0, dy: -82, c: STYLE_GUIDE.mint, r: 5 },
          ].map((cf, i) => {
            const burst = spring({
              frame: Math.max(0, (frame + i * 3) % 45),
              fps,
              config: { damping: 14, stiffness: 120 },
            });
            return (
              <circle
                key={i}
                cx={130 + cf.dx * burst}
                cy={95 + cf.dy * burst + burst * burst * 28}
                r={cf.r}
                fill={cf.c}
                opacity={1 - burst * 0.65}
              />
            );
          })}

        {/* Thinking Floating Lightbulb & Question Mark */}
        {activePose === "thinking_tilt" && (
          <g
            transform={`translate(198, ${34 + Math.sin(frame / 10) * 6})`}
          >
            <circle cx="0" cy="0" r="24" fill={STYLE_GUIDE.amber} fillOpacity="0.22" />
            <circle cx="0" cy="-2" r="14" fill={STYLE_GUIDE.amber} />
            <rect x="-5" y="11" width="10" height="6" rx="2" fill="#94A3B8" />
            <path
              d="M0 -24 V-30 M18 -14 L23 -18 M-18 -14 L-23 -18"
              stroke={STYLE_GUIDE.amber}
              strokeWidth="3"
              strokeLinecap="round"
            />
          </g>
        )}

        {/* Surprised Shock Marks */}
        {activePose === "surprised_jump" && (
          <g transform={`translate(204, ${46 + bodyY * 0.5})`}>
            <circle cx="0" cy="0" r="20" fill={STYLE_GUIDE.coral} />
            <rect x="-3" y="-11" width="6" height="13" rx="3" fill="#FFFFFF" />
            <circle cx="0" cy="8" r="3.4" fill="#FFFFFF" />
          </g>
        )}

        {/* MAIN ARTICULATED BODY GROUP */}
        <g transform={`translate(0, ${bodyY.toFixed(2)})`}>
          {/* LEFT LEG */}
          <g transform={`rotate(${leftLegRot.toFixed(1)} 110 236)`}>
            <rect x="97" y="232" width="24" height="86" rx="12" fill="#1E293B" />
            {/* Shoe */}
            <path d="M95 314 H128 C134 314 136 324 128 326 H95 Z" fill="#F8FAFC" />
            <rect x="95" y="322" width="35" height="5" rx="2.5" fill={palette.accent} />
          </g>

          {/* RIGHT LEG */}
          <g transform={`rotate(${rightLegRot.toFixed(1)} 150 236)`}>
            <rect x="139" y="232" width="24" height="86" rx="12" fill="#0F172A" />
            {/* Shoe */}
            <path d="M137 314 H172 C178 314 180 324 172 326 H137 Z" fill="#F8FAFC" />
            <rect x="137" y="322" width="36" height="5" rx="2.5" fill={palette.accent} />
          </g>

          {/* LEFT ARM (with optional briefcase/suitcase when walking_in!) */}
          <g transform={`rotate(${leftArmRot.toFixed(1)} 88 154)`}>
            <rect x="66" y="146" width="22" height="72" rx="11" fill="#0D9488" />
            <circle cx="77" cy="222" r="11" fill="#FDBA74" />
            {activePose === "walking_in" && (
              <g transform="translate(46, 224)">
                <rect x="0" y="6" width="56" height="40" rx="8" fill="#B45309" stroke="#F59E0B" strokeWidth="2.5" />
                <path d="M18 6 V0 H38 V6" stroke="#F59E0B" strokeWidth="3.5" fill="none" />
                <rect x="23" y="22" width="10" height="8" rx="2" fill="#FDE68A" />
              </g>
            )}
          </g>

          {/* TORSO (Oz Unpacked Teal/Navy Smart Hoodie & Collar) */}
          <rect
            x="84"
            y="140"
            width="92"
            height="104"
            rx="28"
            fill="#10B981"
          />
          {/* Inner Shirt V-Neck + Oz Accent Badge */}
          <path d="M112 140 L130 166 L148 140 Z" fill="#0F172A" />
          <rect x="108" y="182" width="44" height="10" rx="5" fill="#0F172A" fillOpacity="0.28" />
          <circle cx="155" cy="172" r="7" fill={STYLE_GUIDE.amber} />

          {/* RIGHT ARM (Points at graph / hand to chin / raised celebrating) */}
          <g transform={`rotate(${rightArmRot.toFixed(1)} 172 154)`}>
            <rect x="172" y="146" width="22" height="74" rx="11" fill="#059669" />
            <circle cx="183" cy="224" r="11" fill="#FDBA74" />
            {/* Sleek Presenter Pointer Stick when pointing_at_graph */}
            {activePose === "pointing_at_graph" && (
              <g>
                <line
                  x1="183"
                  y1="230"
                  x2="183"
                  y2="278"
                  stroke={palette.accent}
                  strokeWidth="5"
                  strokeLinecap="round"
                />
                <circle cx="183" cy="280" r="7" fill={STYLE_GUIDE.amber} />
              </g>
            )}
          </g>

          {/* HEAD GROUP (Independent tilt & facial expressions) */}
          <g transform={`rotate(${headRot.toFixed(1)} 130 128)`}>
            {/* Neck */}
            <rect x="119" y="122" width="22" height="24" rx="8" fill="#F5A962" />
            {/* Ears */}
            <circle cx="84" cy="84" r="11" fill="#FDBA74" />
            <circle cx="176" cy="84" r="11" fill="#FDBA74" />
            {/* Head */}
            <rect x="86" y="34" width="88" height="96" rx="42" fill="#FDBA74" />
            {/* Styled Modern Hair */}
            <path
              d="M84 72 C84 30 106 18 134 20 C162 22 178 40 176 72 C164 52 146 46 128 48 C108 50 96 58 84 72 Z"
              fill="#0F172A"
            />
            <path
              d="M102 32 C116 14 152 16 164 34"
              stroke="#1E293B"
              strokeWidth="6"
              strokeLinecap="round"
            />

            {/* Eyebrows */}
            <path
              d={`M102 ${68 + leftBrowDy} Q112 ${63 + leftBrowDy} 122 ${68 + leftBrowDy}`}
              stroke="#0F172A"
              strokeWidth="4.5"
              strokeLinecap="round"
            />
            <path
              d={`M138 ${68 + rightBrowDy} Q148 ${63 + rightBrowDy} 158 ${68 + rightBrowDy}`}
              stroke="#0F172A"
              strokeWidth="4.5"
              strokeLinecap="round"
            />

            {/* Eyes (Natural Blink + Surprised Wide Eyes + Celebrating Happy Arcs) */}
            {activePose === "celebrating" ? (
              <>
                <path d="M104 84 Q112 75 120 84" stroke="#0F172A" strokeWidth="4.5" strokeLinecap="round" />
                <path d="M140 84 Q148 75 156 84" stroke="#0F172A" strokeWidth="4.5" strokeLinecap="round" />
              </>
            ) : isBlinking ? (
              <>
                <line x1="104" y1="84" x2="120" y2="84" stroke="#0F172A" strokeWidth="4" strokeLinecap="round" />
                <line x1="140" y1="84" x2="156" y2="84" stroke="#0F172A" strokeWidth="4" strokeLinecap="round" />
              </>
            ) : (
              <>
                <circle
                  cx="112"
                  cy="84"
                  r={activePose === "surprised_jump" ? 9.5 : 6.5}
                  fill={activePose === "surprised_jump" ? "#FFFFFF" : "#0F172A"}
                  stroke="#0F172A"
                  strokeWidth={activePose === "surprised_jump" ? 2.5 : 0}
                />
                <circle
                  cx="148"
                  cy="84"
                  r={activePose === "surprised_jump" ? 9.5 : 6.5}
                  fill={activePose === "surprised_jump" ? "#FFFFFF" : "#0F172A"}
                  stroke="#0F172A"
                  strokeWidth={activePose === "surprised_jump" ? 2.5 : 0}
                />
                {activePose === "surprised_jump" ? (
                  <>
                    <circle cx="112" cy="84" r="4" fill="#0F172A" />
                    <circle cx="148" cy="84" r="4" fill="#0F172A" />
                  </>
                ) : (
                  <>
                    <circle cx="114.5" cy="81.5" r="2.2" fill="#FFFFFF" />
                    <circle cx="150.5" cy="81.5" r="2.2" fill="#FFFFFF" />
                  </>
                )}
              </>
            )}

            {/* Nose */}
            <path d="M130 88 L127 97 H133" stroke="#D97706" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

            {/* Mouth (Surprised Jaw-Drop / Thinking Pursed / Speaking Lip-Sync / Warm Smile) */}
            {activePose === "surprised_jump" ? (
              <ellipse
                cx="130"
                cy="111"
                rx="11"
                ry={11 + speakOpen * 3}
                fill="#0F172A"
              />
            ) : activePose === "thinking_tilt" ? (
              <path
                d={isSpeaking ? `M119 109 Q130 ${114 + speakOpen * 5} 141 108` : "M120 110 Q130 107 140 110"}
                stroke="#0F172A"
                strokeWidth="4"
                strokeLinecap="round"
              />
            ) : isSpeaking ? (
              <path
                d={`M114 106 Q130 ${118 + speakOpen * 10} 146 106 Z`}
                fill="#0F172A"
              />
            ) : (
              <path
                d="M114 106 Q130 120 146 106"
                stroke="#0F172A"
                strokeWidth="4.5"
                strokeLinecap="round"
              />
            )}
          </g>
        </g>
      </svg>
    </div>
  );
};
