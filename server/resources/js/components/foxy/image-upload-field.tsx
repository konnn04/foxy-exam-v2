import React, { useRef, useState } from 'react';
import { ImageIcon, Loader2, RotateCcw, Upload } from 'lucide-react';
import { FxButton, FxInput } from '@/components/foxy/ui';
import { useDialog } from '@/components/foxy/dialogs';

function xsrf(): string {
  const m = document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : '';
}

/** Image URL input with upload to the website media store (POST /admin/site/upload, platform admin only). */
export function ImageUploadField({ value, onChange, fallback = '' }: { value: string; onChange: (v: string) => void; fallback?: string }) {
  const dialog = useDialog();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [broken, setBroken] = useState(false);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const res = await fetch('/admin/site/upload', {
        method: 'POST',
        body,
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'X-XSRF-TOKEN': xsrf(), 'X-Requested-With': 'XMLHttpRequest' },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.errors?.file?.[0] || json?.message || `Lỗi ${res.status}`);
      setBroken(false);
      onChange(json.url);
    } catch (e) {
      await dialog.alert({ title: 'Không tải được ảnh', text: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="flex items-center gap-3">
      <div className="flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
        {value && !broken ? <img src={value} alt="" className="size-full object-contain" onError={() => setBroken(true)} /> : <ImageIcon className="size-5 text-muted-foreground" />}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <FxInput
          value={value}
          onChange={(e) => {
            setBroken(false);
            onChange(e.target.value);
          }}
          placeholder="/duong-dan-anh hoặc https://…"
          mono
        />
        <div className="flex items-center gap-2">
          <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          <FxButton size="sm" icon={busy ? Loader2 : Upload} disabled={busy} onClick={() => input.current?.click()}>
            {busy ? 'Đang tải…' : 'Tải ảnh lên'}
          </FxButton>
          {value !== fallback && (
            <button type="button" className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:underline" onClick={() => onChange(fallback)}>
              <RotateCcw className="size-3" /> {fallback ? 'Mặc định' : 'Bỏ ảnh'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
