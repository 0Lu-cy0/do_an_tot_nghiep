/**
 * EmailVerificationSection — Khối xác thực email trong SettingsModal
 * tab Tài khoản (XÁC THỰC EMAIL + AUTH-01, 15/11/2026).
 *
 * Đây là đường xác thực MUỘN của Mô hình A: tài khoản chưa xác thực
 * vẫn dùng app bình thường, vào đây bất cứ lúc nào để hoàn tất —
 * banner nhắc trong app cũng mở Cài đặt đúng tab Tài khoản tới khối
 * này. Hai trạng thái:
 *  - Đã xác thực: một dòng trạng thái "Email đã xác thực ✓" (ký tự
 *    ✓ dạng chữ, không phải icon emoji).
 *  - Chưa xác thực: giải thích ngắn + nút "Gửi mã xác thực"; bấm
 *    gửi xong mới hiện VerificationCodeForm dùng chung. Nếu server
 *    báo còn cooldown (mã đăng ký vừa gửi cách đây chưa đầy 60
 *    giây) thì mở luôn form kèm đồng hồ theo số giây server báo —
 *    mã trước vẫn đang hiệu lực trong hộp thư.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { useAuthStore } from '../stores/useAuthStore';
import VerificationCodeForm, {
  type VerificationActionResult,
} from './auth/VerificationCodeForm';
import { primaryButtonClassName } from './ui/Button';

export default function EmailVerificationSection() {
  const account = useAuthStore((s) => s.account);
  const verifyEmail = useAuthStore((s) => s.verifyEmail);
  const resendVerification = useAuthStore((s) => s.resendVerification);

  const [codeSent, setCodeSent] = useState(false);
  const [initialCooldown, setInitialCooldown] = useState(0);
  const [sending, setSending] = useState(false);

  // Modal chỉ mở sau đăng nhập nên account luôn có; chốt null chỉ
  // để an toàn kiểu ở lần render đầu như các thẻ bên cạnh.
  if (!account) return null;

  if (account.emailVerified) {
    return (
      <div className="space-y-1.5">
        <p className="flex items-center gap-2 text-sm font-medium text-emerald-300">
          <span aria-hidden="true">✓</span>
          Email đã xác thực
        </p>
        <p className="text-sm text-white/50">
          Địa chỉ {account.email} đã được xác thực — tài khoản được bảo vệ
          đầy đủ, gồm cả đăng nhập bằng Google.
        </p>
      </div>
    );
  }

  const handleSendCode = async () => {
    setSending(true);
    const result = await resendVerification();
    setSending(false);
    if (result.ok) {
      setInitialCooldown(60);
      setCodeSent(true);
      toast.success('Đã gửi mã xác thực tới email của bạn.');
    } else if (typeof result.retryAfterSeconds === 'number') {
      // Mã trước (vd lúc đăng ký) vẫn còn hiệu lực — mở form luôn
      // để người dùng nhập mã đó, đồng hồ theo cooldown của server.
      setInitialCooldown(result.retryAfterSeconds);
      setCodeSent(true);
    } else {
      toast.error(result.error || 'Gửi mã xác thực thất bại. Vui lòng thử lại.');
    }
  };

  const handleVerify = async (code: string): Promise<VerificationActionResult> => {
    const result = await verifyEmail(code);
    if (result.ok) {
      toast.success('Đã xác thực email thành công.');
    }
    return result;
  };

  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed text-white/55">
        Email <span className="text-white/80">{account.email}</span> chưa được
        xác thực. Xác thực để chứng minh bạn sở hữu hộp thư này — điều kiện
        để liên kết đăng nhập Google và là lớp bảo vệ khi cần lấy lại tài
        khoản.
      </p>

      {codeSent ? (
        <VerificationCodeForm
          onSubmit={handleVerify}
          onResend={resendVerification}
          initialCooldownSeconds={initialCooldown}
          submitLabel="Xác thực"
        />
      ) : (
        <div>
          <button
            type="button"
            onClick={() => void handleSendCode()}
            disabled={sending}
            className={`px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed ${primaryButtonClassName}`}
          >
            {sending ? 'Đang gửi mã...' : 'Gửi mã xác thực'}
          </button>
        </div>
      )}
    </div>
  );
}
