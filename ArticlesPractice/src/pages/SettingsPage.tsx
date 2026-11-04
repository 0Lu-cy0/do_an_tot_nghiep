import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSettingsModalStore } from '../stores/useSettingsModalStore';

/**
 * SETTINGS-MODAL (2026-11-04): route /settings GIỮ NGUYÊN (sau
 * RequireAuth như cũ) nhưng không còn là trang cuộn dài — đây là
 * SHIM: mount thì mở modal Cài đặt (SettingsModal gắn ở gốc App),
 * và khi modal đóng thì điều hướng quay lại trang trước; vào thẳng
 * bằng URL (không có lịch sử trong app) thì về /articles. Mọi liên
 * kết /settings cũ (Sidebar, đánh dấu trang…) vẫn chạy đúng qua
 * shim này. Toàn bộ nội dung cài đặt sống trong SettingsModal.
 */
export default function SettingsPage() {
  const navigate = useNavigate();
  const openModal = useSettingsModalStore((s) => s.openModal);
  const modalOpen = useSettingsModalStore((s) => s.open);
  const openedRef = useRef(false);

  useEffect(() => {
    openedRef.current = true;
    openModal();
  }, [openModal]);

  useEffect(() => {
    if (!openedRef.current || modalOpen) return;
    openedRef.current = false;
    // history.state.idx do history của React Router ghi: > 0 là đã
    // có trang trước TRONG app để quay lại; 0/khuyết = vào thẳng
    // URL này, về thư viện thay vì đứng ở trang trống.
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) {
      navigate(-1);
    } else {
      navigate('/articles', { replace: true });
    }
  }, [modalOpen, navigate]);

  return null;
}
