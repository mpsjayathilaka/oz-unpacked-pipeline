import type { WordTiming } from "../types";
import type { StoryboardDataItem, StoryboardScene } from "./types";

export interface RawWordTimingLike {
  word?: string;
  start_ms?: number;
  end_ms?: number;
  text?: string;
  start?: number;
  end?: number;
}

export interface NormalizedWord {
  word: string;
  norm: string;
  start_ms: number;
  end_ms: number;
  startSec: number;
  endSec: number;
  startFrame: number;
  endFrame: number;
  globalIndex: number;
}

const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "your", "into", "over",
  "more", "most", "very", "just", "only", "than", "then", "when", "what", "will",
  "have", "been", "are", "was", "were", "can", "per", "pts", "pt", "sub", "band",
]);

const DIGIT_WORDS: Record<string, string[]> = {
  "0": ["zero"],
  "5": ["five"],
  "10": ["ten"],
  "15": ["fifteen"],
  "18": ["eighteen"],
  "20": ["twenty"],
  "24": ["twenty", "four"],
  "25": ["twenty", "five"],
  "30": ["thirty"],
  "32": ["thirty", "two"],
  "33": ["thirty", "three"],
  "39": ["thirty", "nine"],
  "40": ["forty"],
  "44": ["forty", "four"],
  "45": ["forty", "five"],
  "50": ["fifty"],
  "60": ["sixty"],
  "65": ["sixty", "five"],
  "70": ["seventy"],
  "75": ["seventy", "five"],
  "80": ["eighty"],
  "85": ["eighty", "five"],
  "90": ["ninety"],
  "95": ["ninety", "five"],
  "100": ["hundred"],
  "189": ["189", "one", "eight", "nine", "eighty"],
  "190": ["190", "one", "nine", "ninety"],
  "491": ["491", "four", "nine", "ninety"],
};

