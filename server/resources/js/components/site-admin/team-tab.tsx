import React, { useMemo, useState } from 'react';
import { router } from '@inertiajs/react';
import { ArrowDown, ArrowUp, Pencil, Plus, Star, Trash2, Users } from 'lucide-react';
import { EmptyState, Field, FxButton, FxInput, FxTextarea, IconButton, Modal, Panel, PanelTitle, Pill, Switch } from '@/components/foxy/ui';
import { SaveBar, discardChanges, useUnsavedGuard } from '@/components/foxy/save-bar';
import { ImageUploadField } from '@/components/foxy/image-upload-field';
import { useDialog } from '@/components/foxy/dialogs';

export interface MemberRow {
  id: number;
  name: string;
  role_vi: string;
  role_en: string | null;
  bio_vi: string | null;
  bio_en: string | null;
  badge_vi: string | null;
  badge_en: string | null;
  meta: string | null;
  photo_url: string | null;
  email: string | null;
  phone: string | null;
  github: string | null;
  linkedin: string | null;
  group: string;
  featured: boolean;
  visible: boolean;
  sort_order: number;
}

type Form = Omit<MemberRow, 'id' | 'sort_order'>;

const EMPTY: Form = {
  name: '', role_vi: '', role_en: '', bio_vi: '', bio_en: '', badge_vi: '', badge_en: '', meta: '', photo_url: '',
  email: '', phone: '', github: '', linkedin: '', group: 'Nhóm phát triển', featured: false, visible: true,
};

