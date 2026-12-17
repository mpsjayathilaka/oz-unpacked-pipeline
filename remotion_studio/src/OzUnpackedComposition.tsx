import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Audio,
  interpolate,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { slide as slideTransition } from "@remotion/transitions/slide";
import { wipe as wipeTransition } from "@remotion/transitions/wipe";
import {
  CharacterMood,
  COLORS,
  FONTS,
  INTRO_FRAMES,
  OUTRO_FRAMES,
  OzUnpackedProps,
  TRANSITION_FRAMES,
} from "./types";
import { AnimatedBackground } from "./components/AnimatedBackground";
import { computeCueSchedule } from "./components/AnimatedStickerLayer";
import { HostCommentaryStrip } from "./components/HostCharacter";
import { IntroScene } from "./components/IntroScene";
import { KineticCaptions } from "./components/KineticCaptions";
import { OutroScene } from "./components/OutroScene";
import { SlideScene } from "./components/SlideScene";

export const OzUnpackedComposition: React.FC<OzUnpackedProps> = ({
  article,
  generated,
  audioDuration,
  audioFile,
  newsPhotoFile,
  wordTimings,
  bgmFile,
  whooshFile,
  popFile,
  dateLabel,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const slides = generated.slides || [];
  const totalSteps = 1 + slides.length + 1;

  const nTransitions = slides.length + 1;
  const rawTotalFrames = durationInFrames + nTransitions * TRANSITION_FRAMES;
  const introFrames = INTRO_FRAMES;
  const outroFrames = OUTRO_FRAMES;
  const slidesBudget = Math.max(
    rawTotalFrames - introFrames - outroFrames,
    slides.length * 45
  );
  const perSlideBase =
    slides.length > 0 ? Math.floor(slidesBudget / slides.length) : 0;

  const slideDurations = slides.map((_, idx) =>
    idx === slides.length - 1
      ? slidesBudget - perSlideBase * (slides.length - 1)
      : perSlideBase
  );

  const sceneStarts: number[] = [0];
  let cursor = introFrames - TRANSITION_FRAMES;
  for (let i = 0; i < slides.length; i++) {
    sceneStarts.push(cursor);
    cursor += slideDurations[i] - TRANSITION_FRAMES;
  }
  const outroStartFrame = cursor;
  sceneStarts.push(outroStartFrame);

  const cueHits = useMemo(
    () =>
      computeCueSchedule(
        slides,
        sceneStarts,
        slideDurations,
        wordTimings,
        fps
      ),
    [slides, sceneStarts, slideDurations, wordTimings, fps]
  );

  let activeStep = 0;
  for (let i = 0; i < sceneStarts.length; i++) {
    if (frame >= sceneStarts[i]) {
      activeStep = i;
    }
  }

  const isIntro = activeStep === 0;
  const isOutro = activeStep === totalSteps - 1;
  const activeSlide = !isIntro && !isOutro ? slides[activeStep - 1] : null;
  const leadSlide = slides[0];

  const activeMood: CharacterMood = isOutro
    ? "happy"
    : activeSlide
    ? activeSlide.character_mood
    : "explaining";

  const activeReaction = isOutro
    ? "Tell us below!"
    : activeSlide?.sam_reaction || (isIntro ? "Big news!" : "Watch this!");

  const activeTags = isOutro
    ? ["OZ UNPACKED", "DAILY AUS", "DEBATE"]
    : activeSlide?.floating_tags || leadSlide?.floating_tags || ["AUS NEWS", "BRIEFING"];

  const currentTime = frame / fps;
  const isSpeaking =
    !isOutro &&
    (wordTimings && wordTimings.length > 0
      ? wordTimings.some(
          (w) => currentTime >= w.start - 0.05 && currentTime <= w.end + 0.06
        )
      : currentTime < audioDuration);

  const progressPct = Math.min(
    100,
    Math.max(0, (frame / Math.max(1, durationInFrames - 1)) * 100)
  );

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.bgNavy }}>
      {/* Living Dual-Layer Parallax Studio Background */}
      <AnimatedBackground />

      {/* Main Crisp Voiceover Audio Track */}
      {audioFile && <Audio src={staticFile(audioFile)} volume={1.0} />}

      {/* Subtle Ambient News/Tech BGM Bed (~8% / -24dB under voiceover, gentle swell in Outro) */}
      {bgmFile && (
        <Audio
          src={staticFile(bgmFile)}
          volume={(f) => {
            const fadeIn = interpolate(f, [0, 15], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            });
            const fadeOut = interpolate(
              f,
              [Math.max(0, durationInFrames - 16), durationInFrames],
              [1, 0],
              { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
            );
            const outroSwell = interpolate(
              f,
              [outroStartFrame - 6, outroStartFrame + 10],
              [0.08, 0.14],
              { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
            );
            return outroSwell * fadeIn * fadeOut;
          }}
        />
      )}

      {/* Pattern-Interrupt Opening Badge Slam Pop */}
      {popFile && (
        <Sequence from={1} durationInFrames={14}>
          <Audio src={staticFile(popFile)} volume={0.16} />
        </Sequence>
      )}

      {/* Subtle Whoosh Sound Effects on Scene & Outro Transitions */}
      {whooshFile &&
        sceneStarts.slice(1).map((startFrame, idx) => (
          <Sequence
            key={`whoosh-${idx}`}
            from={Math.max(0, startFrame - 2)}
            durationInFrames={22}
          >
            <Audio src={staticFile(whooshFile)} volume={0.22} />
          </Sequence>
        ))}

      {/* Subtle Pop Sound Effects Synced to Cue Hits & Outro CTA */}
      {popFile &&
        cueHits.map((hit) => (
          <Sequence
            key={hit.id}
            from={Math.max(0, hit.startFrame)}
            durationInFrames={14}
          >
            <Audio src={staticFile(popFile)} volume={0.13} />
          </Sequence>
        ))}
      {popFile && (
        <Sequence from={Math.max(0, outroStartFrame + 8)} durationInFrames={14}>
          <Audio src={staticFile(popFile)} volume={0.15} />
        </Sequence>
      )}

      {/* Scene Sequence: 1.5s Pattern-Interrupt Intro -> Full-Bleed Rich Slides -> 2.0s CTA Outro */}
      <TransitionSeries>
        <TransitionSeries.Sequence durationInFrames={introFrames}>
          <IntroScene
            hook={generated.hook}
            source={article.source}
            newsPhotoFile={newsPhotoFile}
            leadCountries={leadSlide?.countries?.length ? leadSlide.countries : ["AU"]}
          />
        </TransitionSeries.Sequence>

        {slides.map((s, idx) => (
          <React.Fragment key={`slide-${idx}`}>
            {idx % 2 === 0 ? (
              <TransitionSeries.Transition
                presentation={slideTransition({ direction: "from-right" })}
                timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
              />
            ) : (
              <TransitionSeries.Transition
                presentation={wipeTransition({ direction: "from-left" })}
                timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
              />
            )}
            <TransitionSeries.Sequence durationInFrames={slideDurations[idx]}>
              <SlideScene
                slide={s}
                slideNumber={idx + 1}
                newsPhotoFile={newsPhotoFile}
              />
            </TransitionSeries.Sequence>
          </React.Fragment>
        ))}

        <TransitionSeries.Transition
          presentation={wipeTransition({ direction: "from-right" })}
          timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
        />
        <TransitionSeries.Sequence durationInFrames={outroFrames}>
          <OutroScene
            ctaQuestion={generated.cta_question || "What do you make of this?"}
          />
        </TransitionSeries.Sequence>
      </TransitionSeries>

      {/* Persistent Top Animated Progress Bar */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 14,
          background: "rgba(30, 41, 59, 0.78)",
          zIndex: 40,
        }}
      >
        <div
          style={{
            width: `${progressPct}%`,
            height: "100%",
            background: `linear-gradient(90deg, ${COLORS.tealBright} 0%, ${COLORS.amber} 100%)`,
            boxShadow: `0 0 18px ${COLORS.amberGlow}`,
            borderTopRightRadius: 8,
            borderBottomRightRadius: 8,
          }}
        />
      </div>

      {/* Persistent Top Broadcast Header Bar */}
      <div
        style={{
          position: "absolute",
          top: 74,
          left: 52,
          right: 52,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          zIndex: 35,
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            padding: "11px 22px",
            borderRadius: 999,
            background: "rgba(15, 23, 42, 0.92)",
            border: `2.5px solid ${COLORS.teal}`,
            boxShadow: `0 10px 26px rgba(0,0,0,0.45), 0 0 18px ${COLORS.tealGlow}`,
          }}
        >
          <div
            style={{
              width: 14,
              height: 14,
              borderRadius: "50%",
              background: COLORS.amber,
              boxShadow: `0 0 12px ${COLORS.amber}`,
              transform: `scale(${0.85 + 0.25 * Math.sin(frame / 6)})`,
            }}
          />
          <span
            style={{
              fontFamily: FONTS.display,
              fontWeight: 800,
              fontSize: 26,
              color: COLORS.white,
              letterSpacing: "0.06em",
            }}
          >
            OZ UNPACKED
          </span>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "10px 20px",
            borderRadius: 999,
            background: "rgba(15, 23, 42, 0.84)",
            border: `1.5px solid ${COLORS.borderSlate}`,
          }}
        >
          <span
            style={{
              fontFamily: FONTS.display,
              fontWeight: 700,
              fontSize: 21,
              color: COLORS.muted,
              letterSpacing: "0.06em",
            }}
          >
            {dateLabel}
          </span>
          <span style={{ color: COLORS.borderSlate }}>|</span>
          <span
            style={{
              fontFamily: FONTS.display,
              fontWeight: 800,
              fontSize: 21,
              color: COLORS.tealBright,
            }}
          >
            {String(activeStep + 1).padStart(2, "0")} /{" "}
            {String(totalSteps).padStart(2, "0")}
          </span>
        </div>
      </div>

      {/* LOWER FULL-WIDTH HOST COMMENTARY STRIP (2.2x Larger Sam + Speech Bubble + Waveform + Chips) */}
      <HostCommentaryStrip
        mood={activeMood}
        isSpeaking={isSpeaking}
        reactionText={activeReaction}
        tags={activeTags}
        sceneKey={activeStep}
      />

      {/* Centered Lower-Third Word-by-Word Highlighted Kinetic Captions */}
      <KineticCaptions
        wordTimings={wordTimings}
        scriptFallback={generated.voiceover_script}
        audioDuration={audioDuration}
      />

      {/* Subtle Bottom Source Attribution (Strictly Above Reels/Shorts Bottom UI) */}
      <div
        style={{
          position: "absolute",
          bottom: 248,
          left: 52,
          right: 52,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          zIndex: 25,
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            fontFamily: FONTS.body,
            fontWeight: 600,
            fontSize: 22,
            color: COLORS.muted,
            letterSpacing: "0.05em",
          }}
        >
          SOURCE: {article.source.toUpperCase()}
          {newsPhotoFile ? `  •  PHOTO: ${article.source.toUpperCase()}` : ""}
        </div>

        <div style={{ display: "flex", gap: 8 }}>
          {Array.from({ length: totalSteps }).map((_, idx) => (
            <div
              key={idx}
              style={{
                width: idx === activeStep ? 34 : 13,
                height: 8,
                borderRadius: 999,
                background:
                  idx < activeStep
                    ? COLORS.teal
                    : idx === activeStep
                    ? COLORS.amber
                    : "rgba(148, 163, 184, 0.35)",
              }}
            />
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};
