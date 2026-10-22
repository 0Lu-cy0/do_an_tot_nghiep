/**
 * Input validators for Auth module
 * Spec: FR-01 validation, Error Handling section
 */

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Validate email format
 */
export function validateEmail(email: unknown): ValidationResult {
  if (typeof email !== 'string') {
    return { valid: false, error: 'Email phải là chuỗi ký tự' };
  }
  const trimmed = email.trim();
  if (trimmed.length === 0) {
    return { valid: false, error: 'Email không được để trống' };
  }
  // Basic email regex — good enough for most cases
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(trimmed)) {
    return { valid: false, error: 'Email không đúng định dạng' };
  }
  if (trimmed.length > 255) {
    return { valid: false, error: 'Email tối đa 255 ký tự' };
  }
  return { valid: true };
}

/**
 * Validate password strength: minimum 8 characters
 */
export function validatePassword(password: unknown): ValidationResult {
  if (typeof password !== 'string') {
    return { valid: false, error: 'Mật khẩu phải là chuỗi ký tự' };
  }
  if (password.length < 8) {
    return { valid: false, error: 'Mật khẩu phải có ít nhất 8 ký tự' };
  }
  if (password.length > 128) {
    return { valid: false, error: 'Mật khẩu tối đa 128 ký tự' };
  }
  return { valid: true };
}

/**
 * Validate display name: 2-20 chars, not all whitespace
 */
export function validateDisplayName(name: unknown): ValidationResult {
  if (typeof name !== 'string') {
    return { valid: false, error: 'Tên hiển thị phải là chuỗi ký tự' };
  }
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return { valid: false, error: 'Tên hiển thị không được để trống' };
  }
  if (trimmed.length < 2) {
    return { valid: false, error: 'Tên hiển thị phải có ít nhất 2 ký tự' };
  }
  if (trimmed.length > 20) {
    return { valid: false, error: 'Tên hiển thị tối đa 20 ký tự' };
  }
  // Đồng bộ vá WC-21 phía wordchain: cấm ký tự HTML/ký tự điều khiển trong
  // tên hiển thị (chống stored XSS khi client render tên bằng HTML thô)
  if (/[<>&"'\u0000-\u001F\u007F]/.test(trimmed)) {
    return { valid: false, error: 'Tên hiển thị chứa ký tự không được phép' };
  }
  return { valid: true };
}
