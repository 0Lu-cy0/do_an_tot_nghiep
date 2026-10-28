/**
 * helpArticles — bài hướng dẫn ngắn hợp nhất cho mục "Hướng dẫn"
 * của bong bóng trợ giúp (HELP-BUBBLE-DESIGN mục 3b, GĐ0).
 *
 * Nội dung tái chế từ các bề mặt sẵn có của app — luật đọc từ
 * panel Cách chơi + bảng mã từ chối ở LobbyScreen.tsx /
 * rejectionReasons.ts, mô tả công tắc dấu câu ở
 * SettingsSections.tsx, mô tả vòng ôn ở LearnPage, các bước xử
 * lý ở CreatePage — KHÔNG sửa các bề mặt đó và không bịa luật:
 * số liệu Nối Từ (pool theo cấp, bảng RP, nhịp lượt, cơ chế
 * chặn) khớp đúng server/game hiện hành.
 */

export interface HelpArticle {
  id: string;
  title: string;
  /** Từ khoá tìm kiếm (gồm cả dạng không dấu nếu cần). */
  keywords: string[];
  /** Mỗi phần tử là một đoạn văn ngắn. */
  body: string[];
}

export const HELP_ARTICLES: HelpArticle[] = [
  {
    id: 'luat-choi-noi-tu',
    title: 'Luật chơi Nối Từ',
    keywords: [
      'noi tu', 'nối từ', 'word chain', 'luat choi', 'luật chơi',
      'NOT_LEMMA', 'dang goc', 'dạng gốc', 'sai cap', 'sai cấp',
      'OUT_OF_LEVEL', 'NOT_IN_SYSTEM', 'timeout', 'het gio', 'hết giờ',
      'mang', 'mạng', 'RP', 'phao', 'phao doi chu', 'goi y', 'gợi ý',
      'phong tu huy', 'phòng tự huỷ',
    ],
    body: [
      'Cách nối: từ bạn nộp phải bắt đầu bằng chữ cái cuối của từ vừa được nối, có trong kho từ của phòng, chưa được dùng trong ván và dài từ 2 đến 24 ký tự chữ cái tiếng Anh. Mỗi người có 3 mạng; mất hết mạng là bị loại, người trụ lại cuối cùng thắng ván.',
      'Chỉ dạng gốc (mã NOT_LEMMA): số nhiều, các thì và dạng -ing bị chặn, thông báo sẽ gợi ý dạng gốc cần nộp lại — ví dụ “cats” bị chặn, hãy nộp “cat”. Ở ván có cấp, ba lần bị chặn đầu tiên trong một lượt (gồm cả NOT_LEMMA, từ sai cấp OUT_OF_LEVEL và từ chưa có trong bộ từ vựng theo cấp NOT_IN_SYSTEM) không trừ mạng, lần bị chặn thứ tư trong cùng lượt mới trừ 1 mạng. Ở ván thường không giới hạn cấp, NOT_LEMMA trừ mạng ngay như từ không có trong từ điển.',
      'Thời gian mỗi lượt: 10 giây ở Đấu hạng, 15 giây ở Học từ mới; ở Phòng riêng, chủ phòng chọn nhịp Thư giãn 30 giây, Chuẩn 15 giây hoặc Nhanh 10 giây. Hết giờ: mất 1 mạng và chuyển lượt ngay cho người chơi tiếp theo — chữ cái yêu cầu giữ nguyên, không được thử lại. Ngược lại, nộp từ sai (sai chữ bắt đầu, trùng từ đã dùng…) thì mất 1 mạng nhưng được thử lại cùng chữ cái với đồng hồ mới.',
      'Kho từ theo cấp là luỹ tiến: phòng cấp B1 dùng được mọi từ từ A1 tới B1. Số từ chơi được theo từng trần cấp hiện tại: A1: 3.729 từ · A2: 7.509 từ · B1: 13.654 từ · B2: 20.171 từ · C1: 22.330 từ. Tên riêng, địa danh và viết tắt không có trong kho của phòng sẽ bị chặn. Mỗi ván bạn có tối đa 3 lần xin gợi ý; phao đổi chữ (nộp từ không cần đúng chữ bắt đầu, nhưng vẫn phải thuộc cấp phòng) chỉ có ở ván có cấp — Đấu hạng dùng được 1 lần mỗi ván, Học từ mới không giới hạn số lần.',
      'RP (điểm xếp hạng) chỉ tính ở Đấu hạng, theo hạng cuối ván: hạng 1 +30 · hạng 2 +15 · hạng 3 +5 · hạng 4 −5 · hạng 5 −15, và RP không bao giờ xuống dưới 0. Nếu ván chỉ có bạn là người thật, hạng 4 không bị trừ và hạng 5 chỉ −5. Tự nối được chữ hiếm được thưởng +2 RP mỗi lần, tối đa +6 RP mỗi ván, chỉ tính khi ván có từ 2 người thật trở lên. Phòng riêng và Học từ mới không tính RP.',
      'Phòng và ván tự huỷ khi không còn người thật nào hiện diện: ở Phòng riêng và Học từ mới, khi mọi người thật đã rời hẳn hoặc mất kết nối hết thời gian ân hạn, ván bị huỷ ngay — không lưu trận, không tính RP. Riêng Đấu hạng giữ cách chốt kết quả sẵn có của chế độ này.',
    ],
  },
  {
    id: 'luyen-go-hieu-qua',
    title: 'Cách luyện gõ hiệu quả',
    keywords: [
      'luyen go', 'luyện gõ', 'dau cau', 'dấu câu', 'punctuation',
      'nghe chep', 'nghe chép', 'go theo', 'gõ theo', 'dictation',
      'tra tu trong bai', 'nghe lai', 'phim tat', 'phím tắt',
    ],
    body: [
      'Công tắc “Gõ cả dấu câu” mặc định tắt: dấu câu và số được tự động điền sẵn, bạn chỉ cần gõ chữ cái và dấu cách — bỏ qua toàn bộ dấu câu vẫn đạt độ chính xác 100% vì điểm chỉ tính phần chữ. Khi bật, dấu câu ở cuối từ (phẩy, chấm, chấm hỏi, chấm than, hai chấm, chấm phẩy, ngoặc kép đóng) được gộp vào từ đứng trước và bạn phải tự gõ cả dấu câu; số và ký hiệu thuần vẫn được điền sẵn ở cả hai chế độ. Thay đổi công tắc áp dụng từ bài tiếp theo — bài đang gõ dở giữ chế độ đã chốt lúc mở bài. Bật/tắt ở trang luyện (gạt nhanh) hoặc ở Cài đặt.',
      'Hai chế độ luyện: “Gõ theo” hiện sẵn câu để bạn gõ lại, hợp khi mới bắt đầu; “Nghe chép” giấu câu, bạn nghe audio rồi gõ — di chuột lên một từ để xem gợi ý nếu đã bật tuỳ chọn gợi ý khi di chuột. Audio có hai cách phát: Liền mạch phát liền hết bài, Tách câu dừng lại sau mỗi câu.',
      'Trong lúc luyện, bấm vào bất kỳ từ nào trong câu để tra nghĩa, nghe phát âm và xem cấp CEFR ngay tại chỗ. Từ bạn tra sẽ vào phiên Học từ kèm đúng câu gốc. Nghe chưa rõ một câu, dùng nút nghe lại hoặc phím tắt nghe lại (mặc định Tab; xem và đổi tại Cài đặt → Phím tắt).',
      'Cách luyện hiệu quả: gõ hết một câu thay vì dừng sửa từng chữ, nghe lại câu khó trước khi gõ, và hoàn thành trọn buổi để buổi luyện được ghi vào Thống kê — đó cũng là dữ liệu để AI chẩn đoán lỗi gõ cho bạn sau này.',
    ],
  },
  {
    id: 'hoc-tu-vong-on',
    title: 'Học từ và vòng ôn',
    keywords: [
      'hoc tu', 'học từ', 'vong on', 'vòng ôn', 'FSRS', 'on tap', 'ôn tập',
      'lieu', 'liều', 'den han', 'đến hạn', 'tu moi', 'từ mới',
      'so tu', 'sổ từ', 'tu hay sai',
    ],
    body: [
      'Mỗi phiên học gồm hai phần: từ ôn đã đến hạn luôn đứng trước, sau đó mới tới từ mới. Liều từ mới mặc định là 15 từ mỗi ngày (đặt từ 1 tới 50); trần từ ôn trong một phiên bằng liều ngày nhân tỉ lệ ôn (mặc định gấp 2 lần liều), chỉnh được ở trang Học từ và ở Cài đặt → Học từ vựng.',
      'Lịch ôn chạy theo thuật toán FSRS với độ nhớ mục tiêu 0.9: hạng ghi nhớ của một từ được suy từ số lần bạn gõ sai — sai càng ít, lần gặp lại càng xa; sai nhiều, từ quay lại sớm để bạn học lại. Từ đạt trạng thái “Đã thuộc” sẽ không vào phiên học nữa.',
      'Nguồn từ của phiên: từ trong bài luyện của chính bạn được ưu tiên trước, rồi tới từ bạn đã tra (đứng đầu phần từ mới, kèm câu gốc), từ bạn bấm Lưu khi tra, và từ mới theo các cấp CEFR bạn đã chọn. Từ bạn gõ sai khi luyện tự động vào sổ “Từ hay sai”.',
      'Bốn sổ từ ở trang Học từ: Đang học, Từ hay sai, Đã lưu và Đã thuộc. Mở sổ từ (Học từ → Sổ từ) để xem lại từng từ, và xem bản đồ tiến độ theo cấp để biết mình đã gặp và đã thuộc bao nhiêu từ ở mỗi cấp.',
    ],
  },
  {
    id: 'tao-bai-tu-video-audio',
    title: 'Tạo bài từ video/audio và tệp văn bản',
    keywords: [
      'tao bai', 'tạo bài', 'video', 'audio', 'url', 'youtube', 'tiktok',
      'tep van ban', 'tệp văn bản', 'docx', 'pdf', 'upload', 'tai len', 'tải lên',
      'xu ly lau', 'xử lý lâu', 'giong doc', 'giọng đọc', 'TTS',
    ],
    body: [
      'Có ba cách tạo bài: dán liên kết video/audio (YouTube, TikTok, Facebook, Instagram, SoundCloud hoặc URL âm thanh trực tiếp), tải tệp audio/video lên (mp3, wav, m4a, aac, ogg, opus, flac, mp4, mov, mkv, webm — tối đa 500 MB), hoặc tải tệp văn bản (txt, md, docx, pdf — tối đa 10 MB, 50.000 ký tự, 200 câu, 100 trang PDF) để hệ thống đọc thành giọng nói.',
      'Bài từ video/audio đi qua các bước: tải nội dung → tách âm thanh → chép lời bằng AI → tách câu → dịch sang tiếng Việt → lưu bài. Bài từ tệp văn bản thay bước chép lời bằng bước đọc văn bản, và sau khi dịch sẽ tổng hợp giọng đọc cho từng câu.',
      'Vì sao mất thời gian: chép lời và dịch chạy bằng AI theo từng đoạn, bài càng dài càng lâu — một video khoảng 20 phút thường xong trong vài phút. Trong lúc chờ, trang tạo bài hiện rõ đang ở bước nào và ước lượng thời gian còn lại; đừng tạo lại cùng một bài, vì job vẫn đang chạy phía máy chủ kể cả khi bạn mất kết nối giữa chừng — hãy kiểm tra thư viện sau ít phút.',
      'Một số nền tảng yêu cầu đăng nhập mới lấy được nội dung (video riêng tư, khoá vùng): hệ thống sẽ báo rõ, và cách xử lý đơn giản nhất là thử một liên kết công khai khác. Khách chưa đăng nhập được tạo đúng 1 bài miễn phí; đăng ký hoặc đăng nhập để tạo không giới hạn.',
    ],
  },
  {
    id: 'tu-dien-va-cefr',
    title: 'Từ điển và cấp CEFR',
    keywords: [
      'tu dien', 'từ điển', 'tra tu', 'CEFR', 'cap do', 'cấp độ',
      'A1', 'A2', 'B1', 'B2', 'C1', 'nghia viet', 'nghĩa Việt',
      'phat am', 'phát âm', 'ho tu', 'họ từ', 'luu tu', 'lưu từ',
    ],
    body: [
      'Trang Từ điển tra nghĩa trong kho từ điển riêng của ArticlesPractice: mỗi từ có phiên âm, nút phát âm (nếu đã có audio), định nghĩa tiếng Anh, nghĩa tiếng Việt, câu ví dụ, các dạng khác của từ và họ từ — bấm vào một từ trong họ từ để tra tiếp từ đó.',
      'Ô tìm kiếm gợi ý theo tiền tố: gõ từ 2 ký tự là thấy các từ bắt đầu bằng những chữ đó kèm huy hiệu cấp. Tra không thấy từ, hãy kiểm tra chính tả hoặc thử dạng gốc của từ (ví dụ tra “run” thay cho “running”) — các dạng biến hình thường được dẫn về từ gốc khi có trong kho. Trang Từ điển mở cho cả khách chưa đăng nhập.',
      'Cấp CEFR cho biết độ khó của từ: A1 dễ nhất, rồi A2, B1, B2, tới C1 cao nhất. Cấp có dấu ~ là cấp ước lượng do hệ thống gán, chưa đối chiếu danh sách chuẩn. Cấp của từ cũng là cơ sở để game Nối Từ chia phòng theo cấp và để Học từ chọn từ mới theo trình độ của bạn.',
      'Bấm “Lưu từ này” ở kết quả tra để đưa từ vào sổ Đã lưu và vào các phiên Học từ sau này. Lịch sử tra của bạn được giữ lại ở trang Từ điển; đăng nhập thì lịch sử lưu theo tài khoản, khách thì lưu trên chính trình duyệt này.',
    ],
  },
  {
    id: 'tai-khoan-va-khach',
    title: 'Tài khoản và dữ liệu khách',
    keywords: [
      'tai khoan', 'tài khoản', 'khach', 'khách', 'guest',
      'dang ky', 'đăng ký', 'dang nhap', 'đăng nhập', 'google',
      'bai free', 'bài free', 'gop du lieu', 'gộp dữ liệu', 'mien phi', 'miễn phí',
    ],
    body: [
      'Chưa có tài khoản, bạn vẫn dùng được: tra từ điển, tạo đúng 1 bài miễn phí và luyện bài đó, xem trước Học từ, Thống kê và Nối Từ bằng dữ liệu mẫu. Các tính năng cần tài khoản gồm: tạo bài không giới hạn, Học từ và sổ từ, Thống kê thật, game Nối Từ, quiz và bài tập AI.',
      'Bài miễn phí của khách không mất khi bạn đăng ký hoặc đăng nhập: ngay sau khi có tài khoản, bài free cùng tiến độ luyện, các lượt luyện và job của khách được chuyển hết về tài khoản của bạn (gộp dữ liệu khách).',
      'Đăng ký bằng email không cần điền tên hiển thị — hệ thống tự đặt một tên ngẫu nhiên thân thiện (ví dụ Sunny4821), bạn đổi tên bất cứ lúc nào ở Cài đặt. Bạn cũng có thể dùng nút “Tiếp tục với Google” để đăng nhập bằng tài khoản Google; nếu email Google trùng email đã đăng ký, hai cách đăng nhập tự liên kết về cùng một tài khoản.',
    ],
  },
  {
    id: 'gop-y-va-ho-tro',
    title: 'Góp ý và hỗ trợ',
    keywords: [
      'gop y', 'góp ý', 'ho tro', 'hỗ trợ', 'feedback', 'bao loi', 'báo lỗi',
      'lien he', 'liên hệ', 'phan hoi', 'phản hồi', 'help', 'tro giup', 'trợ giúp',
    ],
    body: [
      'Cách gửi góp ý: mở mục Góp ý ngay trong bong bóng trợ giúp này, hoặc bấm nút Góp ý trên thanh điều hướng (nút này chỉ hiện khi đã đăng nhập). Viết nội dung bạn muốn nói — điều chưa ổn, lỗi bạn gặp, hay tính năng bạn muốn có — và để lại email liên hệ nếu muốn nhận phản hồi. Góp ý được gửi kèm trang bạn đang mở để người vận hành tái hiện đúng ngữ cảnh.',
      'Kỳ vọng trung thực: ArticlesPractice do một người vận hành. Mọi góp ý đều được đọc, và nếu bạn để lại email, góp ý thường được phản hồi trong ít ngày. Góp ý không đồng nghĩa tính năng sẽ được làm ngay — các ý được gom lại và ưu tiên theo mức ảnh hưởng tới việc học và đợt bảo vệ đồ án.',
      'Gặp lỗi khi đang dùng: hãy mô tả bạn đang ở trang nào, bấm vào đâu và thấy gì — càng cụ thể càng dễ sửa. Nếu một bài tạo mãi không xong, kiểm tra thư viện sau ít phút trước khi tạo lại, vì bài có thể vẫn đang được xử lý phía máy chủ.',
    ],
  },
];

/** Chuẩn hoá để tìm kiếm không phân biệt hoa/thường và dấu tiếng Việt. */
export function normalizeHelpSearchText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd');
}

/**
 * Lọc bài hướng dẫn theo từ khoá: khớp trên tiêu đề + keywords +
 * nội dung, lọc tức thì khi gõ. Ô trống → trả toàn bộ danh sách.
 */
export function filterHelpArticles(
  query: string,
  articles: HelpArticle[] = HELP_ARTICLES,
): HelpArticle[] {
  const q = normalizeHelpSearchText(query.trim());
  if (!q) return articles;
  return articles.filter((article) => {
    const haystack = normalizeHelpSearchText(
      [article.title, ...article.keywords, ...article.body].join(' '),
    );
    return haystack.includes(q);
  });
}
