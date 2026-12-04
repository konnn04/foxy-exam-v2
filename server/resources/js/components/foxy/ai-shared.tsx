import React, { useRef, useState } from 'react';
import { usePage } from '@inertiajs/react';
import { AlertTriangle, Check, Coins, FileText, KeyRound, Upload, X } from 'lucide-react';
import { Field, FxButton, FxTextarea, Pill } from './ui';
import { DOC_ACCEPT, extractText, isImage, isPdf } from '@/lib/documents';
import { DIFFICULTY } from './domain';
import { cn } from '@/lib/utils';

/** Pieces shared by "Tạo câu hỏi bằng AI" (in a set) and "Tạo bộ đề từ file (AI)" (on the bank list). */

export type AiKind = 'single_choice' | 'multiple_choice' | 'true_false' | 'fill_blank' | 'short_answer' | 'essay';
export const KIND_LABEL: Record<AiKind, string> = {
  single_choice: 'Một đáp án đúng',
  multiple_choice: 'Nhiều đáp án đúng',
  true_false: 'Đúng / Sai',
  fill_blank: 'Điền khuyết',
  short_answer: 'Trả lời ngắn',
  essay: 'Tự luận',
};
const TYPE_LABEL: Record<string, string> = {
  SINGLE_CHOICE: 'Một đáp án đúng',
  MULTIPLE_CHOICE: 'Nhiều đáp án đúng',
  TRUE_FALSE: 'Đúng / Sai',
  MULTIPLE_FILL_IN_BLANK: 'Điền khuyết',
  SHORT_ANSWER: 'Trả lời ngắn',
  ESSAY: 'Tự luận',
};
export const PROVIDER_LABEL = { gemini: 'Google Gemini', deepseek: 'DeepSeek' } as const;

/** Where a request would run: the school's own key (free) or the system AI (AI credits). */
export interface AiRun {
  source: 'own' | 'system' | null;
  provider: 'gemini' | 'deepseek' | null;
  files: boolean;
  ai_credits: number;
  cost: number;
}
export interface OrgAi {
  provider: 'gemini' | 'deepseek';
  model: string;
  enabled: boolean;
  has_key: boolean;
  run?: AiRun;
}

export function useAiRun(): AiRun {
  const ai = (usePage().props as { orgAi?: OrgAi | null }).orgAi ?? null;
  if (ai?.run) return ai.run;
  const own = !!ai?.enabled && !!ai?.has_key;
  return { source: own ? 'own' : null, provider: own ? ai!.provider : null, files: own && ai?.provider === 'gemini', ai_credits: 0, cost: 0 };
}

export interface Drafted {
  type: string;
  content: string;
  explanation?: string | null;
  points: number;
  difficulty: string;
  skill?: string | null;
  is_true?: boolean;
  answers?: { content: string; is_correct: boolean }[];
  settings?: { blanks?: { answers: string[] }[]; reference?: string };
}

function xsrf(): string {
  const m = document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : '';
}
export const headers = (json = true): Record<string, string> => ({
  ...(json ? { 'Content-Type': 'application/json' } : {}),
  Accept: 'application/json',
  'X-XSRF-TOKEN': xsrf(),
  'X-Requested-With': 'XMLHttpRequest',
});
export async function readJson<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const first = body?.errors ? (Object.values(body.errors)[0] as string[])[0] : null;
    throw new Error(first || body?.message || `Lỗi ${res.status}`);
  }
  return body as T;
}

/** Small badge: who pays for the next AI request. */
export function AiCreditBadge({ run, credits }: { run: AiRun; credits?: number }) {
  if (run.source === 'own') {
    return (
      <Pill tone="success" size="sm">
        <KeyRound className="size-3" /> Khoá API của trường · không tốn credit
      </Pill>
    );
  }
  if (run.source === 'system') {
    const left = credits ?? run.ai_credits;
    return (
      <Pill tone={left < run.cost ? 'danger' : 'brand'} size="sm">
        <Coins className="size-3" /> AI hệ thống · còn {left.toLocaleString('vi-VN')} credit AI · mỗi lần tạo {run.cost} credit
      </Pill>
    );
  }
  return null;
}

