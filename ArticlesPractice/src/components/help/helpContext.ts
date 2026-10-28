/**
 * helpContext — gợi ý theo ngữ cảnh route cho mục "Gợi ý" của
 * bong bóng trợ giúp (HELP-BUBBLE-DESIGN mục 3a, GĐ0).
 *
 * Đây là CONFIG thuần dữ liệu: thêm trang mới = thêm một mục vào
 * HELP_CONTEXT, không sửa khung HelpBubble. Nội dung tái chế từ
 * tính năng thật của app (công tắc dấu câu ở PracticePage /
 * SettingsSections, panel Cách chơi ở LobbyScreen, vòng ôn ở
 * LearnPage, các bước xử lý ở CreatePage) — không bịa tính năng.
 */

export interface HelpTip {
  title: string;
  body: string;
}

export interface HelpContextEntry {
  /** Tiền tố route khớp đầu tiên thắng; '*' là mặc định chung.
   *  Ngoại lệ duy nhất: '/' chỉ khớp đúng trang chủ (khớp tiền tố
   *  sẽ nuốt mọi route khác). */
  match: string;
  heading: string;
  tips: HelpTip[];
}

export const HELP_CONTEXT: HelpContextEntry[] = [
  {
    match: '/practice/',
    heading: 'Mẹo luyện gõ',
    tips: [
      {
        title: 'Dấu câu được điền sẵn',
        body: 'Công tắc “Gõ cả dấu câu” mặc định tắt: dấu câu và số tự động điền, điểm chỉ tính phần chữ. Bật lên thì bạn phải tự gõ cả dấu câu ở cuối từ — điểm khắt khe hơn. Đổi công tắc áp dụng từ bài tiếp theo, đổi ở trang luyện hoặc ở Cài đặt.',
      },
      {
        title: 'Nghe lại câu đang gõ',
        body: 'Dùng nút nghe lại trên thanh phát, hoặc phím tắt nghe lại trong Cài đặt → Phím tắt (mặc định là Tab). Ở chế độ phát Tách câu, audio dừng sau mỗi câu; Liền mạch thì phát hết bài.',
      },
      {
        title: 'Tra từ ngay trong bài',
        body: 'Bấm vào một từ trong câu để xem nghĩa, phát âm và cấp CEFR. Từ bạn tra sẽ được đưa vào phiên Học từ, kèm đúng câu gốc bạn đã gặp.',
      },
      {
        title: 'Hai chế độ luyện',
        body: '“Gõ theo” hiện sẵn câu để bạn gõ lại; “Nghe chép” giấu câu, bạn nghe rồi gõ — di chuột lên từ để xem gợi ý nếu đã bật tuỳ chọn này.',
      },
    ],
  },
  {
    match: '/word-chain',
    heading: 'Luật Nối Từ tóm tắt',
    tips: [
      {
        title: 'Chỉ nộp dạng gốc',
        body: 'Số nhiều, các thì và dạng -ing bị chặn (mã NOT_LEMMA) — hệ thống gợi ý dạng gốc để bạn nộp lại, ví dụ “cats” → “cat”.',
      },
      {
        title: 'Hết giờ là chuyển lượt',
        body: 'Hết giờ của lượt: mất 1 mạng và chuyển lượt ngay cho người tiếp theo, chữ cái yêu cầu giữ nguyên. Nộp từ sai thì mất 1 mạng nhưng được thử lại cùng chữ cái với đồng hồ mới.',
      },
      {
        title: 'Cấp phòng là luỹ tiến',
        body: 'Phòng cấp B1 dùng được mọi từ từ A1 tới B1. Từ thuộc cấp cao hơn cấp phòng sẽ bị chặn vì sai cấp.',
      },
      {
        title: 'Luật đầy đủ ở sảnh',
        body: 'Panel “Cách chơi” ngay tại sảnh Nối Từ có luật trọn vẹn và bảng giải thích mọi mã từ chối — mở trước khi vào ván để khỏi mất mạng oan.',
      },
    ],
  },
  {
    match: '/learn',
    heading: 'Vòng ôn Học từ',
    tips: [
      {
        title: 'Liều từ mới mỗi ngày',
        body: 'Mỗi ngày bạn nhận tối đa số từ mới theo liều đã đặt (mặc định 15 từ/ngày). Chỉnh liều ở khối “Hôm nay” của trang Học từ hoặc ở Cài đặt → Học từ vựng.',
      },
      {
        title: 'Từ đến hạn ôn trước',
        body: 'Mỗi phiên luôn bắt đầu bằng các từ đã đến hạn ôn, rồi mới tới từ mới. Ô “Đến hạn ôn” ở trang Học từ cho biết hôm nay có bao nhiêu từ đang chờ.',
      },
      {
        title: 'Vì sao một từ quay lại?',
        body: 'Lịch ôn chạy theo thuật toán FSRS: số lần bạn gõ sai một từ quyết định ngày gặp lại — sai càng nhiều, từ quay lại càng sớm, tới khi bạn thuộc hẳn.',
      },
      {
        title: 'Từ ở đâu ra?',
        body: 'Từ mới lấy từ bài luyện của chính bạn, từ bạn đã tra, từ bạn bấm Lưu và theo cấp CEFR đã chọn. Từ gõ sai khi luyện tự vào sổ “Từ hay sai”.',
      },
    ],
  },
  {
    match: '/dictionary',
    heading: 'Mẹo tra từ điển',
    tips: [
      {
        title: 'Gõ vài chữ là có gợi ý',
        body: 'Chỉ cần gõ từ 2 ký tự, ô tìm kiếm đã gợi ý các từ bắt đầu bằng tiền tố đó kèm cấp CEFR — bấm vào gợi ý để tra ngay.',
      },
      {
        title: 'Bấm vào từ để xem đầy đủ',
        body: 'Trong kết quả, bấm vào một từ thuộc họ từ hoặc một dạng khác của từ để tra tiếp từ đó mà không cần gõ lại.',
      },
      {
        title: 'Cấp CEFR nghĩa là gì?',
        body: 'A1 là dễ nhất, tăng dần tới C1 là cao nhất — cấp cho biết độ khó của từ. Cấp có dấu ~ là cấp ước lượng, chưa đối chiếu danh sách chuẩn.',
      },
      {
        title: 'Lưu từ hay vào sổ',
        body: 'Bấm “Lưu từ này” để từ vào sổ Đã lưu và được đưa vào các phiên Học từ. Khách chưa đăng nhập sẽ được mời đăng nhập khi bấm Lưu.',
      },
    ],
  },
  {
    match: '/create',
    heading: 'Tạo bài luyện',
    tips: [
      {
        title: 'Vì sao xử lý mất thời gian?',
        body: 'Bài đi qua nhiều bước: tải nội dung → chép lời bằng AI → tách câu → dịch sang tiếng Việt (bài từ tệp văn bản còn thêm bước tổng hợp giọng đọc). Bài dài thường mất vài phút — cứ để trang xử lý chạy, đừng tạo lại.',
      },
      {
        title: 'Định dạng được hỗ trợ',
        body: 'Dán liên kết YouTube, TikTok, Facebook, Instagram, SoundCloud; tải tệp audio/video (mp3, mp4, wav, m4a… tối đa 500 MB); hoặc tải tệp văn bản txt, md, docx, pdf (tối đa 10 MB) để app đọc thành bài nghe.',
      },
      {
        title: 'Một số liên kết cần đăng nhập',
        body: 'Video riêng tư hoặc bị khoá vùng có thể không lấy được nội dung. Hãy thử một video/audio công khai khác nếu hệ thống báo cần đăng nhập.',
      },
    ],
  },
  {
    match: '/stats',
    heading: 'Đọc chỉ số Thống kê',
    tips: [
      {
        title: 'WPM và độ chính xác lấy từ đâu?',
        body: 'Cả hai đều tính từ các buổi luyện đã hoàn thành và được ghi lại: độ chính xác = tỉ lệ từ gõ đúng trên tổng số từ đã gõ; tốc độ (WPM) = số từ đúng trên mỗi phút luyện.',
      },
      {
        title: 'Chưa có số nào?',
        body: 'Trang chỉ có số sau buổi luyện hoàn thành đầu tiên. Hãy luyện xong một bài rồi quay lại — buổi luyện, bài đã luyện và tổng thời gian sẽ hiện tại đây.',
      },
      {
        title: 'Chẩn đoán lỗi gõ bằng AI',
        body: 'Khi bạn đã có đủ buổi luyện, panel chẩn đoán sẽ chỉ ra các kiểu lỗi gõ hay gặp và cho bạn luyện drill đúng những từ đó. Panel chỉ xuất hiện từ buổi luyện đầu tiên trở đi.',
      },
    ],
  },
  {
    match: '/',
    heading: 'Bắt đầu với ArticlesPractice',
    tips: [
      {
        title: 'Lộ trình quen thuộc',
        body: 'Tạo một bài từ video/audio hoặc tệp văn bản → vào trang luyện để nghe và gõ lại → học các từ đã gặp ở Học từ → thử phản xạ ở game Nối Từ.',
      },
      {
        title: 'Khách xem được những gì?',
        body: 'Chưa cần tài khoản, bạn vẫn tra được từ điển, tạo 1 bài miễn phí để luyện thử và xem trước Học từ, Thống kê, Nối Từ bằng dữ liệu mẫu.',
      },
      {
        title: 'Tra từ nhanh ở mọi trang',
        body: 'Mục “Tra từ nhanh” trong bong bóng này cho phép tra nghĩa của một từ ngay tại trang bạn đang mở, không cần rời trang.',
      },
    ],
  },
  {
    match: '*',
    heading: 'Gợi ý chung',
    tips: [
      {
        title: 'Bong bóng này có gì?',
        body: 'Bốn mục: Gợi ý theo trang bạn đang mở, Hướng dẫn ngắn về từng tính năng, Tra từ nhanh và Góp ý — hỗ trợ. Cứ bấm vào mục cần dùng ở hàng tab phía trên.',
      },
      {
        title: 'Tạo bài rồi luyện nghe — gõ',
        body: 'Vào Tạo bài để biến một video, audio hoặc tệp văn bản thành bài luyện; xong bài sẽ nằm trong thư viện để bạn mở luyện bất cứ lúc nào.',
      },
      {
        title: 'Học từ và Nối Từ',
        body: 'Học từ ôn lại các từ bạn đã gặp theo lịch FSRS; Nối Từ là game nối chữ cái cuối thi với người chơi khác và bot — cả hai đều cần tài khoản.',
      },
      {
        title: 'Cần hỗ trợ thêm?',
        body: 'Chuyển sang mục Góp ý trong bong bóng này và viết điều bạn gặp phải — góp ý được gửi kèm trang bạn đang mở để dễ tái hiện đúng ngữ cảnh.',
      },
    ],
  },
];

function matchesEntry(entry: HelpContextEntry, pathname: string): boolean {
  if (entry.match === '*') return true;
  if (entry.match === '/') return pathname === '/';
  // Khớp theo đoạn route: '/learn' khớp '/learn', '/learn/words',
  // '/learn/session/…' nhưng không khớp '/learnxyz'.
  const base = entry.match.replace(/\/$/, '');
  return pathname === base || pathname.startsWith(`${base}/`);
}

/** Trả ngữ cảnh gợi ý cho một pathname: mục khớp đầu tiên thắng,
 *  không khớp mục nào thì rơi về mục mặc định '*'. */
export function resolveHelpContext(pathname: string): HelpContextEntry {
  for (const entry of HELP_CONTEXT) {
    if (matchesEntry(entry, pathname)) return entry;
  }
  // HELP_CONTEXT luôn kết thúc bằng '*', nên dòng này chỉ là chốt
  // an toàn cho trường hợp config bị sửa thiếu mục mặc định.
  return HELP_CONTEXT[HELP_CONTEXT.length - 1];
}