function MemberModal({ member, groups, onClose }: { member: MemberRow | null; groups: string[]; onClose: () => void }) {
  const [form, setForm] = useState<Form>(() => {
    if (!member) return EMPTY;
    const { id: _id, sort_order: _s, ...rest } = member;
    return Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v ?? ''])) as unknown as Form;
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const text = (k: keyof Form) => String(form[k] ?? '');

  const save = () => {
    setBusy(true);
    const opts = { preserveScroll: true, onSuccess: onClose, onError: (e: Record<string, string>) => setErrors(e), onFinish: () => setBusy(false) };
    if (member) router.put(`/admin/site/team/${member.id}`, { ...form }, opts);
    else router.post('/admin/site/team', { ...form }, opts);
  };

  const input = (k: keyof Form, label: string, props: Partial<React.InputHTMLAttributes<HTMLInputElement>> = {}) => (
    <Field label={label} error={errors[k]}>
      <FxInput value={text(k)} onChange={(e) => set(k, e.target.value as never)} {...props} />
    </Field>
  );

  return (
    <Modal
      open
      onClose={onClose}
      width={760}
      title={member ? `Sửa: ${member.name}` : 'Thêm thành viên'}
      footer={
        <>
          <FxButton onClick={onClose}>Huỷ</FxButton>
          <FxButton variant="primary" disabled={busy || !form.name.trim() || !form.role_vi.trim()} onClick={save}>
            {busy ? 'Đang lưu…' : 'Lưu'}
          </FxButton>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {input('name', 'Họ tên', { maxLength: 120, required: true })}
        <Field label="Nhóm" hint="Ví dụ Nhóm phát triển, Cố vấn. Mỗi nhóm là một mục trên trang Về chúng tôi." error={errors.group}>
          <FxInput value={form.group} onChange={(e) => set('group', e.target.value)} list="team-groups" maxLength={80} />
          <datalist id="team-groups">
            {groups.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </Field>
        {input('role_vi', 'Vai trò (Tiếng Việt)', { maxLength: 160 })}
        {input('role_en', 'Vai trò (English)', { maxLength: 160 })}
        {input('badge_vi', 'Nhãn nhỏ (Tiếng Việt)', { maxLength: 80, placeholder: 'KỸ THUẬT & HẠ TẦNG' })}
        {input('badge_en', 'Nhãn nhỏ (English)', { maxLength: 80 })}
        <Field label="Giới thiệu (Tiếng Việt)" error={errors.bio_vi}>
          <FxTextarea value={text('bio_vi')} onChange={(e) => set('bio_vi', e.target.value)} maxLength={2000} />
        </Field>
        <Field label="Giới thiệu (English)" error={errors.bio_en}>
          <FxTextarea value={text('bio_en')} onChange={(e) => set('bio_en', e.target.value)} maxLength={2000} />
        </Field>
        {input('meta', 'Dòng phụ góc phải', { maxLength: 80, placeholder: 'MSSV: 2351050084' })}
        {input('email', 'Email', { type: 'email', maxLength: 190 })}
        {input('phone', 'Điện thoại', { maxLength: 40 })}
        {input('github', 'GitHub', { placeholder: 'https://github.com/…', maxLength: 255 })}
        {input('linkedin', 'LinkedIn', { placeholder: 'https://linkedin.com/in/…', maxLength: 255 })}
      </div>
      <Field label="Ảnh chân dung" hint="Ảnh vuông. Để trống thì thẻ không hiện ảnh." error={errors.photo_url}>
        <ImageUploadField value={text('photo_url')} onChange={(v) => set('photo_url', v)} />
      </Field>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="flex items-center justify-between gap-3 rounded-[10px] bg-surface p-3">
          <span className="text-[13px] font-medium">Nổi bật (trưởng nhóm)</span>
          <Switch checked={form.featured} onChange={(v) => set('featured', v)} label="Nổi bật" />
        </div>
        <div className="flex items-center justify-between gap-3 rounded-[10px] bg-surface p-3">
          <span className="text-[13px] font-medium">Hiện trên website</span>
          <Switch checked={form.visible} onChange={(v) => set('visible', v)} label="Hiện trên website" />
        </div>
      </div>
    </Modal>
  );
}

/** Team of the About page: order and visibility are saved together with the SaveBar, details in a modal. */
export default function TeamTab({ members }: { members: MemberRow[] }) {
  const dialog = useDialog();
  const initial = useMemo(() => members.map((m) => ({ id: m.id, visible: m.visible })), [members]);
  const [order, setOrder] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<MemberRow | 'new' | null>(null);
  const dirty = JSON.stringify(order) !== JSON.stringify(initial);
  useUnsavedGuard(dirty, saving);

  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const groups = useMemo(() => Array.from(new Set(members.map((m) => m.group))), [members]);

  const move = (i: number, d: -1 | 1) =>
    setOrder((o) => {
      const next = [...o];
      [next[i], next[i + d]] = [next[i + d], next[i]];
      return next;
    });

  const save = () => {
    setSaving(true);
    router.post('/admin/site/team/reorder', { items: order }, { preserveScroll: true, onFinish: () => setSaving(false) });
  };

  const remove = async (m: MemberRow) => {
    if (await dialog.confirm({ title: `Xoá ${m.name}?`, text: 'Thành viên sẽ không còn trên trang Về chúng tôi.', confirmLabel: 'Xoá', tone: 'danger' })) {
      router.delete(`/admin/site/team/${m.id}`, { preserveScroll: true });
    }
  };

  return (
    <>
      <Panel className="flex flex-col gap-3.5 pb-4">
        <PanelTitle
          title="Đội ngũ trên trang Về chúng tôi"
          desc="Sắp xếp bằng mũi tên, bật tắt hiển thị rồi bấm Lưu. Thành viên cùng nhóm hiện chung một mục."
          actions={
            <FxButton variant="primary" icon={Plus} disabled={dirty} title={dirty ? 'Lưu thứ tự trước' : undefined} onClick={() => setEditing('new')}>
              Thêm thành viên
            </FxButton>
          }
        />
        {order.length === 0 ? (
          <EmptyState icon={Users} title="Chưa có thành viên" desc="Trang Về chúng tôi sẽ ẩn mục đội ngũ." />
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border">
            {order.map((o, i) => {
              const m = byId.get(o.id);
              if (!m) return null;
              return (
                <div key={o.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                  <div className="flex flex-col">
                    <IconButton icon={ArrowUp} label="Lên" className="size-6" disabled={i === 0} onClick={() => move(i, -1)} />
                    <IconButton icon={ArrowDown} label="Xuống" className="size-6" disabled={i === order.length - 1} onClick={() => move(i, 1)} />
                  </div>
                  <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-sm font-semibold">
                    {m.photo_url ? <img src={m.photo_url} alt="" className="size-full object-cover" /> : m.name.split(' ').pop()?.[0]}
                  </div>
                  <div className={`min-w-0 flex-[1_1_220px] ${o.visible ? '' : 'opacity-50'}`}>
                    <div className="flex flex-wrap items-center gap-1.5 font-medium">
                      {m.name}
                      {m.featured && <Star className="size-3.5 fill-amber-400 text-amber-400" />}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">{m.role_vi}</div>
                  </div>
                  <Pill tone="outline" size="sm">
                    {m.group}
                  </Pill>
                  <Switch checked={o.visible} onChange={(v) => setOrder((s) => s.map((x) => (x.id === o.id ? { ...x, visible: v } : x)))} label="Hiện trên website" />
                  <div className="flex items-center">
                    <IconButton icon={Pencil} label="Sửa" disabled={dirty} onClick={() => setEditing(m)} />
                    <IconButton icon={Trash2} label="Xoá" danger disabled={dirty} onClick={() => remove(m)} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Panel>
      {editing && <MemberModal member={editing === 'new' ? null : editing} groups={groups} onClose={() => setEditing(null)} />}
      <SaveBar visible={dirty} processing={saving} onSave={save} onCancel={discardChanges} saveLabel="Lưu thứ tự" />
    </>
  );
}
