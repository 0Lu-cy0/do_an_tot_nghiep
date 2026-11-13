/**
 * PasswordInput — Ô mật khẩu dùng chung cho các trang auth.
 *
 * Gồm nút hiện/ẩn mật khẩu dạng icon mắt (SVG) và vùng hiển thị lỗi
 * ngay dưới ô nhập. Nút chuyển đổi được định vị tuyệt đối với vùng bấm
 * 44x44px nên việc bật/tắt không làm thay đổi bố cục của form.
 *
 * A11y (P1-21): placeholder dùng white/50 (5,10:1 trên nền ô nhập) —
 * vượt sàn 4.5:1 nhưng vẫn nhạt hơn chữ đã gõ và nhãn để giữ phân biệt
 * gợi ý/nội dung; icon mắt white/60 (6,74:1) để không bị chìm.
 */

import { useState, type ChangeEvent } from 'react';

interface PasswordInputProps {
  id: string;
  value: string;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  autoComplete: string;
  placeholder?: string;
  required?: boolean;
  minLength?: number;
  onBlur?: () => void;
  /** Lỗi hiển thị ngay dưới ô nhập (đã Việt hoá ở phía trang gọi). */
  error?: string;
}

export default function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  placeholder,
  required,
  minLength,
  onBlur,
  error,
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const errorId = `${id}-error`;

  return (
    <div>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          onBlur={onBlur}
          required={required}
          minLength={minLength}
          autoComplete={autoComplete}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={`w-full px-4 py-2.5 pr-12 rounded-xl bg-white/5 border ${
            error ? 'border-red-500/50' : 'border-white/10'
          } text-white placeholder-white/50 focus:outline-hidden focus:ring-2 focus:ring-[var(--ring)] focus:border-transparent transition-all`}
          placeholder={placeholder}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          aria-pressed={visible}
          className="absolute right-0 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-xl text-white/60 hover:text-white/80 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] transition-colors"
        >
          {visible ? (
            <svg
              aria-hidden="true"
              className="h-5 w-5"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={1.5}
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3.98 8.223A10.477 10.477 0 0 0 1.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.451 10.451 0 0 1 12 4.5c4.756 0 8.773 3.162 10.065 7.498a10.522 10.522 0 0 1-4.293 5.774M6.228 6.228 3 3m3.228 3.228 3.65 3.65m7.894 7.894L21 21m-3.228-3.228-3.65-3.65m0 0a3 3 0 1 0-4.243-4.243m4.242 4.242L9.88 9.88"
              />
            </svg>
          ) : (
            <svg
              aria-hidden="true"
              className="h-5 w-5"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={1.5}
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178Z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"
              />
            </svg>
          )}
        </button>
      </div>
      {error && (
        <p id={errorId} role="alert" className="mt-1.5 text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
