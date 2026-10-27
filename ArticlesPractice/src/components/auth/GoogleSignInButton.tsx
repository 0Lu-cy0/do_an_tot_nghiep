/**
 * GoogleSignInButton — Nút "Tiếp tục với Google" (Google Identity
 * Services) cho trang Đăng nhập + Đăng ký (đợt GOOGLE-AUTH 2026-10-27,
 * GOOGLE-AUTH-DESIGN mục 2).
 *
 * - Chỉ render khi có VITE_GOOGLE_CLIENT_ID; chưa cấu hình → render
 *   null (không hiện gì, không lỗi) để đợt này fail-soft trước khi user
 *   cấp Client ID.
 * - Nút do chính thư viện GIS vẽ (renderButton) vào div chứa — giữ đúng
 *   nhận diện Google theo quy định của GIS, chỉ chọn cấu hình hợp hệ
 *   thiết kế tối của app: theme 'outline' (nút trắng, tương phản rõ trên
 *   thẻ tối #111122), size 'large', text 'continue_with', shape
 *   'rectangular' (bo góc nhẹ như các nút/input rounded-xl của trang
 *   auth), locale 'vi'.
 * - initialize chỉ chạy MỘT lần dù StrictMode double-effect (cờ ref).
 */

import { useEffect, useRef } from 'react';
import {
  getGoogleClientId,
  loadGoogleIdentity,
  type GoogleCredentialResponse,
} from '../../services/googleIdentity';
import { useAuthStore } from '../../stores/useAuthStore';

export interface GoogleSignInButtonProps {
  onSuccess: () => void;
  onError: (message: string) => void;
}

const LOAD_ERROR_MESSAGE = 'Không tải được dịch vụ đăng nhập Google. Vui lòng thử lại.';

export default function GoogleSignInButton({ onSuccess, onError }: GoogleSignInButtonProps) {
  const clientId = getGoogleClientId();
  const containerRef = useRef<HTMLDivElement>(null);
  const initializedRef = useRef(false);
  // Giữ callback mới nhất mà không chạy lại effect initialize.
  const callbacksRef = useRef({ onSuccess, onError });
  callbacksRef.current = { onSuccess, onError };

  useEffect(() => {
    if (!clientId || initializedRef.current) return;
    initializedRef.current = true;
    let cancelled = false;

    const handleCredential = async (response: GoogleCredentialResponse) => {
      const credential = response?.credential;
      if (!credential) {
        callbacksRef.current.onError(LOAD_ERROR_MESSAGE);
        return;
      }
      const result = await useAuthStore.getState().loginWithGoogle(credential);
      if (result.ok) {
        callbacksRef.current.onSuccess();
      } else {
        callbacksRef.current.onError(result.error || 'Đăng nhập bằng Google thất bại');
      }
    };

    void (async () => {
      const accountsId = await loadGoogleIdentity();
      if (cancelled) return;
      if (!accountsId || !containerRef.current) {
        callbacksRef.current.onError(LOAD_ERROR_MESSAGE);
        return;
      }
      try {
        accountsId.initialize({ client_id: clientId, callback: handleCredential });
        // GIS nhận width dạng số (px); dùng bề rộng container hiện tại,
        // kẹp trong khoảng GIS hỗ trợ (200–400).
        const measured = containerRef.current.clientWidth;
        const width = measured > 0 ? Math.min(400, Math.max(200, measured)) : undefined;
        accountsId.renderButton(containerRef.current, {
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          locale: 'vi',
          ...(width ? { width } : {}),
        });
      } catch {
        if (!cancelled) callbacksRef.current.onError(LOAD_ERROR_MESSAGE);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [clientId]);

  if (!clientId) return null;

  return <div ref={containerRef} data-testid="google-signin-button" className="flex w-full justify-center [&>div]:w-full" />;
}
