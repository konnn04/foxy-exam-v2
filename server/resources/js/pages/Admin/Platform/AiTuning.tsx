import React, { useMemo, useState } from 'react';
import { router } from '@inertiajs/react';
import { Cpu, RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import AdminLayout from '@/layouts/AdminLayout';
import { type TeamItem } from '@/components/team-switcher';
import { Field, FormSection, FxButton, FxInput, PageHeader, Panel, Pill, Segmented, Switch } from '@/components/foxy/ui';
import { cn } from '@/lib/utils';

interface Agent {
  face_fps: number;
  object_fps: number;
  phone_fps: number;
  screen_fps: number;
  object_min_score: number;
  face_match_threshold: number;
  object_model: string;
  device_window: number;
  device_need: number;
  device_cooldown: number;
  face_window: number;
  face_need: number;
  face_cooldown: number;
  people_window: number;
  people_need: number;
  people_cooldown: number;
}
interface Media {
  camera_resolution: string;
  camera_fps: number;
  camera_bitrate_kbps: number;
  screen_resolution: string;
  screen_fps: number;
  screen_bitrate_kbps: number;
  simulcast: boolean;
}
interface ModelOption {
  value: string;
  label: string;
  family: 'torchvision' | 'yolo';
  licence: string;
  note: string;
}
interface ObjectService {
  device: string | null;
  default: string | null;
  loaded: string[];
  available: string[];
}
interface Props {
  user: any;
  teams: TeamItem[];
  agent: Agent;
  media: Media;
  defaults: { agent: Agent; media: Media };
  models: ModelOption[];
  cameraResolutions: string[];
  screenResolutions: string[];
  objectService: ObjectService | null;
}

type NumKey<T> = { [K in keyof T]: T[K] extends number ? K : never }[keyof T];
type Bounds = [min: number, max: number, step: number];

// same bounds as App\Support\AiTuning::rules()
const AGENT_BOUNDS: Record<NumKey<Agent>, Bounds> = {
  face_fps: [0.2, 5, 0.1],
  object_fps: [0.2, 5, 0.1],
  phone_fps: [0.2, 5, 0.1],
  screen_fps: [0.05, 2, 0.05],
  object_min_score: [0.2, 0.95, 0.05],
  face_match_threshold: [0.1, 0.9, 0.01],
  device_window: [1, 20, 1],
  device_need: [1, 20, 1],
  device_cooldown: [10, 3600, 10],
  face_window: [1, 20, 1],
  face_need: [1, 20, 1],
  face_cooldown: [10, 3600, 10],
  people_window: [1, 20, 1],
  people_need: [1, 20, 1],
  people_cooldown: [10, 3600, 10],
};
const MEDIA_BOUNDS: Record<NumKey<Media>, Bounds> = {
  camera_fps: [5, 30, 1],
  camera_bitrate_kbps: [150, 2500, 50],
  screen_fps: [1, 15, 1],
  screen_bitrate_kbps: [150, 3000, 50],
};

const RULES = [
  { key: 'device', type: 'PROHIBITED_DEVICE', label: 'Vật cấm', desc: 'Cùng một vật cấm trên camera thí sinh hoặc camera phụ.' },
  { key: 'face', type: 'FACE_MISMATCH', label: 'Sai khuôn mặt', desc: 'Khuôn mặt khác ảnh đăng ký (chỉ tính khung có đúng một mặt).' },
  { key: 'people', type: 'MULTIPLE_PEOPLE', label: 'Nhiều người', desc: 'Hơn một người trên camera phụ.' },
] as const;

function check(agent: Agent, media: Media): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const [k, [min, max]] of Object.entries(AGENT_BOUNDS)) {
    const v = agent[k as NumKey<Agent>];
    if (!Number.isFinite(v) || v < min || v > max) errors[`agent.${k}`] = `Từ ${min} đến ${max}.`;
  }
  for (const [k, [min, max]] of Object.entries(MEDIA_BOUNDS)) {
    const v = media[k as NumKey<Media>];
    if (!Number.isFinite(v) || v < min || v > max) errors[`media.${k}`] = `Từ ${min} đến ${max}.`;
  }
  for (const r of RULES) {
    if (agent[`${r.key}_need`] > agent[`${r.key}_window`]) errors[`agent.${r.key}_need`] = 'Không lớn hơn số khung xét.';
  }
  return errors;
}

function NumInput({ value, bounds, suffix, onChange, className }: { value: number; bounds: Bounds; suffix?: string; onChange: (v: number) => void; className?: string }) {
  const [min, max, step] = bounds;
  return (
    <FxInput
      type="number"
      inputMode="decimal"
      min={min}
      max={max}
      step={step}
      suffix={suffix}
      className={className}
      value={Number.isFinite(value) ? value : ''}
      onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))}
    />
  );
}

