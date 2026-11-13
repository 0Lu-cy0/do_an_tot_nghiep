import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// ĐỢT 2 — BIG UPDATE (bản thử 2026-11-13): BrowserRouter bị bỏ —
// App tự dựng data router (createBrowserRouter + RouterProvider)
// để mở đường cho View Transitions. Điểm vào này chỉ còn render App.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
