/**
 * Panel "AI nhận xét" — TT-02 đợt 4 (thiết kế mục 6).
 *
 * Đặt trên trang Thống kê, ngay dưới thẻ Độ chính xác: lớp diễn
 * giải đứng trên số thô. Panel fetch ĐỘC LẬP với summary của trang
 * (service typingDiagnosis) — lỗi của panel không giết phần thống
 * kê đã tải và ngược lại.
 *
 * Đủ 7 trạng thái theo thiết kế 6.3: đang tải (skeleton giữ chiều
 * cao, chống nhảy layout) · chưa đủ dữ liệu (tiến độ bằng số thật
 * từ gate) · đủ dữ liệu chưa có chẩn đoán · đang sinh (nói rõ
 * thời gian chờ 10–30 giây, không để vòng xoay đứng im không lời)
 * · đã có chẩn đoán · chẩn đoán cũ (stale, kèm nút chẩn đoán lại)
 * · lỗi tải (thử lại được).
 *
 * Nút "Luyện 5 phút mẫu này" tạo phiên qua sources.diagnosisPattern
 * (server tự đọc từ từ bản chẩn đoán đã lưu). Nếu createSession trả
 * về một phiên mở KHÁC (bất biến một-phiên-mở) → chặn mềm: báo rõ
 * + nút tới phiên đang mở, tuyệt đối không tự bỏ phiên của user.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  getErrorDiagnosis,
  requestErrorDiagnosis,
  type ErrorDiagnosisState,
  type TypingDiagnosis,
} from '../services/typingDiagnosis';
import { createSession, VocabApiError } from '../services/vocab';
import { primaryButtonClassName } from './ui/Button';

type PanelPhase = 'loading' | 'error' | 'ready';

const PRIMARY_BUTTON_CLASS =
  `px-6 py-3 min-h-[44px] rounded-xl font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50 disabled:cursor-not-allowed ${primaryButtonClassName}`;
const SECONDARY_BUTTON_CLASS =
  'px-5 py-2.5 min-h-[44px] rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-white/85 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50 disabled:cursor-not-allowed';

/** "14:05 24/10" — mốc sinh chẩn đoán ở dòng meta. */
function formatGeneratedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });
}