const range = (b: Bounds, unit = '') => `${b[0]}–${b[1]}${unit}`;

/** /admin/platform/ai-tuning: how often and how strictly the supervisor agent analyses, and the exam app's video quality. */
export default function PlatformAiTuning({ user, teams, agent: savedAgent, media: savedMedia, defaults, models, cameraResolutions, screenResolutions, objectService }: Props) {
  const [agent, setAgent] = useState<Agent>(savedAgent);
  const [media, setMedia] = useState<Media>(savedMedia);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const setA = <K extends keyof Agent>(k: K, v: Agent[K]) => setAgent((a) => ({ ...a, [k]: v }));
  const setM = <K extends keyof Media>(k: K, v: Media[K]) => setMedia((m) => ({ ...m, [k]: v }));
  const dirty = useMemo(() => JSON.stringify({ agent, media }) !== JSON.stringify({ agent: savedAgent, media: savedMedia }), [agent, media, savedAgent, savedMedia]);
  const isDefault = JSON.stringify({ agent, media }) === JSON.stringify(defaults);
  const available = objectService?.available ?? null;

  const def = (v: number | string | boolean, unit = '') => `Mặc định ${typeof v === 'boolean' ? (v ? 'bật' : 'tắt') : v}${unit}.`;

  const save = () => {
    const local = check(agent, media);
    setErrors(local);
    if (Object.keys(local).length) return;
    setSaving(true);
    router.post('/admin/platform/ai-tuning', { agent, media } as any, {
      preserveScroll: true,
      onError: setErrors,
      onSuccess: () => setErrors({}),
      onFinish: () => setSaving(false),
    });
  };

  const reset = () => {
    setAgent(defaults.agent);
    setMedia(defaults.media);
    setErrors({});
  };

  return (
    <AdminLayout user={user} teams={teams} currentTab="ai-tuning" title="Cấu hình AI & media" breadcrumbs={[{ label: 'Quản trị nền tảng' }, { label: 'Cấu hình AI & media' }]}>
      <div className="flex flex-col gap-5">
        <PageHeader
          title="Cấu hình AI & media"
          desc="Áp dụng cho mọi đơn vị, không cần triển khai lại. Agent giám sát nhận cấu hình mới trong khoảng 1 phút; ứng dụng thi FoxyClient áp dụng chất lượng hình từ lượt vào thi tiếp theo."
          badges={dirty ? <Pill tone="warning">Chưa lưu</Pill> : isDefault ? <Pill tone="neutral">Mặc định</Pill> : <Pill tone="brand">Đã tuỳ chỉnh</Pill>}
        />

        <Panel>
          <FormSection
            title="Tần suất phân tích"
            desc="Số khung hình mỗi giây agent lấy để phân tích. Cao hơn thì phát hiện sớm hơn nhưng tốn CPU/GPU tỉ lệ thuận với số thí sinh."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Khuôn mặt (danh tính)" error={errors['agent.face_fps']} hint={`${def(defaults.agent.face_fps, ' khung/s')} Khoảng ${range(AGENT_BOUNDS.face_fps)}.`}>
                <NumInput value={agent.face_fps} bounds={AGENT_BOUNDS.face_fps} suffix="khung/s" onChange={(v) => setA('face_fps', v)} />
              </Field>
              <Field label="Vật cấm (camera thí sinh)" error={errors['agent.object_fps']} hint={`${def(defaults.agent.object_fps, ' khung/s')} Khoảng ${range(AGENT_BOUNDS.object_fps)}.`}>
                <NumInput value={agent.object_fps} bounds={AGENT_BOUNDS.object_fps} suffix="khung/s" onChange={(v) => setA('object_fps', v)} />
              </Field>
              <Field label="Camera phụ (điện thoại)" error={errors['agent.phone_fps']} hint={`${def(defaults.agent.phone_fps, ' khung/s')} Vật cấm, nhiều người, lệch góc.`}>
                <NumInput value={agent.phone_fps} bounds={AGENT_BOUNDS.phone_fps} suffix="khung/s" onChange={(v) => setA('phone_fps', v)} />
              </Field>
              <Field label="Ảnh màn hình kèm minh chứng" error={errors['agent.screen_fps']} hint={`${def(defaults.agent.screen_fps, ' khung/s')} Chỉ lưu khung mới nhất để đính kèm vi phạm.`}>
                <NumInput value={agent.screen_fps} bounds={AGENT_BOUNDS.screen_fps} suffix="khung/s" onChange={(v) => setA('screen_fps', v)} />
              </Field>
            </div>
          </FormSection>

          <FormSection title="Ngưỡng" desc="Độ tin cậy tối thiểu của một vật thể và độ giống tối thiểu (cosine) để coi là cùng một người.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Điểm tối thiểu của vật thể" error={errors['agent.object_min_score']} hint={`${def(defaults.agent.object_min_score)} Cao hơn: ít báo nhầm, dễ bỏ sót.`}>
                <NumInput value={agent.object_min_score} bounds={AGENT_BOUNDS.object_min_score} onChange={(v) => setA('object_min_score', v)} />
              </Field>
              <Field label="Ngưỡng khớp khuôn mặt" error={errors['agent.face_match_threshold']} hint={`${def(defaults.agent.face_match_threshold)} Dưới ngưỡng là "khác người". Cao hơn: chặt hơn, dễ báo nhầm.`}>
                <NumInput value={agent.face_match_threshold} bounds={AGENT_BOUNDS.face_match_threshold} onChange={(v) => setA('face_match_threshold', v)} />
              </Field>
            </div>
          </FormSection>

          <FormSection
            title="Quy tắc báo vi phạm"
            desc="Vi phạm chỉ được ghi khi điều kiện xuất hiện ở N trong M khung được phân tích gần nhất, sau đó im lặng trong thời gian chờ. M khung kéo dài M ÷ tần suất giây."
          >
            <div className="flex flex-col gap-3">
              {RULES.map((r) => (
                <div key={r.key} className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-[minmax(0,1fr)_110px_110px_140px] sm:items-start">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{r.label}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">{r.type}</div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {r.desc} Mặc định {defaults.agent[`${r.key}_need`]}/{defaults.agent[`${r.key}_window`]}, chờ {defaults.agent[`${r.key}_cooldown`]} s.
                    </div>
                  </div>
                  <Field label="N (cần)" error={errors[`agent.${r.key}_need`]}>
                    <NumInput value={agent[`${r.key}_need`]} bounds={AGENT_BOUNDS[`${r.key}_need`]} suffix="khung" onChange={(v) => setA(`${r.key}_need`, v)} />
                  </Field>
                  <Field label="M (xét)" error={errors[`agent.${r.key}_window`]}>
                    <NumInput value={agent[`${r.key}_window`]} bounds={AGENT_BOUNDS[`${r.key}_window`]} suffix="khung" onChange={(v) => setA(`${r.key}_window`, v)} />
                  </Field>
                  <Field label="Thời gian chờ" error={errors[`agent.${r.key}_cooldown`]}>
                    <NumInput value={agent[`${r.key}_cooldown`]} bounds={AGENT_BOUNDS[`${r.key}_cooldown`]} suffix="giây" onChange={(v) => setA(`${r.key}_cooldown`, v)} />
                  </Field>
                </div>
              ))}
            </div>
          </FormSection>

          <FormSection
            title="Mô hình phát hiện vật thể"
            desc="Mô hình lớn chính xác hơn nhưng chậm hơn nhiều trên CPU. Dịch vụ vật thể nạp mô hình khi cần và chỉ giữ mô hình đang chọn trong bộ nhớ (đổi mô hình thì mô hình cũ được giải phóng)."
          >
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <Cpu className="size-4 text-muted-foreground" />
              {objectService ? (
                <>
                  <span>
                    Dịch vụ vật thể chạy trên <b>{objectService.device === 'cuda' ? 'GPU (CUDA)' : (objectService.device ?? '?').toUpperCase()}</b>
                  </span>
                  <span className="text-muted-foreground">· đang nạp: {objectService.loaded.length ? objectService.loaded.join(', ') : 'chưa có'}</span>
                </>
              ) : (
                <span className="text-muted-foreground">Không liên lạc được dịch vụ vật thể: chưa biết mô hình nào đã cài.</span>
              )}
            </div>
            {errors['agent.object_model'] && (
              <span role="alert" className="text-xs text-danger-fg">
                {errors['agent.object_model']}
              </span>
            )}
            <div role="radiogroup" aria-label="Mô hình vật thể" className="grid gap-2 sm:grid-cols-2">
              {models.map((m) => {
                const on = agent.object_model === m.value;
                const installed = available ? available.includes(m.value) : m.family === 'torchvision';
                return (
                  <button
                    key={m.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={!installed}
                    onClick={() => setA('object_model', m.value)}
                    className={cn(
                      'flex cursor-pointer flex-col items-start gap-1 rounded-[10px] border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55',
                      on ? 'border-primary bg-primary/8' : 'border-border bg-card hover:border-foreground/20',
                    )}
                  >
                    <span className="flex w-full items-center gap-2 text-sm font-semibold">
                      <span className={cn('size-3.5 shrink-0 rounded-full', on ? 'border-4 border-primary' : 'border-2 border-foreground/30')} />
                      <span className="min-w-0 flex-1 truncate">{m.label}</span>
                      {m.value === defaults.agent.object_model && <Pill tone="neutral">mặc định</Pill>}
                    </span>
                    <span className="text-xs text-muted-foreground">{m.note}</span>
                    <span className="flex flex-wrap gap-1.5">
                      <Pill tone={m.licence === 'AGPL-3.0' ? 'warning' : 'success'}>{m.licence}</Pill>
                      {!installed && <Pill tone="outline">chưa cài</Pill>}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              YOLO (Ultralytics) dùng giấy phép AGPL-3.0: phân phối kèm sản phẩm thương mại đòi hỏi công bố mã nguồn theo AGPL hoặc mua giấy phép Enterprise của Ultralytics.
              Chỉ có khi dịch vụ vật thể được dựng với <code>YOLO=1</code>.
            </p>
          </FormSection>

          <FormSection title="Camera thí sinh" desc="Chất lượng camera FoxyClient gửi lên cho giám thị và agent. Bitrate cao hơn cho hình nét hơn nhưng tốn băng thông mạng của phòng thi.">
            <Field label="Độ phân giải" error={errors['media.camera_resolution']} hint={def(defaults.media.camera_resolution)}>
              <Segmented options={cameraResolutions.map((r) => ({ value: r, label: r.replace('x', '×') }))} value={media.camera_resolution} onChange={(v) => setM('camera_resolution', v)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Khung hình" error={errors['media.camera_fps']} hint={`${def(defaults.media.camera_fps, ' khung/s')} Khoảng ${range(MEDIA_BOUNDS.camera_fps)}.`}>
                <NumInput value={media.camera_fps} bounds={MEDIA_BOUNDS.camera_fps} suffix="khung/s" onChange={(v) => setM('camera_fps', v)} />
              </Field>
              <Field label="Bitrate tối đa" error={errors['media.camera_bitrate_kbps']} hint={`${def(defaults.media.camera_bitrate_kbps, ' kbps')} Khoảng ${range(MEDIA_BOUNDS.camera_bitrate_kbps)}.`}>
                <NumInput value={media.camera_bitrate_kbps} bounds={MEDIA_BOUNDS.camera_bitrate_kbps} suffix="kbps" onChange={(v) => setM('camera_bitrate_kbps', v)} />
              </Field>
            </div>
          </FormSection>

          <FormSection title="Chia sẻ màn hình" desc="Màn hình ưu tiên giữ độ nét chữ (giảm khung hình khi mạng yếu). Độ phân giải là mức trần, màn hình nhỏ hơn giữ nguyên.">
            <Field label="Độ phân giải tối đa" error={errors['media.screen_resolution']} hint={def(defaults.media.screen_resolution)}>
              <Segmented options={screenResolutions.map((r) => ({ value: r, label: r.replace('x', '×') }))} value={media.screen_resolution} onChange={(v) => setM('screen_resolution', v)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Khung hình" error={errors['media.screen_fps']} hint={`${def(defaults.media.screen_fps, ' khung/s')} Khoảng ${range(MEDIA_BOUNDS.screen_fps)}.`}>
                <NumInput value={media.screen_fps} bounds={MEDIA_BOUNDS.screen_fps} suffix="khung/s" onChange={(v) => setM('screen_fps', v)} />
              </Field>
              <Field label="Bitrate tối đa" error={errors['media.screen_bitrate_kbps']} hint={`${def(defaults.media.screen_bitrate_kbps, ' kbps')} Khoảng ${range(MEDIA_BOUNDS.screen_bitrate_kbps)}.`}>
                <NumInput value={media.screen_bitrate_kbps} bounds={MEDIA_BOUNDS.screen_bitrate_kbps} suffix="kbps" onChange={(v) => setM('screen_bitrate_kbps', v)} />
              </Field>
            </div>
            <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
              <div>
                <div className="text-sm font-medium">Simulcast</div>
                <div className="text-xs text-muted-foreground">
                  Gửi thêm bản chất lượng thấp để màn hình giám sát nhiều thí sinh nhẹ hơn; tốn thêm khoảng 30% băng thông tải lên. {def(defaults.media.simulcast)}
                </div>
              </div>
              <Switch checked={media.simulcast} onChange={(v) => setM('simulcast', v)} label="Simulcast" />
            </div>
          </FormSection>
        </Panel>

        <div className="flex flex-wrap items-center gap-2">
          <span className="flex-1 text-[13px] text-muted-foreground">
            <SlidersHorizontal className="mr-1 inline size-3.5" />
            Mọi thay đổi được ghi vào Lịch sử thao tác.
          </span>
          <FxButton icon={RotateCcw} disabled={isDefault} onClick={reset} title="Điền giá trị mặc định vào biểu mẫu, bấm Lưu để áp dụng">
            Khôi phục mặc định
          </FxButton>
          <FxButton variant="primary" icon={Save} disabled={saving || !dirty} onClick={save}>
            {saving ? 'Đang lưu…' : 'Lưu cấu hình'}
          </FxButton>
        </div>
      </div>
    </AdminLayout>
  );
}