export interface SourceState {
  file: File | null;
  text: string;
  sendFile: boolean;
}
export const EMPTY_SOURCE: SourceState = { file: null, text: '', sendFile: false };

/** File (Word / PDF / image / text) or pasted text. Scans go to the provider as a file when it reads images. */
export function DocumentSource({
  value,
  onChange,
  canSendFiles,
  onError,
  placeholder,
  onReading,
}: {
  value: SourceState;
  onChange: (v: SourceState) => void;
  canSendFiles: boolean;
  onError: (e: string | null) => void;
  placeholder: string;
  onReading?: (busy: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const { file, text } = value;

  const busy = (b: boolean) => {
    setReading(b);
    onReading?.(b);
  };

  const pick = async (f: File) => {
    onError(null);
    setNote(null);
    onChange({ file: f, text: '', sendFile: false });
    busy(true);
    try {
      const r = await extractText(f);
      let sendFile = false;
      if (r.scanned) {
        if (canSendFiles) {
          sendFile = true;
          setNote(isImage(f) ? 'Ảnh sẽ được gửi nguyên bản để Gemini tự nhận dạng chữ (OCR).' : 'PDF này là bản scan: Gemini sẽ tự nhận dạng chữ (OCR) từ tệp gốc.');
        } else {
          onError(
            isImage(f) || !r.text
              ? 'Tệp này là ảnh hoặc bản scan, không có chữ để đọc. Cần AI đọc được ảnh (Gemini), hoặc dán nội dung vào ô bên dưới.'
              : 'PDF có rất ít chữ, có thể là bản scan. Kết quả có thể thiếu; Gemini sẽ đọc tốt hơn.',
          );
        }
      } else {
        setNote(`Đã đọc ${r.text.length.toLocaleString('vi-VN')} ký tự${r.pages ? ` từ ${r.pages} trang` : ''}.`);
      }
      onChange({ file: f, text: r.text, sendFile: sendFile && (isImage(f) || isPdf(f)) });
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      busy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <input ref={input} type="file" hidden accept={DOC_ACCEPT} onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
      {file ? (
        <div className="flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2.5">
          <FileText className="size-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{file.name}</div>
            <div className="text-xs text-muted-foreground">{reading ? 'Đang đọc tệp…' : note}</div>
          </div>
          <FxButton size="sm" onClick={() => input.current?.click()} disabled={reading}>
            Đổi tệp
          </FxButton>
          <button
            type="button"
            aria-label="Bỏ tệp"
            className="cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-muted"
            onClick={() => {
              setNote(null);
              onChange(EMPTY_SOURCE);
            }}
          >
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            e.dataTransfer.files[0] && pick(e.dataTransfer.files[0]);
          }}
          className="flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border-2 border-dashed border-border px-4 py-7 text-center text-sm text-muted-foreground transition hover:border-primary hover:text-foreground"
        >
          <Upload className="size-6" />
          <span className="font-medium text-foreground">Chọn hoặc kéo tệp vào đây</span>
          <span className="text-xs">Word (.docx), PDF, ảnh chụp, .txt — tối đa 15 MB</span>
        </button>
      )}
      <Field label="Hoặc dán nội dung" hint={text ? `${text.length.toLocaleString('vi-VN')} ký tự · AI đọc tối đa 60.000 ký tự đầu` : undefined}>
        <FxTextarea rows={8} value={text} onChange={(e) => onChange({ ...value, text: e.target.value })} placeholder={placeholder} className="text-[13px]" />
      </Field>
    </div>
  );
}

export function KindPicker({ kinds, onChange }: { kinds: AiKind[]; onChange: (k: AiKind[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {(Object.keys(KIND_LABEL) as AiKind[]).map((k) => {
        const on = kinds.includes(k);
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? kinds.filter((x) => x !== k) : [...kinds, k])}
            className={cn('inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-medium transition-colors', on ? 'border-primary bg-primary/12 text-foreground' : 'border-border text-muted-foreground hover:text-foreground')}
          >
            {on && <Check className="size-3.5" />}
            {KIND_LABEL[k]}
          </button>
        );
      })}
    </div>
  );
}

