// Shared contract for every kinesis module. storyboard.json is strict JSON with this shape.

export const DEFAULT_VOICE = '1892a009ee39412b9eb6f6c9fc3b735a';
export const DEFAULT_MODEL = 's2.1-pro';
export const DEFAULT_TONE = '[warm, curious]';

export type Mood = 'calm' | 'curious' | 'tense' | 'resolve';

export interface Chapter {
  id: string;
  title: string;
  scene?: string;               // relative to work dir; default scenes/<id>.html
  visual?: string;
  narration: string | string[];
  takeaway?: string;
  min?: number;
  hold?: number;
  keyframes?: number[];
  text: string;                 // filled by loadSB: narration joined with ' '
  mood?: Mood;                  // music mood of this chapter; default storyboard music.mood
  plan?: string;                // hash of the plan.json entry this chapter was last written from (set by plan done)
  quiz?: QuizCard[];            // opt-in: questions for `kinesis lesson`; absent changes nothing
}

// One question about a chapter's idea. `pause` and `replay` name {cue}s of that chapter's narration.
// A replay runs from its cue to the next cue (or the chapter end); without one it is the whole chapter.
export type QuizKind = 'predict' | 'explain' | 'apply' | 'spot';
export interface QuizOption { text: string; correct?: true; why?: string; replay?: string }   // wrong options are misconceptions and need `why`
export interface QuizCard {
  kind: QuizKind;
  id?: string;                  // stable within the chapter; default <kind>-<n>, n counting cards of that kind
  prompt: string;
  pause?: string;               // predict: the reveal's cue; the still is the frame just before it
  answer?: string;              // predict: what happens (required); explain, apply: optional model answer
  points?: string[];            // self-grade checklist; required for explain and apply
  replay?: string;              // default for predict: `pause`
  options?: QuizOption[];       // spot: exactly one `correct`
}

export interface Storyboard {
  title: string;
  slug: string;
  style: '3blue' | 'plain';
  voice: string;                // Fish reference_id
  model: string;                // Fish TTS model header
  tone: string;                 // prepended to each chapter take; '' disables
  lead: number;
  tail: number;
  chrome: { chapterTitle?: boolean; progress?: boolean };
  captions: { burn?: boolean };
  music: { enabled: boolean; volume: number; seed?: number; mood?: Mood; file?: string };   // file: own track, relative to work dir or absolute; overrides seed and moods
  unslop?: { allow?: string[] };   // words that are real terms of the subject, exempt from the references/unslop.md check
  chapters: Chapter[];
}

// work/audio/<id>/<gen>/take.json. Times are seconds from the start of that chapter's take (no lead added).
export interface TakeWord { t: number; end: number; text: string; display?: string; ambiguous?: true }   // text = norm; display = author's token (captions); ambiguous = TTS timestamps lost an occurrence of this adjacent repeat
export interface TakeCheck { wer: number; missingCues: string[]; cueDrift: number; ok: boolean; retried: boolean }
export interface Take {
  source: string;               // fishTextHash of the text that produced this take; render rejects a take whose source != current
  words: TakeWord[];
  cues: Record<string, number>;
  speech: number;               // wav duration
  model: string;
  voice: string;
  asr?: TakeWord[];             // ASR words of this take, kept so a cue move can be rechecked without a network call
  check?: TakeCheck;
}
