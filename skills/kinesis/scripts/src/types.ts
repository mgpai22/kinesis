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
  chapters: Chapter[];
  subject?: string;
  topic?: string;
  video?: string;   // a series video id, or digest; final records the published path for it in the subject's made.json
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