/** The reviewed drafts with a checkbox each; nothing is saved from here. */
export function DraftReview({ drafts, rejected, keep, setKeep }: { drafts: Drafted[]; rejected: string[]; keep: boolean[]; setKeep: (k: boolean[]) => void }) {
  const kept = keep.filter(Boolean).length;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone="success">{drafts.length} câu hợp lệ</Pill>
        {rejected.length > 0 && <Pill tone="warning">{rejected.length} câu bị loại</Pill>}
        <span className="flex-1" />
        <button type="button" className="cursor-pointer text-[13px] font-medium text-brand-fg hover:underline" onClick={() => setKeep(drafts.map(() => kept !== drafts.length))}>
          {kept === drafts.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
        </button>
      </div>

      <ol className="flex flex-col gap-2">
        {drafts.map((d, i) => {
          const diff = DIFFICULTY[d.difficulty as keyof typeof DIFFICULTY];
          return (
            <li key={i}>
              <label className={cn('flex cursor-pointer gap-3 rounded-xl border p-3.5 transition-colors', keep[i] ? 'border-primary/50 bg-primary/5' : 'border-border opacity-70')}>
                <input type="checkbox" className="mt-1 size-4 shrink-0 cursor-pointer accent-[var(--primary)]" checked={keep[i]} onChange={(e) => setKeep(keep.map((k, j) => (j === i ? e.target.checked : k)))} />
                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-muted-foreground">Câu {i + 1}</span>
                    <Pill size="sm">{TYPE_LABEL[d.type] ?? d.type}</Pill>
                    {diff && <Pill size="sm" tone={diff.tone}>{diff.label}</Pill>}
                    {d.skill && <Pill size="sm" tone="outline">{d.skill}</Pill>}
                  </div>
                  <p className="whitespace-pre-line text-sm leading-relaxed">{d.content}</p>
                  {d.answers && (
                    <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                      {d.answers.map((a, j) => (
                        <li key={j} className={cn('flex items-start gap-2 text-[13px]', a.is_correct ? 'font-medium text-success-fg' : 'text-muted-foreground')}>
                          <span className="w-4 shrink-0 font-mono text-xs">{String.fromCharCode(65 + j)}.</span>
                          <span className="min-w-0">{a.content}</span>
                          {a.is_correct && <Check className="mt-0.5 size-3.5 shrink-0" />}
                        </li>
                      ))}
                    </ul>
                  )}
                  {d.type === 'TRUE_FALSE' && <p className="mt-1.5 text-[13px] font-medium text-success-fg">Đáp án: {d.is_true ? 'Đúng' : 'Sai'}</p>}
                  {d.settings?.blanks && <p className="mt-1.5 text-[13px] text-success-fg">Đáp án: {d.settings.blanks.map((b, j) => `[${j + 1}] ${b.answers.join(' / ')}`).join('; ')}</p>}
                  {d.settings?.reference && <p className="mt-1.5 text-[13px] text-success-fg">Đáp án mẫu: {d.settings.reference}</p>}
                  {d.explanation && <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">Giải thích: {d.explanation}</p>}
                </div>
              </label>
            </li>
          );
        })}
      </ol>

      {rejected.length > 0 && (
        <details className="rounded-lg border border-border px-3 py-2 text-[13px]">
          <summary className="cursor-pointer text-muted-foreground">Vì sao {rejected.length} câu bị loại</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            {rejected.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg bg-danger/10 px-3 py-2.5 text-[13px] text-danger-fg">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      {error}
    </div>
  );
}
