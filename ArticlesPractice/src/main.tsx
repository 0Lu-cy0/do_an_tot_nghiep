import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { reloadOnceForNewVersion } from './utils/chunkReload'

// Tab cũ lệch phiên bản sau deploy: Vite bắn sự kiện này khi nạp
// trước (preload) một chunk đã bị bản mới thay thế trên server. Tải
// lại trang đúng một lần để lấy bản mới thay vì để app vỡ; lỗi nạp
// chunk lọt qua đường khác thì RouteErrorPage (errorElement) xử lý.
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  reloadOnceForNewVersion()
})

// ĐỢT 2 — BIG UPDATE (bản thử 2026-11-13): BrowserRouter bị bỏ —
// App tự dựng data router (createBrowserRouter + RouterProvider)
// để mở đường cho View Transitions. Điểm vào này chỉ còn render App.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
