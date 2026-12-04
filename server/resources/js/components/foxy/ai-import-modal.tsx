import React, { useState } from 'react';
import { router } from '@inertiajs/react';
import { ArrowLeft, Check, ClipboardCopy, Loader2, Settings2, Sparkles } from 'lucide-react';
import { Field, FxButton, FxInput, FxSelect, FxTextarea, Modal, Segmented, Switch } from './ui';
import { Combobox } from './combobox';
import { useDialog } from './dialogs';
import { DIFFICULTY } from './domain';
import {
  AiCreditBadge,
  DocumentSource,
  DraftReview,
  EMPTY_SOURCE,
  ErrorBox,
  KIND_LABEL,
  KindPicker,
  PROVIDER_LABEL,
  headers,
  readJson,
  useAiRun,
  type AiKind,
  type Drafted,
  type SourceState,
} from './ai-shared';

interface SetMeta {
  name: string;
  code: string;
  subject: string;
}
interface Result {
  questions: Drafted[];
  rejected: string[];
  set: SetMeta;
  ai_credits?: number;
}

const ALL_KINDS = Object.keys(KIND_LABEL) as AiKind[];

/**
 * "Tạo bộ đề từ file (AI)": an exam paper (Word, PDF, photo, pasted text) becomes a whole new question set.
 * "Trích câu có sẵn" copies the paper's questions (and its answer key); "Soạn câu mới" writes new ones from material.
 * The lecturer reviews the drafts, then the set and every kept question are created at once.
 */
