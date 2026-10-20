// ========================
// Word Types
// ========================

export type WordType = 'word' | 'symbol' | 'number';

export type WordStatus = 'pending' | 'correct' | 'wrong' | 'skipped';

export interface Word {
  id: string;
  raw: string;        // Original token: "morning,"
  word: string;       // Clean word: "morning"
  type: WordType;
  input: string;      // What the user has typed so far
  status: WordStatus;
  nextSpace: boolean;  // Whether there's a space after this word
}

// ========================
// Segment (a sentence with audio)
// ========================

export interface Segment {
  id: string;
  startTime: number;
  endTime: number;
  text: string;
  translation: string;
  audioClipUrl?: string;
  words: Word[];      // Parsed words from text
}

// ========================
// Practice Data (input JSON)
// ========================

export interface PracticeData {
  id: string;
  title: string;
  titleTranslation?: string;
  audioUrl?: string;
  segments: SegmentInput[];
}

/** Raw segment input before parsing */
export interface SegmentInput {
  id: string;
  startTime: number;
  endTime: number;
  text: string;
  translation: string;
  audioClipUrl?: string;
}

// ========================
// Statistics
// ========================

export interface Stats {
  totalWords: number;
  correctWords: number;
  wrongWords: number;
  accuracy: number;        // Percentage
  timeSpent: number;       // Seconds
  wordsPerMinute: number;
}

// ========================
// Progress (localStorage)
// ========================

export interface Progress {
  segmentIndex: number;
  wordIndex: number;
  charIndex: number;
  stats: {
    correct: number;
    wrong: number;
    wrongWordsSet: string[];
  };
  timeSpent: number;
  savedAt: string;
}

// ========================
// Word Lookup (Dictionary API)
// ========================

export interface DictionaryPhonetic {
  text?: string;
  audio?: string;
}

export interface DictionaryDefinition {
  definition: string;
  example?: string;
  synonyms?: string[];
  antonyms?: string[];
}

export interface DictionaryMeaning {
  partOfSpeech: string;
  definitions: DictionaryDefinition[];
}

export interface DictionaryEntry {
  word: string;
  phonetic?: string;
  phonetics: DictionaryPhonetic[];
  meanings: DictionaryMeaning[];
}

// ========================
// Practice Mode
// ========================

export type PracticeMode = 'follow' | 'dictation';

// ========================
// Settings
// ========================

export interface Settings {
  mode: PracticeMode;
  showTranslation: boolean;
  keyboardSoundEnabled: boolean;
  audioSpeed: number;
  audioVolume: number;
}

export interface AppSettings {
  defaultPlaybackSpeed: 0.75 | 1 | 1.25 | 1.5;
  defaultVolume: number;
  autoPlayOnSegmentChange: boolean;
  defaultMode: PracticeMode;
  showTranslationDefault: boolean;
  keyboardSoundEnabled: boolean;
  allowHoverTipDefault: boolean;
  fontSize: 'sm' | 'md' | 'lg';
  audioModeDefault: 'continuous' | 'segmented';
}