function cleanToken(s: string): string {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Normalize either compact `word_timings` (`{word, start_ms, end_ms}`) or legacy
 * `wordTimings` (`{text, start, end}`), falling back smoothly to even pacing across
 * `durationSec` when WordBoundary timestamps are absent.
 */
export function normalizeSceneWordTimings(
  scene: Pick<StoryboardScene, "word_timings" | "wordTimings" | "voiceover_text" | "durationSec" | "duration_sec">,
  fps: number
): NormalizedWord[] {
  const sourceList: RawWordTimingLike[] =
    scene.word_timings && scene.word_timings.length > 0
      ? scene.word_timings
      : scene.wordTimings && scene.wordTimings.length > 0
      ? scene.wordTimings
      : [];

  if (sourceList.length > 0) {
    const out: NormalizedWord[] = [];
    for (let i = 0; i < sourceList.length; i++) {
      const item = sourceList[i];
      const word = String(item.word ?? item.text ?? "").trim();
      if (!word) continue;
      const start_ms =
        typeof item.start_ms === "number"
          ? Math.max(0, Math.round(item.start_ms))
          : Math.max(0, Math.round((Number(item.start) || 0) * 1000));
      const end_ms =
        typeof item.end_ms === "number"
          ? Math.max(start_ms + 70, Math.round(item.end_ms))
          : Math.max(start_ms + 70, Math.round((Number(item.end) || start_ms / 1000 + 0.08) * 1000));
      const startSec = start_ms / 1000;
      const endSec = end_ms / 1000;
      out.push({
        word,
        norm: cleanToken(word),
        start_ms,
        end_ms,
        startSec,
        endSec,
        startFrame: Math.max(0, Math.round(startSec * fps)),
        endFrame: Math.max(1, Math.round(endSec * fps)),
        globalIndex: out.length,
      });
    }
    if (out.length > 0) return out;
  }

  // Smooth even-pacing fallback when WordBoundary timestamps are unavailable
  const fallbackWords = String(scene.voiceover_text || "")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
  const durMs = Math.max(
    1200,
    Math.round((Number(scene.durationSec || scene.duration_sec) || 6) * 1000)
  );
  if (fallbackWords.length === 0) return [];
  const stepMs = durMs / fallbackWords.length;
  return fallbackWords.map((word, idx) => {
    const start_ms = Math.round(idx * stepMs);
    const end_ms = Math.max(start_ms + 80, Math.round((idx + 1) * stepMs));
    return {
      word,
      norm: cleanToken(word),
      start_ms,
      end_ms,
      startSec: start_ms / 1000,
      endSec: end_ms / 1000,
      startFrame: Math.max(0, Math.round((start_ms / 1000) * fps)),
      endFrame: Math.max(1, Math.round((end_ms / 1000) * fps)),
      globalIndex: idx,
    };
  });
}

/**
 * Exact active spoken word index at `currentMs` (millisecond precision).
 * Returns -1 before speech begins or well after speech ends, and holds cleanly across
 * short inter-word pauses so captions never flicker back to word 0.
 */
export function getActiveWordIndex(
  words: NormalizedWord[],
  currentMs: number
): number {
  if (!words || words.length === 0) return -1;
  if (currentMs < words[0].start_ms - 60) return -1;
  const lastEnd = words[words.length - 1].end_ms;
  if (currentMs > lastEnd + 280) return -1;

  let activeIdx = 0;
  for (let i = 0; i < words.length; i++) {
    if (currentMs >= words[i].start_ms - 25) {
      activeIdx = i;
    } else {
      break;
    }
  }
  return activeIdx;
}

/** Extract searchable spoken keyword tokens (including number-word equivalents) from a phrase. */
export function extractSearchTokens(phrase: string): string[] {
  const tokens: string[] = [];
  const seen = new Set<string>();
  const add = (tok: string) => {
    const c = cleanToken(tok);
    if (c.length >= 2 && !STOPWORDS.has(c) && !seen.has(c)) {
      seen.add(c);
      tokens.push(c);
    }
  };

  for (const piece of String(phrase || "").split(/[^a-zA-Z0-9]+/)) {
    if (!piece) continue;
    add(piece);
    if (DIGIT_WORDS[piece]) {
      for (const dw of DIGIT_WORDS[piece]) add(dw);
    }
  }
  return tokens;
}

/**
 * Find the exact animation frame when any candidate spoken keyword occurs in `words`,
 * clamping safely to `[minFrame, maxFrame]` and falling back smoothly to `fallbackFrame`
 * if no keyword is present or timestamps are missing.
 */
export function findKeywordBeatFrame(
  words: NormalizedWord[],
  keywords: string[],
  fallbackFrame: number,
  opts?: { minFrame?: number; maxFrame?: number; leadFrames?: number }
): number {
  const minF = opts?.minFrame ?? 4;
  const maxF = opts?.maxFrame ?? 240;
  const lead = opts?.leadFrames ?? 2; // Slight visual anticipation (66ms) feels snappier

  if (!words || words.length === 0 || !keywords || keywords.length === 0) {
    return fallbackFrame;
  }

  const expanded: string[] = [];
  const seen = new Set<string>();
  for (const kw of keywords) {
    for (const tok of extractSearchTokens(kw)) {
      if (!seen.has(tok)) {
        seen.add(tok);
        expanded.push(tok);
      }
    }
  }
  if (expanded.length === 0) return fallbackFrame;

  for (const w of words) {
    if (!w.norm) continue;
    const hit = expanded.some(
      (k) =>
        w.norm === k ||
        (k.length >= 4 && (w.norm.startsWith(k) || k.startsWith(w.norm)))
    );
    if (hit) {
      const target = Math.max(0, w.startFrame - lead);
      if (target >= minF && target <= maxF) {
        return target;
      }
      return Math.max(minF, Math.min(maxF, target));
    }
  }

  return fallbackFrame;
}

/**
 * Resolve frame-synced beat start frames for an ordered list of visual items
 * (bars, cards, chart milestones, timeline nodes, boosters, or cities).
 * Matches each item's label/value against spoken `words`, enforcing clean monotonic
 * pacing and falling back smoothly to evenly staggered frames for unmatched items.
 */
export function resolveItemBeatFrames(
  words: NormalizedWord[],
  items: Array<Pick<StoryboardDataItem, "label" | "value"> | string>,
  defaultStartFrame: number,
  defaultStepFrames: number,
  maxFrame: number
): number[] {
  const count = items.length;
  if (count === 0) return [];

  const matched: Array<number | null> = items.map((item) => {
    const phrase =
      typeof item === "string"
        ? item
        : `${item.label || ""} ${item.value || ""}`;
    const tokens = extractSearchTokens(phrase);
    if (tokens.length === 0 || words.length === 0) return null;

    for (const w of words) {
      if (!w.norm) continue;
      const hit = tokens.some(
        (k) =>
          w.norm === k ||
          (k.length >= 4 && (w.norm.startsWith(k) || k.startsWith(w.norm)))
      );
      if (hit) {
        return Math.max(4, Math.min(maxFrame, Math.max(0, w.startFrame - 2)));
      }
    }
    return null;
  });

  // Blend exact spoken keyword matches with smooth monotonic pacing so nothing stalls or clumps
  const resolved: number[] = [];
  for (let i = 0; i < count; i++) {
    const fallback = Math.min(maxFrame, defaultStartFrame + i * defaultStepFrames);
    const hit = matched[i];
    if (hit !== null) {
      const prev = i > 0 ? resolved[i - 1] : -1;
      resolved.push(prev >= 0 && hit < prev + 4 ? Math.min(maxFrame, prev + 6) : hit);
    } else if (i > 0) {
      resolved.push(Math.min(maxFrame, Math.max(fallback, resolved[i - 1] + defaultStepFrames)));
    } else {
      resolved.push(fallback);
    }
  }
  return resolved;
}

/** Convert NormalizedWord[] into compact caption chunks preserving each word's exact `globalIndex`. */
export interface IndexedCaptionChunk {
  words: NormalizedWord[];
  start_ms: number;
  end_ms: number;
}

export function buildIndexedCaptionChunks(
  words: NormalizedWord[],
  maxWordsPerChunk: number,
  maxCharsPerChunk: number
): IndexedCaptionChunk[] {
  const chunks: IndexedCaptionChunk[] = [];
  let cur: NormalizedWord[] = [];
  let chars = 0;

  for (const w of words) {
    const nextChars = chars + w.word.length + (cur.length ? 1 : 0);
    if (
      cur.length >= maxWordsPerChunk ||
      (cur.length >= Math.max(2, maxWordsPerChunk - 1) && nextChars > maxCharsPerChunk)
    ) {
      chunks.push({
        words: cur,
        start_ms: cur[0].start_ms,
        end_ms: cur[cur.length - 1].end_ms,
      });
      cur = [w];
      chars = w.word.length;
    } else {
      cur.push(w);
      chars = nextChars;
    }
  }
  if (cur.length > 0) {
    chunks.push({
      words: cur,
      start_ms: cur[0].start_ms,
      end_ms: cur[cur.length - 1].end_ms,
    });
  }

  for (let i = 0; i < chunks.length - 1; i++) {
    if (chunks[i + 1].start_ms - chunks[i].end_ms < 320) {
      chunks[i].end_ms = chunks[i + 1].start_ms;
    }
  }
  return chunks;
}

/** Helper to check whether speech is active at `currentMs` using exact word boundaries. */
export function isSpeechActiveAtMs(
  words: NormalizedWord[],
  currentMs: number,
  fallbackDurationMs: number
): boolean {
  if (!words || words.length === 0) {
    return currentMs < fallbackDurationMs;
  }
  return words.some((w) => currentMs >= w.start_ms - 50 && currentMs <= w.end_ms + 90);
}

/** Helper converting legacy WordTiming[] if needed. */
export function toLegacyWordTimings(words: NormalizedWord[]): WordTiming[] {
  return words.map((w) => ({
    word: w.word,
    start_ms: w.start_ms,
    end_ms: w.end_ms,
    text: w.word,
    start: w.startSec,
    end: w.endSec,
  }));
}
