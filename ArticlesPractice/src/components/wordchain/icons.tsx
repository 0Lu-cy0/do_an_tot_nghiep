/**
 * icons.tsx — bộ SVG icon thống nhất cho module Nối Từ (P2-3).
 *
 * Trước đây module dùng emoji làm icon và cùng một emoji mang hai nghĩa
 * khác nhau (🏠 vừa là "Sảnh chờ" ở NavBar vừa là "Phòng riêng" ở thẻ
 * chế độ — E17), còn cùng một khái niệm lại dùng ký hiệu khác nhau tuỳ
 * màn hình. Nay chốt MỘT bảng ký hiệu cho toàn module:
 *
 *   Sảnh chờ      → IconHome        Đấu hạng đơn  → IconSwords
 *   Phòng riêng   → IconUsers       Học từ mới    → IconBookOpen
 *   Hồ sơ         → IconUser        Xếp hạng      → IconTrophy / IconMedal
 *   Chuỗi từ      → IconLink        Thời gian     → IconClock
 *   Mạng sống     → IconHeart       Gợi ý         → IconLightbulb
 *   Trò chuyện    → IconChat        Bot           → IconBot
 *   Bỏ ván        → IconFlag        Rời về sảnh   → IconLogOut
 *   Hạng (tier)   → IconGem         Menu mobile   → IconMenu
 *
 * Mọi icon vẽ theo lưới 24×24, nét stroke currentColor để màu đi theo
 * ngữ cảnh (token --wc-accent* của module, xem WordChainPage). Avatar
 * của người chơi vẫn là emoji vì đó là NỘI DUNG người dùng chọn, không
 * phải icon giao diện.
 */

interface IconProps {
  className?: string;
}

function Svg({ className = 'w-5 h-5', children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  );
}

export function IconMenu({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 6h16" />
      <path d="M4 12h16" />
      <path d="M4 18h16" />
    </Svg>
  );
}

export function IconLink({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </Svg>
  );
}

export function IconHome({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m3 9.5 9-7 9 7V20a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M9 22v-8h6v8" />
    </Svg>
  );
}

export function IconUsers({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </Svg>
  );
}

export function IconUser({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </Svg>
  );
}

export function IconSwords({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M14.5 17.5 3 6V3h3l11.5 11.5" />
      <path d="M13 19l6-6" />
      <path d="m16 16 4-4" />
      <path d="m19 21 2-2" />
      <path d="M9.5 17.5 21 6V3h-3L6.5 14.5" />
      <path d="M11 19l-6-6" />
      <path d="m8 16-4-4" />
      <path d="m5 21-2-2" />
    </Svg>
  );
}

export function IconBookOpen({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
    </Svg>
  );
}

export function IconTrophy({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
      <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
      <path d="M4 22h16" />
      <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
      <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
      <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
    </Svg>
  );
}

export function IconMedal({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="15" r="5" />
      <path d="M8.9 10.6 5.5 3h5L12 7l1.5-4h5l-3.4 7.6" />
    </Svg>
  );
}

export function IconClock({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Svg>
  );
}

export function IconHeart({ className = 'w-5 h-5' }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
    </svg>
  );
}

export function IconLightbulb({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M15 14c.2-1 .7-1.7 1.5-2.5A5.5 5.5 0 1 0 7.5 11.5c.8.8 1.3 1.5 1.5 2.5" />
      <path d="M9 18h6" />
      <path d="M10 22h4" />
    </Svg>
  );
}

/**
 * Phao đổi chữ (Pha 1 theo cấp): vòng phao cứu sinh — vòng tròn ngoài,
 * vòng trong và 4 nan. Dùng ở nút "Phao đổi chữ" và dấu hiệu từ qua phao.
 */
export function IconLifeRing({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="12" r="4" />
      <path d="m4.93 4.93 4.24 4.24" />
      <path d="m14.83 9.17 4.24-4.24" />
      <path d="m14.83 14.83 4.24 4.24" />
      <path d="m9.17 14.83-4.24 4.24" />
    </Svg>
  );
}

export function IconChat({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z" />
    </Svg>
  );
}

export function IconBot({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 8V4H8" />
      <rect x="4" y="8" width="16" height="12" rx="2" />
      <path d="M2 14h2" />
      <path d="M20 14h2" />
      <path d="M15 13v2" />
      <path d="M9 13v2" />
    </Svg>
  );
}

export function IconFlame({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
    </Svg>
  );
}

export function IconPenLine({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 20h9" />
      <path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" />
    </Svg>
  );
}

export function IconList({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M8 6h13" />
      <path d="M8 12h13" />
      <path d="M8 18h13" />
      <path d="M3.5 6h.01" />
      <path d="M3.5 12h.01" />
      <path d="M3.5 18h.01" />
    </Svg>
  );
}

export function IconPencil({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
      <path d="m15 5 4 4" />
    </Svg>
  );
}

export function IconCheck({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M20 6 9 17l-5-5" />
    </Svg>
  );
}

export function IconPlay({ className = 'w-5 h-5' }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <polygon points="6 3 20 12 6 21 6 3" />
    </svg>
  );
}

export function IconFlag({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <path d="M4 22v-7" />
    </Svg>
  );
}

export function IconLogOut({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </Svg>
  );
}

export function IconGem({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M6 3h12l4 6-10 13L2 9z" />
      <path d="M11 3 8 9l4 13 4-13-3-6" />
      <path d="M2 9h20" />
    </Svg>
  );
}

export function IconKey({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="7.5" cy="15.5" r="4.5" />
      <path d="m11 12 10-10" />
      <path d="m15 5 3 3" />
    </Svg>
  );
}

export function IconSparkles({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 3l1.9 5.8 5.8 1.9-5.8 1.9L12 18.4l-1.9-5.8L4.3 10.7l5.8-1.9z" />
      <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
    </Svg>
  );
}

export function IconX({ className = 'w-5 h-5' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </Svg>
  );
}