export default function ErrorDiagnosisPanel() {
  const navigate = useNavigate();
  const [phase, setPhase] = useState<PanelPhase>('loading');
  const [state, setState] = useState<ErrorDiagnosisState | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [drillBusyIndex, setDrillBusyIndex] = useState<number | null>(null);
  /** Id phiên mở đang chặn drill (chặn mềm) — null khi không chặn. */
  const [blockedBySessionId, setBlockedBySessionId] = useState<string | null>(null);
  const [drillError, setDrillError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setPhase('loading');
    try {
      const data = await getErrorDiagnosis();
      if (!mountedRef.current) return;
      setState(data);
      setPhase('ready');
    } catch {
      if (mountedRef.current) setPhase('error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleGenerate = useCallback(async (force: boolean) => {
    setGenerating(true);
    setGenerateError(null);
    try {
      const data = await requestErrorDiagnosis(force);
      if (!mountedRef.current) return;
      setState(data);
      setPhase('ready');
    } catch (err) {
      if (mountedRef.current) {
        // Lỗi có message từ server (vd 429 DIAGNOSIS_FORCE_COOLDOWN /
        // DIAGNOSIS_FORCE_DAILY_LIMIT của INP-04, kèm số phút phải
        // chờ) thì hiện đúng message đó — câu chung chung sẽ giấu
        // mất lý do bị chặn và thời gian chờ thật.
        setGenerateError(
          err instanceof VocabApiError
            ? err.message
            : 'Không sinh được chẩn đoán lúc này. Hãy thử lại sau ít phút.'
        );
      }
    } finally {
      if (mountedRef.current) setGenerating(false);
    }
  }, []);

  const handleDrill = useCallback(
    async (diagnosis: TypingDiagnosis, patternIndex: number) => {
      setDrillBusyIndex(patternIndex);
      setDrillError(null);
      setBlockedBySessionId(null);
      try {
        const payload = await createSession({
          diagnosisPattern: { diagnosisId: diagnosis.id, patternIndex },
        });
        if (!mountedRef.current) return;
        const sc = payload.session.sourceConfig;
        const isRequestedDrill =
          sc?.kind === 'error_drill' &&
          sc?.diagnosisId === diagnosis.id &&
          sc?.patternIndex === patternIndex;
        if (isRequestedDrill) {
          navigate(`/learn/session/${payload.session.id}`);
        } else {
          // Server trả phiên mở sẵn có (bất biến một-phiên-mở):
          // chặn mềm — không điều hướng vào nhầm phiên, không tự
          // bỏ phiên của người học.
          setBlockedBySessionId(payload.session.id);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setDrillError(
          err instanceof VocabApiError
            ? err.message
            : 'Không tạo được lượt luyện. Hãy thử lại.'
        );
      } finally {
        if (mountedRef.current) setDrillBusyIndex(null);
      }
    },
    [navigate]
  );

  return (
    <section
      aria-label="AI nhận xét lỗi gõ"
      className="mb-6 rounded-2xl border border-white/10 bg-white/5 p-6"
    >
      <div className="mb-4 flex items-start gap-3">
        <div className="text-2xl" aria-hidden="true">
          🧠
        </div>
        <div>
          <h2 className="text-lg font-semibold text-white">AI nhận xét lỗi gõ</h2>
          <p className="text-sm text-white/45">
            Gia sư AI soi mẫu lỗi gõ lặp lại của bạn từ các buổi luyện gần đây và kê lượt
            luyện đúng mẫu đó.
          </p>
        </div>
      </div>

      {phase === 'loading' && (
        <div aria-busy="true" role="status" aria-label="Đang tải nhận xét lỗi gõ">
          <div className="skeleton-shimmer mb-3 h-4 w-2/3 rounded bg-white/10" />
          <div className="skeleton-shimmer mb-5 h-4 w-1/2 rounded bg-white/10" />
          <div className="skeleton-shimmer h-24 rounded-xl bg-white/10" />
        </div>
      )}

      {phase === 'error' && (
        <div className="rounded-xl border border-white/10 bg-[var(--surface)] p-5 text-center">
          <p className="mb-4 text-sm text-white/60">
            Không tải được phần nhận xét lỗi gõ. Phần thống kê phía trên không bị ảnh
            hưởng — bạn cứ xem tiếp, hoặc thử tải lại phần này.
          </p>
          <button type="button" onClick={() => void load()} className={PRIMARY_BUTTON_CLASS}>
            Thử lại
          </button>
        </div>
      )}

      {phase === 'ready' && state && (
        <>
          {generating && !state.diagnosis ? (
            <GeneratingView />
          ) : state.status === 'insufficient' ? (
            <InsufficientView state={state} onGoArticles={() => navigate('/')} />
          ) : state.diagnosis ? (
            <DiagnosisView
              state={state}
              diagnosis={state.diagnosis}
              generating={generating}
              generateError={generateError}
              drillBusyIndex={drillBusyIndex}
              blockedBySessionId={blockedBySessionId}
              drillError={drillError}
              onRegenerate={() => void handleGenerate(true)}
              onDrill={(idx) => state.diagnosis && void handleDrill(state.diagnosis, idx)}
              onGoOpenSession={(id) => navigate(`/learn/session/${id}`)}
            />
          ) : (
            <ReadyToGenerateView
              state={state}
              generating={generating}
              generateError={generateError}
              onGenerate={() => void handleGenerate(false)}
            />
          )}
        </>
      )}
    </section>
  );
}

// ─── Trạng thái: đang sinh (chưa có chẩn đoán nào) ───────────

function GeneratingView() {
  return (
    <div aria-busy="true" role="status" aria-label="Đang sinh chẩn đoán lỗi gõ">
      <p className="mb-4 text-sm text-white/70">
        Đang phân tích hồ sơ lỗi của bạn… thường mất 10–30 giây. AI chỉ được nhận xét
        trên đúng các từ bạn đã gõ sai — không suy đoán ngoài dữ kiện.
      </p>
      <div className="skeleton-shimmer mb-3 h-24 rounded-xl bg-white/10" />
      <div className="skeleton-shimmer h-24 rounded-xl bg-white/10" />
    </div>
  );
}

// ─── Trạng thái: chưa đủ dữ liệu ─────────────────────────────

function InsufficientView({
  state,
  onGoArticles,
}: {
  state: ErrorDiagnosisState;
  onGoArticles: () => void;
}) {
  const { gate } = state;
  const rows = [
    { label: 'Buổi luyện có ghi lỗi', have: gate.attempts, need: gate.thresholds.attempts },
    { label: 'Lượt từ sai', have: gate.wrongOccurrences, need: gate.thresholds.wrongOccurrences },
    {
      label: 'Từ sai khác nhau',
      have: gate.distinctWrongWords,
      need: gate.thresholds.distinctWrongWords,
    },
  ];
  const missingParts: string[] = [];
  if (gate.attempts < gate.thresholds.attempts) {
    missingParts.push(`khoảng ${gate.thresholds.attempts - gate.attempts} buổi luyện nữa`);
  }
  if (gate.wrongOccurrences < gate.thresholds.wrongOccurrences) {
    missingParts.push(`thêm ${gate.thresholds.wrongOccurrences - gate.wrongOccurrences} lượt từ sai`);
  }
  if (gate.distinctWrongWords < gate.thresholds.distinctWrongWords) {
    missingParts.push(
      `thêm ${gate.thresholds.distinctWrongWords - gate.distinctWrongWords} từ sai khác nhau`
    );
  }

  return (
    <div>
      <p className="mb-4 text-sm text-white/70">
        Hệ thống cần thêm dữ kiện lỗi gõ trước khi chẩn đoán được mẫu lỗi — chẩn đoán
        dựng trên quá ít lần sai sẽ chỉ là nhiễu, nên tính năng này chờ bạn luyện thêm
        thay vì đoán mò.
      </p>
      <div className="mb-4 space-y-3">
        {rows.map((row) => (
          <div key={row.label}>
            <div className="mb-1 flex items-baseline justify-between text-sm">
              <span className="text-white/60">{row.label}</span>
              <span className="font-mono text-white/85">
                {row.have}/{row.need}
              </span>
            </div>
            <div
              className="h-1.5 overflow-hidden rounded-full bg-white/10"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={row.need}
              aria-valuenow={Math.min(row.have, row.need)}
              aria-label={row.label}
            >
              <div
                className="h-full rounded-full bg-[var(--accent)]"
                style={{ width: `${Math.min(100, (row.have / row.need) * 100)}%` }}
              />
            </div>
          </div>
        ))}
      </div>
      {missingParts.length > 0 && (
        <p className="mb-4 text-sm text-white/60">
          Cứ luyện tiếp — hệ thống cần {missingParts.join(', ')} để đủ dữ kiện chẩn đoán
          mẫu lỗi của bạn.
        </p>
      )}
      <button type="button" onClick={onGoArticles} className={SECONDARY_BUTTON_CLASS}>
        Tới danh sách bài
      </button>
    </div>
  );
}

// ─── Trạng thái: đủ dữ liệu, chưa có chẩn đoán ──────────────

function ReadyToGenerateView({
  state,
  generating,
  generateError,
  onGenerate,
}: {
  state: ErrorDiagnosisState;
  generating: boolean;
  generateError: string | null;
  onGenerate: () => void;
}) {
  return (
    <div>
      <p className="mb-1 text-sm text-white/70">Hồ sơ lỗi của bạn đã đủ để chẩn đoán.</p>
      <p className="mb-4 text-sm text-white/45">
        AI sẽ soi {state.gate.distinctWrongWords} từ sai trong {state.gate.attempts} buổi
        gần đây và chỉ ra 2–3 mẫu lỗi lặp lại nhất của bạn, kèm lượt luyện cho từng mẫu.
      </p>
      <button
        type="button"
        onClick={onGenerate}
        disabled={generating}
        className={PRIMARY_BUTTON_CLASS}
      >
        {generating ? 'Đang phân tích…' : 'Nhận chẩn đoán từ AI'}
      </button>
      {generateError && (
        <p className="mt-3 text-sm text-red-300" role="alert">
          {generateError}
        </p>
      )}
    </div>
  );
}

// ─── Trạng thái: đã có chẩn đoán (kèm stale) ─────────────────

function DiagnosisView({
  state,
  diagnosis,
  generating,
  generateError,
  drillBusyIndex,
  blockedBySessionId,
  drillError,
  onRegenerate,
  onDrill,
  onGoOpenSession,
}: {
  state: ErrorDiagnosisState;
  diagnosis: TypingDiagnosis;
  generating: boolean;
  generateError: string | null;
  drillBusyIndex: number | null;
  blockedBySessionId: string | null;
  drillError: string | null;
  onRegenerate: () => void;
  onDrill: (patternIndex: number) => void;
  onGoOpenSession: (sessionId: string) => void;
}) {
  const drillLocked = drillBusyIndex !== null || generating;
  // STATS-ROWS (2026-11-06): mẫu lỗi thành DÒNG accordion — dòng
  // đầu mở sẵn (openIndex = 0); mở dòng khác thì dòng cũ tự đóng;
  // bấm dòng đang mở thì đóng hẳn (null). User chốt qua thẻ lựa
  // chọn thay cho lưới 2 cột của STATS-DASHBOARD.
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  return (
    <div>
      <p className="mb-4 text-[15px] leading-relaxed text-white/85">{diagnosis.summary}</p>

      {diagnosis.stale && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-4 py-3">
          <p className="min-w-0 flex-1 text-sm text-amber-200">
            ⚠️ Đã có dữ liệu luyện mới kể từ lần chẩn đoán này — nhận xét bên dưới có thể
            chưa phản ánh các buổi gần nhất.
          </p>
          <button
            type="button"
            onClick={onRegenerate}
            disabled={generating}
            className={SECONDARY_BUTTON_CLASS}
          >
            {generating ? 'Đang phân tích lại…' : 'Chẩn đoán lại'}
          </button>
        </div>
      )}

      {generating && (
        <p className="mb-4 text-sm text-white/60" role="status">
          Đang phân tích hồ sơ lỗi… thường mất 10–30 giây.
        </p>
      )}
      {generateError && (
        <p className="mb-4 text-sm text-red-300" role="alert">
          {generateError}
        </p>
      )}

      <div className="space-y-3">
        {diagnosis.patterns.map((pattern, idx) => {
          const isOpen = openIndex === idx;
          const totalOccurrences = pattern.evidence.reduce(
            (sum, ev) => sum + ev.occurrences,
            0
          );
          const detailId = `diagnosis-pattern-detail-${idx}`;
          return (
            <article
              key={`${pattern.code}-${idx}`}
              className="rounded-xl border border-white/10 bg-[var(--surface)]"
            >
              {/* Đầu dòng luôn hiện: nút full-width — trái là tiêu
                  đề + dòng phụ tóm tắt lượt sai, phải là chevron
                  mở rộng (xoay 180° khi đang mở). */}
              <button
                type="button"
                onClick={() => setOpenIndex(isOpen ? null : idx)}
                aria-expanded={isOpen}
                aria-controls={detailId}
                className="flex w-full items-start justify-between gap-3 px-5 py-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                <span className="min-w-0">
                  <span className="block font-semibold text-white">{pattern.title}</span>
                  {pattern.evidence.length > 0 && (
                    <span className="mt-0.5 block text-xs text-white/40">
                      {totalOccurrences} lượt sai · {pattern.evidence.length} từ
                    </span>
                  )}
                </span>
                <svg
                  className={`mt-1 h-4 w-4 shrink-0 text-white/50 transition-transform ${
                    isOpen ? 'rotate-180' : ''
                  }`}
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                  aria-hidden="true"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </button>

              {/* Chi tiết chỉ render khi dòng đang mở — đúng nội
                  dung thẻ gốc: mô tả, chip bằng chứng, dải lời
                  khuyên, nút drill. */}
              {isOpen && (
                <div id={detailId} className="px-5 pb-5">
                  <p className="mb-3 text-sm leading-relaxed text-white/60">
                    {pattern.description}
                  </p>

                  {pattern.evidence.length > 0 && (
                    <div className="mb-3 flex flex-wrap gap-1.5" aria-label="Từ bằng chứng">
                      {pattern.evidence.map((ev) => (
                        <span
                          key={ev.word}
                          className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 font-mono text-xs text-white/75"
                        >
                          {ev.typedSample && ev.typedSample !== ev.word
                            ? `${ev.word} → ${ev.typedSample}`
                            : ev.word}
                          {' · '}sai {ev.occurrences} lần
                        </span>
                      ))}
                    </div>
                  )}

                  <p className="mb-4 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-sm text-[color-mix(in_srgb,var(--accent)_80%,white)]">
                    💡 {pattern.action}
                  </p>

                  {pattern.drillWords.length >= 3 && (
                    <button
                      type="button"
                      onClick={() => onDrill(idx)}
                      disabled={drillLocked}
                      className={SECONDARY_BUTTON_CLASS}
                    >
                      {drillBusyIndex === idx ? 'Đang tạo lượt luyện…' : 'Luyện 5 phút mẫu này'}
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {blockedBySessionId && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-4 py-3">
          <p className="min-w-0 flex-1 text-sm text-amber-200">
            Bạn đang có một phiên học chưa xong — hãy hoàn thành hoặc bỏ phiên đó rồi
            quay lại luyện mẫu này.
          </p>
          <button
            type="button"
            onClick={() => onGoOpenSession(blockedBySessionId)}
            className={SECONDARY_BUTTON_CLASS}
          >
            Tới phiên đang mở
          </button>
        </div>
      )}
      {drillError && (
        <p className="mt-3 text-sm text-red-300" role="alert">
          {drillError}
        </p>
      )}

      <p className="mt-4 text-xs text-white/40">
        Dựa trên {state.gate.attempts} buổi trong{' '}
        {diagnosis.windowDays === 28 ? '4 tuần' : '7 ngày'} qua · Sinh lúc{' '}
        {formatGeneratedAt(diagnosis.generatedAt)} · Nguồn:{' '}
        {diagnosis.source === 'ai' ? 'AI' : 'phân tích tự động'}
      </p>
    </div>
  );
}