export function AiImportModal({ open, onClose, courses }: { open: boolean; onClose: () => void; courses: Array<{ id: number; name: string; code: string }> }) {
  const dialog = useDialog();
  const run = useAiRun();
  const ready = run.source !== null;

  const [via, setVia] = useState<'api' | 'manual'>(ready ? 'api' : 'manual');
  const [mode, setMode] = useState<'extract' | 'generate'>('extract');
  const [source, setSource] = useState<SourceState>(EMPTY_SOURCE);
  const [reading, setReading] = useState(false);
  const [credits, setCredits] = useState<number | undefined>(undefined);

  const [takeAll, setTakeAll] = useState(true);
  const [count, setCount] = useState(20);
  const [keepAnswers, setKeepAnswers] = useState(true);
  const [kinds, setKinds] = useState<AiKind[]>(ALL_KINDS);
  const [difficulty, setDifficulty] = useState('mixed');
  const [language, setLanguage] = useState<'vi' | 'en'>('vi');
  const [points, setPoints] = useState(1);
  const [instructions, setInstructions] = useState('');
  const [pasted, setPasted] = useState('');

  const [courseId, setCourseId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [busy, setBusy] = useState<null | 'generate' | 'copy' | 'parse' | 'save'>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Drafted[] | null>(null);
  const [rejected, setRejected] = useState<string[]>([]);
  const [keep, setKeep] = useState<boolean[]>([]);

  const { file, text, sendFile } = source;
  const effectiveCount = mode === 'extract' && takeAll ? 0 : count;
  const options = { mode, count: effectiveCount, kinds, difficulty, language, points, keep_answers: keepAnswers, instructions };
  const hasSource = text.trim().length > 0 || (sendFile && !!file);
  const outOfCredits = run.source === 'system' && (credits ?? run.ai_credits) < run.cost;

  const reset = () => {
    setDrafts(null);
    setRejected([]);
    setError(null);
    setFieldErrors({});
  };
  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const show = (r: Result) => {
    if (!r.questions.length) {
      setError(r.rejected.length ? `Không có câu nào dùng được. ${r.rejected[0]}` : 'AI không tìm thấy câu hỏi nào. Kiểm tra lại tệp hoặc dán nội dung đề.');
      return;
    }
    setDrafts(r.questions);
    setRejected(r.rejected);
    setKeep(r.questions.map(() => true));
    if (!name) setName(r.set?.name || (file ? file.name.replace(/\.[^.]+$/, '') : 'Bộ đề từ AI'));
    if (!code) setCode(r.set?.code || '');
    if (!description && r.set?.subject) setDescription(`Môn: ${r.set.subject}`);
    if (!courseId && r.set?.subject) {
      const s = r.set.subject.toLowerCase();
      const match = courses.find((c) => c.name.toLowerCase().includes(s) || s.includes(c.name.toLowerCase()));
      if (match) setCourseId(match.id);
    }
  };

  const generate = async () => {
    setBusy('generate');
    setError(null);
    try {
      const fd = new FormData();
      fd.append('text', text);
      if (sendFile && file) fd.append('file', file);
      fd.append('mode', mode);
      fd.append('count', String(effectiveCount));
      kinds.forEach((k) => fd.append('kinds[]', k));
      fd.append('difficulty', difficulty);
      fd.append('language', language);
      fd.append('points', String(points));
      fd.append('keep_answers', keepAnswers ? '1' : '0');
      if (instructions.trim()) fd.append('instructions', instructions.trim());
      const res = await fetch('/admin/question-sets/from-file/generate', { method: 'POST', body: fd, credentials: 'same-origin', headers: headers(false) });
      const body = await readJson<Result>(res);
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
      const res = await fetch('/admin/question-sets/from-file/prompt', { method: 'POST', credentials: 'same-origin', headers: headers(), body: JSON.stringify(options) });
      const { prompt } = await readJson<{ prompt: string }>(res);
      await navigator.clipboard.writeText(`${prompt}\n\n${mode === 'extract' ? 'Exam paper' : 'Source material'}:\n"""\n${text.trim()}\n"""`);
      dialog.toast.success('Đã sao chép prompt kèm nội dung đề');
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
      const res = await fetch('/admin/question-sets/from-file/parse', { method: 'POST', credentials: 'same-origin', headers: headers(), body: JSON.stringify({ json: pasted, points }) });
      show(await readJson<Result>(res));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!drafts) return;
    setBusy('save');
    setError(null);
    setFieldErrors({});
    try {
      const res = await fetch('/admin/question-sets/from-file/save', {
        method: 'POST',
        credentials: 'same-origin',
        headers: headers(),
        body: JSON.stringify({ name, code, course_id: courseId, description: description || null, questions: drafts.filter((_, i) => keep[i]) }),
      });
      if (res.status === 422) {
        const body = await res.json().catch(() => ({}));
        const errs = Object.fromEntries(Object.entries((body.errors ?? {}) as Record<string, string[]>).map(([k, v]) => [k, v[0]]));
        setFieldErrors(errs);
        throw new Error(body.message || 'Dữ liệu chưa hợp lệ.');
      }
      const { url, saved } = await readJson<{ url: string; saved: number }>(res);
      dialog.toast.success(`Đã tạo bộ đề với ${saved} câu hỏi`);
      reset();
      setSource(EMPTY_SOURCE);
      onClose();
      router.visit(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const kept = keep.filter(Boolean).length;

  const footer = drafts ? (
    <>
      <FxButton icon={ArrowLeft} disabled={!!busy} onClick={reset}>
        Làm lại
      </FxButton>
      <FxButton variant="primary" icon={busy === 'save' ? Loader2 : Check} disabled={!!busy || kept === 0 || !name.trim() || !code.trim()} onClick={save}>
        {busy === 'save' ? 'Đang tạo…' : `Tạo bộ đề (${kept} câu)`}
      </FxButton>
    </>
  ) : via === 'api' ? (
    <>
      <FxButton onClick={close} disabled={!!busy}>
        Huỷ
      </FxButton>
      <FxButton variant="primary" icon={busy === 'generate' ? Loader2 : Sparkles} disabled={!!busy || reading || !hasSource || kinds.length === 0 || !ready || outOfCredits} onClick={generate}>
        {busy === 'generate' ? 'AI đang đọc đề…' : mode === 'extract' ? 'Đọc đề' : 'Soạn câu hỏi'}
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

  return (
    <Modal
      open={open}
      onClose={close}
      width={920}
      title="Tạo bộ đề từ file (AI)"
      desc={drafts ? 'Đặt tên bộ đề và xem lại các câu. Bộ đề được tạo ở trạng thái Bản nháp; câu hỏi vẫn sửa được sau đó.' : 'Tải đề thi Word, PDF hoặc ảnh chụp. AI đọc đề thành câu hỏi nháp, bạn duyệt rồi tạo bộ đề mới.'}
      footer={footer}
    >
      {!drafts && (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <Segmented
              stretch
              value={mode}
              onChange={setMode}
              options={[
                { value: 'extract', label: 'Trích câu có sẵn trong đề' },
                { value: 'generate', label: 'Soạn câu mới từ tài liệu' },
              ]}
            />
            <Segmented
              stretch
              value={via}
              onChange={setVia}
              options={[
                { value: 'api', label: run.source === 'system' ? 'AI hệ thống' : 'AI của trường' },
                { value: 'manual', label: 'Tự dán vào chatbot' },
              ]}
            />
          </div>
          {via === 'api' && !ready && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-3 text-[13px]">
              <Settings2 className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">Trường chưa bật Trợ lý AI và chưa được dùng AI hệ thống. Quản trị viên nhập khoá ở Cài đặt tổ chức, hoặc chọn “Tự dán vào chatbot”.</span>
            </div>
          )}
          {via === 'api' && ready && (
            <div className="flex flex-wrap items-center gap-2">
              <AiCreditBadge run={run} credits={credits} />
              {outOfCredits && <span className="text-xs text-danger-fg">Hết credit AI: liên hệ quản trị nền tảng hoặc nhập khoá API riêng.</span>}
            </div>
          )}

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col gap-3">
              <div className="text-[13px] font-medium">{mode === 'extract' ? 'Đề thi' : 'Tài liệu nguồn'}</div>
              <DocumentSource
                value={source}
                onChange={setSource}
                canSendFiles={ready && run.files}
                onError={setError}
                onReading={setReading}
                placeholder={mode === 'extract' ? 'Dán nội dung đề thi, kèm đáp án nếu có…' : 'Dán chương giáo trình hoặc đề cương…'}
              />
            </div>

            <div className="flex min-w-0 flex-col gap-4">
              {mode === 'extract' ? (
                <>
                  <div className="flex items-center gap-3">
                    <Switch checked={takeAll} onChange={setTakeAll} label="Lấy tất cả câu" />
                    <span className="flex-1 text-[13px]">Lấy tất cả câu trong đề (tối đa 100)</span>
                  </div>
                  {!takeAll && (
                    <Field label="Lấy tối đa">
                      <FxInput type="number" min={1} max={100} value={count} onChange={(e) => setCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} suffix="câu đầu" />
                    </Field>
                  )}
                  <div className="flex items-center gap-3">
                    <Switch checked={keepAnswers} onChange={setKeepAnswers} label="Giữ đáp án của đề" />
                    <span className="flex-1 text-[13px]">Giữ đáp án có sẵn trong file (nếu có); câu không có đáp án AI tự giải</span>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Số câu">
                    <FxInput type="number" min={1} max={50} value={count} onChange={(e) => setCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} suffix="câu" />
                  </Field>
                  <Field label="Ngôn ngữ">
                    <FxSelect value={language} onChange={(e) => setLanguage(e.target.value as 'vi' | 'en')}>
                      <option value="vi">Tiếng Việt</option>
                      <option value="en">English</option>
                    </FxSelect>
                  </Field>
                </div>
              )}
              <Field label="Dạng câu hỏi" hint={mode === 'extract' ? 'Câu trong đề được xếp vào dạng gần nhất trong số này.' : 'AI chia đều số câu cho các dạng đã chọn.'}>
                <KindPicker kinds={kinds} onChange={setKinds} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Độ khó">
                  <FxSelect value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
                    <option value="mixed">{mode === 'extract' ? 'AI tự đánh giá' : 'Trộn nhiều mức'}</option>
                    {Object.entries(DIFFICULTY).map(([k, d]) => (
                      <option key={k} value={k}>
                        Toàn bộ: {d.label}
                      </option>
                    ))}
                  </FxSelect>
                </Field>
                <Field label="Điểm mỗi câu">
                  <FxInput type="number" min={0} step={0.25} value={points} onChange={(e) => setPoints(Number(e.target.value))} suffix="điểm" />
                </Field>
              </div>
              <Field label="Yêu cầu thêm" optional>
                <FxTextarea rows={2} maxLength={1000} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Bỏ phần tự luận; chỉ lấy phần I." />
              </Field>
            </div>
          </div>

          {via === 'manual' && (
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="min-w-0 flex-1 text-[13px] leading-relaxed">
                  <b>1.</b> Sao chép prompt (đã kèm nội dung) và dán vào ChatGPT, Gemini hoặc DeepSeek. <b>2.</b> Dán câu trả lời JSON vào ô dưới.
                </span>
                <FxButton icon={busy === 'copy' ? Loader2 : ClipboardCopy} disabled={!!busy || !text.trim() || kinds.length === 0} onClick={copyPrompt}>
                  Sao chép prompt
                </FxButton>
              </div>
              <FxTextarea rows={5} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder='{"set": {…}, "questions": [ … ]}' className="font-mono text-xs" aria-label="Kết quả JSON từ chatbot" />
            </div>
          )}

          {via === 'api' && ready && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              Nội dung được gửi tới {PROVIDER_LABEL[run.provider!]} {run.source === 'own' ? 'bằng khoá API của trường' : 'qua AI hệ thống của nền tảng'}. Không gửi tài liệu có thông tin cá nhân của sinh viên.
            </p>
          )}
        </>
      )}

      {drafts && (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Field label="Tên bộ đề" required error={fieldErrors.name}>
              <FxInput value={name} maxLength={255} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Mã bộ đề" required error={fieldErrors.code}>
              <FxInput mono value={code} maxLength={50} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '-'))} />
            </Field>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Môn học" optional error={fieldErrors.course_id} hint="Để trống: bộ đề dùng chung cho mọi môn.">
              <Combobox
                items={[{ value: 0, label: 'Dùng chung' }, ...courses.map((c) => ({ value: c.id, label: c.name, hint: c.code }))]}
                value={courseId ?? 0}
                onChange={(it) => setCourseId(Number(it.value) || null)}
                placeholder="Chọn môn học…"
              />
            </Field>
            <Field label="Mô tả" optional>
              <FxInput value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
            </Field>
          </div>
          <DraftReview drafts={drafts} rejected={rejected} keep={keep} setKeep={setKeep} />
        </div>
      )}

      <ErrorBox error={error} />
    </Modal>
  );
}
