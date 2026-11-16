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
  /** TT-04: hồ sơ độ khó + phán quyết cá nhân hoá do backend cộng
   *  vào payload chi tiết (GET /api/practice/:articleId); null khi
   *  bài chưa tính được hồ sơ. */
  difficulty?: ArticleDifficultyInfo | null;
}

/**
 * TT-04 (thiết kế mục 6.1): độ khó của bài theo dataset + phán
 * quyết so với cấp hiệu lực của người đọc. level null = chưa đủ
 * bằng chứng chuẩn để kết luận cấp. verdict 'unknown' = không phán
 * quyết (cấp chưa rõ hoặc độ phủ chuẩn quá mỏng — nhãn là ước lượng).
 */
export interface ArticleDifficultyInfo {
  level: string | null;
  speechWpm: number | null;
  outsideRate: number | null;
  suggestedShare: number | null;
  standardCoverage: number | null;
  lowConfidence: boolean;
  verdict: 'fit' | 'slightly_hard' | 'too_hard' | 'unknown';
  effectiveLevel: string;
  levelSource: 'declared' | 'derived' | 'default';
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
  /** PM-01: chế độ gõ dấu câu của buổi đã lưu — khôi phục chỉ hợp lệ khi
   * khớp chế độ hiện tại (cách parse khác nhau làm vị trí từ lệch hẳn). */
  punctuationMode?: boolean;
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
// Word Lookup V2 (backend /api/wordchain/words/lookup?word=)
// Shape dùng chung cho WordLookup (Luyện tập) và WordPopup (Word Chain).
// Mọi trường mới đều cộng thêm (additive): backend cũ trả thiếu thì
// chuẩn hoá về null/false/[] — UI ẩn phần tương ứng, không vỡ.
// Đặc tả: dictionary-data/design/POPUP-FAMILY-DESIGN.md mục 3.2.
// ========================

export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';

export interface WordDefinition {
  pos: string;
  meaning_en: string;
  meaning_vi: string | null;
  example: string | null;
}

export interface FamilyMember {
  word: string;
  pos: string | null;
  gloss_vi: string | null;
  gloss_en: string | null;
  cefr_level: CefrLevel | null;
  level_inherited: boolean;
}

export interface WordFamilyInfo {
  root: string;
  root_cefr_level: CefrLevel | null;
  root_pos: string | null;
  root_gloss_vi: string | null;
  root_gloss_en: string | null;
  /** Thành viên (không gồm từ gốc), server đã sắp: CEFR tăng dần → alphabet. */
  members: FamilyMember[];
  /** Tổng số thành viên thật (>= members.length nếu server cắt). */
  total: number;
}

export interface WordFormInfo {
  /** Dạng người dùng vừa tra, vd "decided". */
  input_form: string;
  /** Từ gốc, vd "decide". Nội dung chính của response là của lemma này. */
  lemma: string;
  /** Nhãn dạng: 'past' | 'past_participle' | 'present_participle' | 'third_person' | 'plural' | 'comparative' | 'superlative' | ... */
  form_tag: string;
}

export interface WordLookupResult {
  word: string;
  phonetic: string | null;
  audio_url: string | null;
  /** Hệ số cân bằng âm lượng của audio_url (server trả `audioGain`,
   *  đợt cân bằng loudness 2026-11-04): 1 = nguyên mức, < 1 = bản thu
   *  to hơn mặt bằng nên hạ xuống khi phát. Payload cũ thiếu trường
   *  này -> chuẩn hoá về 1. */
  audio_gain: number;
  cefr_level: CefrLevel | null;
  /** CEFR GĐ1: true = cấp ƯỚC LƯỢNG do máy gán, chưa đối chiếu danh
   *  sách chuẩn — badge phải hiển thị phân biệt (dấu ~ + tooltip). */
  cefr_suggested: boolean;
  /** Truy vết nguồn cấp (migration 028): frame/evidence/efllex/
   *  family_inflection/family_derivation/freq_default/llm_suggested/
   *  unknown; null khi server chưa trả. */
  cefr_basis: string | null;
  level_inherited: boolean;
  family_root: string | null;
  definitions: WordDefinition[];
  family: WordFamilyInfo | null;
  form_of: WordFormInfo | null;
  /** Các biến hình chính của từ đang xem (chips tĩnh). */
  forms: string[];
  source: string | null;
  cached: boolean;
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

/** Skin tiếng gõ phím tổng hợp bằng WebAudio (gói âm thanh 2026-10-26). */
export type KeySoundSkin = 'laptop' | 'mechanical' | 'deep';

/**
 * Hành động điều khiển ở trang luyện có phím tắt gán được (đợt phím
 * tắt tự sửa 2026-10-26, học từ TypeWords). Chỉ gồm các hành động
 * THẬT của trang luyện — xem utils/shortcuts.ts để biết vì sao các
 * phím gõ nội dung/engine không bao giờ nằm trong danh sách này.
 */
export type ShortcutActionId = 'replay' | 'hint' | 'playPause' | 'prevSentence' | 'nextSentence' | 'toggleChrome' | 'toggleRail';

/**
 * Bảng gán phím tắt: mỗi hành động → MỘT tổ hợp đã chuẩn hoá
 * (vd 'Tab', 'Escape', 'Ctrl+ArrowRight') hoặc null = chưa gán.
 */
export type ShortcutMap = Record<ShortcutActionId, string | null>;

/**
 * Bộ tuỳ chỉnh hiển thị luyện gõ (TYPING-DISPLAY, user duyệt Cách 1
 * theo nấc 2026-11-04): chỉ áp cho vùng gõ ở trang Practice. Màu mang
 * ý nghĩa (đúng/sai/cảnh báo hoa-thường) KHÔNG nằm trong bộ này — đổi
 * các màu đó là phá hệ thống phản hồi.
 */
export type TypingDisplayFont = 'georgia' | 'lora' | 'sans' | 'mono';
/** Màu chữ nền — phần chữ chưa mang trạng thái đúng/sai. */
export type TypingDisplayBaseColor = 'white' | 'warm' | 'silver' | 'ice';
/** Độ đậm theo nấc cho chữ ở các trạng thái gõ. */
export type TypingDisplayWeight = 'normal' | 'medium' | 'bold';

export interface TypingDisplaySettings {
  font: TypingDisplayFont;
  baseColor: TypingDisplayBaseColor;
  /** Độ rõ (%) của ký tự chưa gõ — chỉ ở lớp ký tự (TypingWord),
   *  áp đồng nhất cho ký tự chưa gõ ở mọi câu (user chốt
   *  2026-11-04: bỏ lớp này ở wrapper câu sắp tới). */
  pendingOpacity: 35 | 50 | 65 | 80;
  /** Độ đậm của TỪ đang gõ. */
  activeWeight: TypingDisplayWeight;
  /** Độ rõ (%) của các câu đã gõ xong. */
  completedOpacity: 30 | 45 | 60 | 75;
  /** Độ đậm của chữ đã gõ. */
  completedWeight: TypingDisplayWeight;
}

/**
 * THEME NEO (2026-11-16): hai theme giao diện của app — 'classic' là
 * theme hướng C nền tối hiện hành (mặc định, giữ nguyên 100% diện
 * mạo), 'neo' là neo-brutalism nền sáng kem. Giá trị áp xuống thuộc
 * tính `data-theme` trên <html>; vắng mặt = 'classic'.
 */
export type AppTheme = 'classic' | 'neo';

export interface AppSettings {
  /** THEME NEO (2026-11-16): theme giao diện đang chọn — lưu cùng
   * app_settings (localStorage) như mọi tuỳ chọn hiển thị khác;
   * khách chưa đăng nhập cũng đổi và giữ được qua các lần vào web. */
  theme: AppTheme;
  defaultPlaybackSpeed: 0.75 | 1 | 1.25 | 1.5;
  defaultVolume: number;
  autoPlayOnSegmentChange: boolean;
  defaultMode: PracticeMode;
  showTranslationDefault: boolean;
  keyboardSoundEnabled: boolean;
  allowHoverTipDefault: boolean;
  fontSize: 'sm' | 'md' | 'lg' | 'xl';
  /** TYPING-DISPLAY: tuỳ chỉnh hiển thị vùng luyện gõ (object lồng —
   * khi nạp/tiêu thụ luôn merge phòng thủ với DEFAULT_TYPING_DISPLAY). */
  typingDisplay: TypingDisplaySettings;
  audioModeDefault: 'continuous' | 'segmented';
  /** PM-01: công tắc "Gõ cả dấu câu" — bật thì dấu câu cuối từ phải gõ đủ. */
  punctuationMode: boolean;
  /**
   * Gói âm thanh theo kênh (2026-10-26, học từ TypeWords): âm lượng/tốc độ
   * TỔNG nhân với từng KÊNH. Kênh bài viết chính là defaultVolume +
   * defaultPlaybackSpeed ở trên (giữ nguyên tên/ngữ nghĩa/dữ liệu đã lưu).
   * Mọi mặc định đều giữ nguyên hành vi cũ cho người dùng hiện hữu.
   */
  masterVolume: number;
  masterSpeed: number;
  /** Kênh PHÁT ÂM TỪ (popup tra từ, trang Từ điển, các stage Học từ). */
  wordVolume: number;
  wordSpeed: number;
  /** Kênh TIẾNG PHÍM: âm lượng riêng + skin tổng hợp. */
  keyVolume: number;
  keySoundSkin: KeySoundSkin;
  /** Kênh HIỆU ỨNG: beep lỗi (đã có) + chuông hoàn thành bài (mới). */
  effectsEnabled: boolean;
  effectsVolume: number;
  /**
   * Phím tắt tự sửa của trang luyện (2026-10-26): mặc định giữ đúng
   * bộ phím cố định cũ (Tab = nghe lại câu, Esc = gợi ý; ba hành
   * động còn lại chưa gán) nên người dùng hiện hữu không đổi hành vi.
   */
  shortcuts: ShortcutMap;
}
