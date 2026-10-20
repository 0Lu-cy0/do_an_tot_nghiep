/**
 * Chat handler for Word Chain game-server
 * Manages global and room chat channels
 * Spec: FR-12, SR-03
 */

// Banned keywords (same as backend, duplicated for game-server isolation)
const BANNED_KEYWORDS = [
  'đụ', 'địt', 'lồn', 'buồi', 'cặc', 'đéo', 'đm', 'vcl', 'vl', 'clm',
  'dmm', 'cc', 'dkm', 'dcm', 'wtf', 'stfu', 'damn',
  'fuck', 'shit', 'bitch', 'asshole', 'dick', 'cunt', 'nigger', 'faggot',
  'http://', 'https://', 'www.',
];

/**
 * Filter a chat message
 */
export function filterChatMessage(message: string): string | null {
  if (typeof message !== 'string') return null;

  let filtered = message.trim();
  if (filtered.length === 0) return null;
  if (filtered.length > 200) filtered = filtered.substring(0, 200);

  const lower = filtered.toLowerCase();
  for (const keyword of BANNED_KEYWORDS) {
    if (lower.includes(keyword)) {
      const regex = new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      filtered = filtered.replace(regex, '*'.repeat(keyword.length));
    }
  }

  return filtered.trim() || null;
}

/**
 * Validate display name for chat
 */
export function validateChatName(name: string): boolean {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 20) return false;

  const lower = trimmed.toLowerCase();
  for (const keyword of BANNED_KEYWORDS) {
    if (lower.includes(keyword)) return false;
  }

  // Block impersonation
  if (/admin|mod(erator)?|staff|system|bot$/i.test(trimmed)) return false;

  return true;
}
