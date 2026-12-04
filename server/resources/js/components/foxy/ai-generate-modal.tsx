import React, { useState } from 'react';
import { router } from '@inertiajs/react';
import { ArrowLeft, Check, ClipboardCopy, Loader2, Settings2, Sparkles } from 'lucide-react';
import { Field, FxButton, FxInput, FxSelect, FxTextarea, Modal, Segmented } from './ui';
import { useDialog } from './dialogs';
import { DIFFICULTY } from './domain';
import {
  AiCreditBadge,
  DocumentSource,
  DraftReview,
  EMPTY_SOURCE,
  ErrorBox,
  KindPicker,
  PROVIDER_LABEL,
  headers,
  readJson,
  useAiRun,
  type AiKind,
  type Drafted,
  type SourceState,
} from './ai-shared';

/**
 * "Tạo câu hỏi bằng AI": a document (Word, PDF, image, text) in, reviewed draft questions out.
 * With the school's API key (free) or the system AI (AI credits) the server calls the provider; otherwise the lecturer
 * copies a ready-made prompt into any chatbot and pastes the JSON answer back. Nothing is saved until the lecturer keeps
 * the questions.
 */
export function AiGenerateModal({ open, onClose, questionSetId }: { open: boolean; onClose: () => void; questionSetId: number }) {
  const dialog = useDialog();
  const run = useAiRun();
  const ready = run.source !== null;
  const canSendFiles = ready && run.files;

  const [mode, setMode] = useState<'api' | 'manual'>(ready ? 'api' : 'manual');
  const [source, setSource] = useState<SourceState>(EMPTY_SOURCE);
  const [reading, setReading] = useState(false);
  const [credits, setCredits] = useState<number | undefined>(undefined);

  const [count, setCount] = useState(10);
  const [kinds, setKinds] = useState<AiKind[]>(['single_choice', 'true_false']);
  const [difficulty, setDifficulty] = useState('mixed');
  const [language, setLanguage] = useState<'vi' | 'en'>('vi');
  const [points, setPoints] = useState(1);
  const [instructions, setInstructions] = useState('');
  const [pasted, setPasted] = useState('');

  const [busy, setBusy] = useState<null | 'generate' | 'copy' | 'parse' | 'save'>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Drafted[] | null>(null);
  const [rejected, setRejected] = useState<string[]>([]);
  const [keep, setKeep] = useState<boolean[]>([]);

  const { file, text, sendFile } = source;
  const options = { count, kinds, difficulty, language, points, instructions };

  const reset = () => {
    setDrafts(null);
    setRejected([]);
    setError(null);
  };
  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const hasSource = text.trim().length > 0 || (sendFile && !!file);

  const generate = async () => {
    setBusy('generate');
    setError(null);
    try {
      const fd = new FormData();
      fd.append('text', text);
      if (sendFile && file) fd.append('file', file);
      fd.append('count', String(count));
      kinds.forEach((k) => fd.append('kinds[]', k));
      fd.append('difficulty', difficulty);
      fd.append('language', language);
      fd.append('points', String(points));
      if (instructions.trim()) fd.append('instructions', instructions.trim());
      const res = await fetch(`/admin/question-sets/${questionSetId}/ai/generate`, { method: 'POST', body: fd, credentials: 'same-origin', headers: headers(false) });
      const body = await readJson<{ questions: Drafted[]; rejected: string[]; ai_credits?: number }>(res);
      if (typeof body.ai_credits === 'number') setCredits(body.ai_credits);
      show(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const copyPrompt = async () => {
    setBusy('copy');
    setError(null);
    try {
      const res = await fetch(`/admin/question-sets/${questionSetId}/ai/prompt`, { method: 'POST', credentials: 'same-origin', headers: headers(), body: JSON.stringify(options) });
      const { prompt } = await readJson<{ prompt: string }>(res);
      await navigator.clipboard.writeText(`${prompt}\n\nSource material:\n"""\n${text.trim()}\n"""`);
      dialog.toast.success('Đã sao chép prompt kèm tài liệu');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const parse = async () => {
    setBusy('parse');
    setError(null);
    try {
      const res = await fetch(`/admin/question-sets/${questionSetId}/ai/parse`, { method: 'POST', credentials: 'same-origin', headers: headers(), body: JSON.stringify({ json: pasted, points }) });
      show(await readJson<{ questions: Drafted[]; rejected: string[] }>(res));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const show = (r: { questions: Drafted[]; rejected: string[] }) => {
    if (!r.questions.length) {
      setError(r.rejected.length ? `Không có câu nào dùng được. ${r.rejected[0]}` : 'AI không trả về câu hỏi nào. Thử lại với tài liệu dài hơn hoặc bớt yêu cầu.');
      return;
    }
    setDrafts(r.questions);
    setRejected(r.rejected);
    setKeep(r.questions.map(() => true));
  };

  const save = async () => {
    if (!drafts) return;
    const chosen = drafts.filter((_, i) => keep[i]);
    setBusy('save');
    setError(null);
    try {
      const res = await fetch(`/admin/question-sets/${questionSetId}/ai/save`, { method: 'POST', credentials: 'same-origin', headers: headers(), body: JSON.stringify({ questions: chosen }) });
      const { saved } = await readJson<{ saved: number }>(res);
      dialog.toast.success(`Đã thêm ${saved} câu hỏi vào bộ đề`);
      reset();
      setSource(EMPTY_SOURCE);
      setPasted('');
      onClose();
      router.reload({ only: ['classicalQuestions', 'questionSet', 'orgAi'] });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const kept = keep.filter(Boolean).length;
  const outOfCredits = run.source === 'system' && (credits ?? run.ai_credits) < run.cost;

  const footer = drafts ? (
    <>
      <FxButton icon={ArrowLeft} disabled={!!busy} onClick={reset}>
        Tạo lại
      </FxButton>
      <FxButton variant="primary" icon={busy === 'save' ? Loader2 : Check} disabled={!!busy || kept === 0} onClick={save}>
        {busy === 'save' ? 'Đang thêm…' : `Thêm ${kept} câu vào bộ đề`}
      </FxButton>
    </>
  ) : mode === 'api' ? (
    <>
      <FxButton onClick={close} disabled={!!busy}>
        Huỷ
      </FxButton>
      <FxButton variant="primary" icon={busy === 'generate' ? Loader2 : Sparkles} disabled={!!busy || reading || !hasSource || kinds.length === 0 || !ready || outOfCredits} onClick={generate}>
        {busy === 'generate' ? 'AI đang soạn câu hỏi…' : 'Tạo câu hỏi'}
      </FxButton>
    </>
  ) : (
    <>
      <FxButton onClick={close} disabled={!!busy}>
        Huỷ
      </FxButton>
      <FxButton variant="primary" icon={busy === 'parse' ? Loader2 : Check} disabled={!!busy || !pasted.trim()} onClick={parse}>
        Đọc kết quả
      </FxButton>
    </>
  );

  const apiLabel = run.source === 'own' ? `Dùng AI của trường (${PROVIDER_LABEL[run.provider!]})` : run.source === 'system' ? 'Dùng AI hệ thống' : 'Dùng AI của trường';

  return (
    <Modal
      open={open}
      onClose={close}
      width={880}
      title="Tạo câu hỏi bằng AI"
      desc={drafts ? 'Xem lại trước khi thêm. Bỏ chọn những câu chưa đạt; câu đã thêm vẫn sửa được trong bộ đề.' : 'Tải lên giáo trình, đề cương hoặc đề cũ. AI soạn câu hỏi nháp, bạn duyệt rồi mới thêm vào bộ đề.'}
      footer={footer}
    >
      {!drafts && (
        <>
          <Segmented
            stretch
            value={mode}
            onChange={setMode}
            options={[
              { value: 'api', label: apiLabel },
              { value: 'manual', label: 'Tự dán vào chatbot' },
            ]}
          />
          {mode === 'api' && !ready && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-3 text-[13px]">
              <Settings2 className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">Trường chưa bật Trợ lý AI và chưa được dùng AI hệ thống. Quản trị viên nhập khoá Gemini hoặc DeepSeek ở Cài đặt tổ chức, hoặc chọn “Tự dán vào chatbot”.</span>
            </div>
          )}
          {mode === 'api' && ready && (
            <div className="flex flex-wrap items-center gap-2">
              <AiCreditBadge run={run} credits={credits} />
              {outOfCredits && <span className="text-xs text-danger-fg">Hết credit AI: liên hệ quản trị nền tảng hoặc nhập khoá API riêng.</span>}
            </div>
          )}

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col gap-3">
              <div className="text-[13px] font-medium">Tài liệu nguồn</div>
              <DocumentSource value={source} onChange={setSource} canSendFiles={canSendFiles} onError={setError} onReading={setReading} placeholder="Dán chương giáo trình, đề cương ôn tập hoặc đề thi cũ…" />
            </div>

            <div className="flex min-w-0 flex-col gap-4">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Số câu">
                  <FxInput type="number" min={1} max={50} value={count} onChange={(e) => setCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} suffix="câu" />
                </Field>
                <Field label="Điểm mỗi câu">
                  <FxInput type="number" min={0} step={0.25} value={points} onChange={(e) => setPoints(Number(e.target.value))} suffix="điểm" />
                </Field>
              </div>
              <Field label="Dạng câu hỏi" hint="Chọn một hoặc nhiều dạng; AI chia đều số câu.">
                <KindPicker kinds={kinds} onChange={setKinds} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Độ khó">
                  <FxSelect value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
                    <option value="mixed">Trộn nhiều mức</option>
                    {Object.entries(DIFFICULTY).map(([k, d]) => (
                      <option key={k} value={k}>
                        Toàn bộ: {d.label}
                      </option>
                    ))}
                  </FxSelect>
                </Field>
                <Field label="Ngôn ngữ">
                  <FxSelect value={language} onChange={(e) => setLanguage(e.target.value as 'vi' | 'en')}>
                    <option value="vi">Tiếng Việt</option>
                    <option value="en">English</option>
                  </FxSelect>
                </Field>
              </div>
              <Field label="Yêu cầu thêm" optional>
                <FxTextarea rows={2} maxLength={1000} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Chỉ lấy chương 3; ưu tiên câu vận dụng; không hỏi định nghĩa." />
              </Field>
            </div>
          </div>

          {mode === 'manual' && (
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="min-w-0 flex-1 text-[13px] leading-relaxed">
                  <b>1.</b> Sao chép prompt (đã kèm tài liệu) và dán vào ChatGPT, Gemini hoặc DeepSeek. <b>2.</b> Dán câu trả lời JSON của chatbot vào ô dưới.
                </span>
                <FxButton icon={busy === 'copy' ? Loader2 : ClipboardCopy} disabled={!!busy || !text.trim() || kinds.length === 0} onClick={copyPrompt}>
                  Sao chép prompt
                </FxButton>
              </div>
              <FxTextarea rows={5} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder='{"questions": [ … ]}' className="font-mono text-xs" aria-label="Kết quả JSON từ chatbot" />
            </div>
          )}

          {mode === 'api' && ready && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              Nội dung tài liệu được gửi tới {PROVIDER_LABEL[run.provider!]} {run.source === 'own' ? 'bằng khoá API của trường' : 'qua AI hệ thống của nền tảng'} để soạn câu hỏi. Không gửi tài liệu có thông tin cá nhân của sinh viên.
            </p>
          )}
        </>
      )}

      {drafts && <DraftReview drafts={drafts} rejected={rejected} keep={keep} setKeep={setKeep} />}

      <ErrorBox error={error} />
    </Modal>
  );
}
