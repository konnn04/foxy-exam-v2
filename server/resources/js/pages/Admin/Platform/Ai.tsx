import React, { useState } from 'react';
import { router } from '@inertiajs/react';
import { CheckCircle2, KeyRound, Loader2, PlugZap, Save, Sparkles } from 'lucide-react';
import AdminLayout from '@/layouts/AdminLayout';
import { type TeamItem } from '@/components/team-switcher';
import { Field, FxButton, FxInput, PageHeader, Panel, PanelTitle, Pill, RadioCards, Switch } from '@/components/foxy/ui';
import { headers } from '@/components/foxy/ai-shared';

interface SystemAi {
  provider: 'gemini' | 'deepseek';
  model: string;
  enabled: boolean;
  has_key: boolean;
  key_hint: string | null;
}
interface Provider {
  value: 'gemini' | 'deepseek';
  label: string;
  model: string;
  files: boolean;
}

/** /admin/platform/ai: the platform's own AI key, used by schools without a key of their own (AI credits). */
export default function PlatformAi({ user, teams, systemAi, providers, costs }: { user: any; teams: TeamItem[]; systemAi: SystemAi; providers: Provider[]; costs: { exam: number; ai: number } }) {
  const [provider, setProvider] = useState<SystemAi['provider']>(systemAi.provider);
  const [model, setModel] = useState(systemAi.model);
  const [enabled, setEnabled] = useState(systemAi.enabled);
  const [key, setKey] = useState('');
  const [examCost, setExamCost] = useState(costs.exam);
  const [aiCost, setAiCost] = useState(costs.ai);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const meta = providers.find((p) => p.value === provider) ?? providers[0];

  const save = (removeKey = false) => {
    setSaving(true);
    router.post(
      '/admin/platform/ai',
      { provider, model, enabled, api_key: key || null, remove_key: removeKey, exam_cost: examCost, ai_cost: aiCost },
      {
        preserveScroll: true,
        onError: setErrors,
        onSuccess: () => {
          setKey('');
          setErrors({});
          setTest(null);
        },
        onFinish: () => setSaving(false),
      },
    );
  };

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    try {
      const res = await fetch('/admin/platform/ai/test', { method: 'POST', credentials: 'same-origin', headers: headers(false) });
      const body = await res.json().catch(() => ({}));
      setTest(res.ok && body.ok ? { ok: true, text: `Kết nối được (${body.model}).` } : { ok: false, text: body.message || `Lỗi ${res.status}` });
    } finally {
      setTesting(false);
    }
  };

  return (
    <AdminLayout user={user} teams={teams} currentTab="system-ai" title="AI hệ thống" breadcrumbs={[{ label: 'Quản trị nền tảng' }, { label: 'AI hệ thống' }]}>
      <div className="flex flex-col gap-5">
        <PageHeader
          title="AI hệ thống"
          desc="Khoá AI của nền tảng. Đơn vị chưa có khoá riêng sẽ dùng AI hệ thống để soạn đề và bị trừ credit AI; đơn vị có khoá riêng không tốn credit."
          badges={<Pill tone={systemAi.enabled && systemAi.has_key ? 'success' : 'neutral'}>{systemAi.enabled && systemAi.has_key ? 'Đang bật' : 'Đang tắt'}</Pill>}
        />

        <Panel className="flex flex-col gap-4">
          <PanelTitle
            title={
              <span className="flex items-center gap-2">
                <Sparkles className="size-4 text-brand-fg" /> Nhà cung cấp
              </span>
            }
            desc="Khoá được mã hoá trên máy chủ và không bao giờ gửi về trình duyệt. Có thể bật/tắt việc mở AI hệ thống cho từng đơn vị ở trang Tài khoản & tín dụng."
            actions={
              <div className="flex items-center gap-2 text-[13px]">
                <span className="text-muted-foreground">{enabled ? 'Bật' : 'Tắt'}</span>
                <Switch checked={enabled} onChange={setEnabled} label="Bật AI hệ thống" />
              </div>
            }
          />
          <div className="grid gap-4 lg:grid-cols-2">
            <Field label="Nhà cung cấp">
              <RadioCards
                minWidth={200}
                value={provider}
                onChange={(v) => {
                  setProvider(v);
                  setModel('');
                }}
                options={providers.map((p) => ({ value: p.value, label: p.label, desc: p.files ? 'Đọc được PDF scan và ảnh chụp đề.' : 'Chỉ đọc văn bản (Word, PDF có chữ).' }))}
              />
            </Field>
            <div className="flex flex-col gap-4">
              <Field
                label="Khoá API"
                error={errors.api_key}
                hint={systemAi.has_key && systemAi.provider === provider ? `Đã lưu khoá ${systemAi.key_hint}. Để trống nếu không đổi.` : 'Khoá được mã hoá và không hiển thị lại.'}
                aside={
                  systemAi.has_key ? (
                    <button type="button" className="cursor-pointer text-danger-fg hover:underline" onClick={() => save(true)}>
                      Xoá khoá
                    </button>
                  ) : undefined
                }
              >
                <FxInput type="password" autoComplete="off" mono value={key} onChange={(e) => setKey(e.target.value)} placeholder={provider === 'gemini' ? 'AIza…' : 'sk-…'} />
              </Field>
              <Field label="Mô hình" optional error={errors.model} hint={`Để trống để dùng ${meta?.model}.`}>
                <FxInput mono value={model} onChange={(e) => setModel(e.target.value.trim())} placeholder={meta?.model} />
              </Field>
            </div>
          </div>
        </Panel>

        <Panel className="flex flex-col gap-4">
          <PanelTitle title="Giá credit" desc="Số credit bị trừ cho mỗi thao tác. 0 = miễn phí. Hạn mức credit mỗi chu kỳ cấu hình theo gói ở trang Gói dịch vụ." />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Một lượt thi" hint="Mỗi thí sinh bắt đầu làm bài trừ 1 lượt; tạo kỳ thi không tốn lượt. Số lượt và giá vượt gói đặt theo gói ở trang Gói dịch vụ.">
              <FxInput type="number" value={1} suffix="lượt thi" disabled />
            </Field>
            <Field label="Một lần tạo câu hỏi bằng AI hệ thống" error={errors.ai_cost} hint="Hoàn lại tự động nếu AI lỗi hoặc không trả về câu dùng được.">
              <FxInput type="number" min={0} max={1000} suffix="credit AI" value={aiCost} onChange={(e) => setAiCost(Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
            </Field>
          </div>
        </Panel>

        <div className="flex flex-wrap items-center gap-2">
          {test && (
            <span className={`flex min-w-0 flex-1 items-center gap-1.5 text-[13px] ${test.ok ? 'text-success-fg' : 'text-danger-fg'}`} role="status">
              {test.ok ? <CheckCircle2 className="size-4 shrink-0" /> : <KeyRound className="size-4 shrink-0" />} {test.text}
            </span>
          )}
          {!test && <span className="flex-1" />}
          <FxButton icon={testing ? Loader2 : PlugZap} disabled={testing || !systemAi.has_key} onClick={runTest} title={systemAi.has_key ? undefined : 'Lưu khoá trước rồi kiểm tra'}>
            Kiểm tra kết nối
          </FxButton>
          <FxButton variant="primary" icon={Save} disabled={saving} onClick={() => save()}>
            {saving ? 'Đang lưu…' : 'Lưu cấu hình'}
          </FxButton>
        </div>
      </div>
    </AdminLayout>
  );
}
