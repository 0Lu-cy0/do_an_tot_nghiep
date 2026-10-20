/**
 * Chat moderation for Word Chain module
 * Filters banned keywords and validates display names
 * Spec: SR-03, SR-04
 */

// Banned keywords list (lowercase)
const BANNED_KEYWORDS = new Set([
  // Vietnamese profanity / offensive
  'đụ', 'địt', 'lồn', 'buồi', 'cặc', 'đéo', 'đm', 'vcl', 'vl', 'clm',
  'dmm', 'cc', 'dkm', 'dcm', 'wtf', 'stfu', 'damn',
  // English profanity
  'fuck', 'shit', 'bitch', 'asshole', 'dick', 'cunt', 'nigger', 'faggot',
  // Spam patterns
  'http://', 'https://', 'www.',
]);

// Additional banned substrings for display names
const BANNED_NAME_PATTERNS = [
  /admin/i,
  /mod(erator)?/i,
  /staff/i,
  /system/i,
  /bot$/i,
];

/**
 * Filter a chat message: replace banned keywords with asterisks
 * Returns null if message is empty after filtering
 */
export function filterMessage(message: string): string | null {
  if (typeof message !== 'string') return null;

  let filtered = message.trim();
  if (filtered.length === 0) return null;

  // Max 200 chars
  if (filtered.length > 200) {
    filtered = filtered.substring(0, 200);
  }

  // Replace banned keywords
  const lowerMsg = filtered.toLowerCase();
  for (const keyword of BANNED_KEYWORDS) {
    if (lowerMsg.includes(keyword)) {
      const regex = new RegExp(escapeRegex(keyword), 'gi');
      filtered = filtered.replace(regex, '*'.repeat(keyword.length));
    }
  }

  // Check if anything meaningful remains
  const trimmedResult = filtered.trim();
  if (trimmedResult.length === 0) return null;

  return trimmedResult;
}

/**
 * Validate display name for chat moderation
 * Returns error message if invalid, null if ok
 */
export function validateChatDisplayName(name: string): string | null {
  if (typeof name !== 'string' || name.trim().length === 0) {
    return 'Tên hiển thị không hợp lệ';
  }

  const trimmed = name.trim();

  // Check against banned patterns
  for (const pattern of BANNED_NAME_PATTERNS) {
    if (pattern.test(trimmed)) {
      return 'Tên hiển thị chứa từ khóa không được phép';
    }
  }

  // Check against banned keywords
  const lower = trimmed.toLowerCase();
  for (const keyword of BANNED_KEYWORDS) {
    if (lower.includes(keyword)) {
      return 'Tên hiển thị chứa từ khóa không được phép';
    }
  }

  return null; // valid
}

/**
 * Sanitize chat input to prevent XSS via HTML
 */
export function sanitizeChatInput(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

// Helper: escape regex special characters
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
