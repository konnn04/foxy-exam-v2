import React, { useMemo, useState } from 'react';
import { router } from '@inertiajs/react';
import { ArrowDown, ArrowUp, ExternalLink, Plus, Trash2 } from 'lucide-react';
import AdminLayout from '@/layouts/AdminLayout';
import { type TeamItem } from '@/components/team-switcher';
import { Field, FxButton, FxInput, FxTextarea, IconButton, PageHeader, Panel, PanelTitle, Segmented, Switch } from '@/components/foxy/ui';
import { SaveBar, discardChanges, useUnsavedGuard } from '@/components/foxy/save-bar';
import { ImageUploadField } from '@/components/foxy/image-upload-field';
import TeamTab, { type MemberRow } from '@/components/site-admin/team-tab';
import PostsTab, { type PostRow, type PostsMeta } from '@/components/site-admin/posts-tab';
import { TRANSLATIONS } from '@/constants/translations';
import { DEFAULT_TERMS } from '@/constants/terms';

type Kind = 'text' | 'area' | 'long' | 'url' | 'image' | 'bool' | 'links';
type Tab = 'general' | 'contact' | 'team' | 'posts';
interface FieldDef {
  key: string;
  label: string;
  kind: Kind;
  /** localized: stored as `<key>.vi` / `<key>.en` */
  loc?: boolean;
  hint?: string;
  /** built-in text shown as placeholder (what the site uses when the field is left empty) */
  builtin?: (lang: 'vi' | 'en') => string;
}
interface Section {
  id: string;
  tab: 'general' | 'contact';
  title: string;
  desc: string;
  fields: FieldDef[];
}

const T = (lang: 'vi' | 'en') => TRANSLATIONS[lang];

const METRIC_DEFAULTS = ['latency', 'ratio', 'cost', 'data'] as const;

const SECTIONS: Section[] = [
  {
    id: 'brand',
    tab: 'general',
    title: 'Thương hiệu',
    desc: 'Tên, logo và khẩu hiệu hiển thị ở đầu và chân mọi trang công khai.',
    fields: [
      { key: 'brand.name', label: 'Tên thương hiệu', kind: 'text' },
      { key: 'brand.badge', label: 'Nhãn cạnh tên (để trống nếu không cần)', kind: 'text' },
      { key: 'brand.logo', label: 'Logo', kind: 'image', hint: 'Ảnh vuông, nền trong suốt, tối thiểu 128×128.' },
      { key: 'brand.tagline', label: 'Khẩu hiệu dưới tên', kind: 'text', loc: true, builtin: (l) => (l === 'vi' ? 'Hệ thống Giám sát Thi cử Trực tuyến' : 'Smart Online Proctoring System') },
    ],
  },
  {
    id: 'banner',
    tab: 'general',
    title: 'Dải thông tin trên cùng',
    desc: 'Thanh tối phía trên thanh điều hướng, thường ghi đơn vị chủ quản.',
    fields: [
      { key: 'banner.enabled', label: 'Hiện dải thông tin', kind: 'bool' },
      { key: 'banner.institution', label: 'Đơn vị', kind: 'text', loc: true, builtin: (l) => T(l).topBanner.institution },
      { key: 'banner.project', label: 'Tên dự án / chương trình', kind: 'text', loc: true, builtin: (l) => T(l).topBanner.project },
      { key: 'banner.faculty', label: 'Khoa / bộ phận (góc phải)', kind: 'text', loc: true, builtin: (l) => T(l).topBanner.faculty },
    ],
  },
  {
    id: 'hero',
    tab: 'general',
    title: 'Trang chủ: phần đầu',
    desc: 'Tiêu đề và mô tả khách nhìn thấy đầu tiên.',
    fields: [
      { key: 'hero.badge', label: 'Nhãn nhỏ phía trên tiêu đề', kind: 'text', loc: true, builtin: (l) => T(l).landing.badge },
      { key: 'hero.title', label: 'Tiêu đề', kind: 'text', loc: true, builtin: (l) => T(l).landing.heroTitle },
      { key: 'hero.highlight', label: 'Dòng nhấn (chữ màu)', kind: 'text', loc: true, builtin: (l) => T(l).landing.heroTitleHighlight },
      { key: 'hero.description', label: 'Mô tả', kind: 'area', loc: true, builtin: (l) => T(l).landing.heroDesc },
    ],
  },
  {
    id: 'metrics',
    tab: 'general',
    title: 'Trang chủ: bốn con số nổi bật',
    desc: 'Mỗi ô gồm một giá trị ngắn và một dòng giải thích.',
    fields: METRIC_DEFAULTS.flatMap((m, i): FieldDef[] => [
      { key: `metrics.${i + 1}.value`, label: `Ô ${i + 1}: giá trị`, kind: 'text', builtin: () => (T('vi').landing.metrics as Record<string, string>)[`${m}Num`] },
      { key: `metrics.${i + 1}.label`, label: `Ô ${i + 1}: giải thích`, kind: 'text', loc: true, builtin: (l) => (T(l).landing.metrics as Record<string, string>)[`${m}Label`] },
    ]),
  },
  {
    id: 'media',
    tab: 'general',
    title: 'Hình ảnh & video',
    desc: 'Ảnh chụp giao diện dùng trên Trang chủ, Tính năng, Tải ứng dụng. Chưa có ảnh thì trang tự hiện khung minh hoạ.',
    fields: [
      { key: 'media.dashboard', label: 'Bảng điều khiển giám thị (ảnh đầu trang chủ)', kind: 'image' },
      { key: 'media.operator', label: 'Giám sát trực tiếp phòng thi', kind: 'image' },
      { key: 'media.kiosk', label: 'Màn hình làm bài của thí sinh', kind: 'image' },
      { key: 'media.phone', label: 'Camera phụ trên điện thoại', kind: 'image' },
      { key: 'media.report', label: 'Biên bản vi phạm', kind: 'image' },
      ...[1, 2, 3, 4, 5, 6].map((n): FieldDef => ({ key: `media.feature.${n}`, label: `Trang Tính năng: ảnh cho tính năng ${n}`, kind: 'image', hint: n === 1 ? 'Để trống để dùng ảnh mặc định của mục tương ứng.' : undefined })),
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n): FieldDef => ({ key: `media.advantage.${n}`, label: `Trang chủ, mục Ưu điểm: ảnh cho ô ${n}`, kind: 'image', hint: n === 1 ? 'Ô 1–2 là ô lớn (16:9), ô 3–8 là ô nhỏ (16:10). Để trống thì hiện khung biểu tượng.' : undefined })),
      { key: 'media.video_url', label: 'Video giới thiệu (đường dẫn nhúng)', kind: 'url', hint: 'Ví dụ: https://www.youtube.com/embed/… hoặc Google Drive …/preview. Để trống để ẩn mục video.' },
    ],
  },
  {
    id: 'contact',
    tab: 'contact',
    title: 'Liên hệ',
    desc: 'Hiển thị ở chân trang và nhận phiếu đăng ký thí điểm.',
    fields: [
      { key: 'contact.email', label: 'Email', kind: 'text' },
      { key: 'contact.phone', label: 'Hotline', kind: 'text' },
      { key: 'contact.zalo', label: 'Link Zalo', kind: 'url', hint: 'Ví dụ https://zalo.me/0387291237. Để trống thì nút Zalo dùng số hotline.' },
      { key: 'chat.enabled', label: 'Trợ lý AI ở góc phải dưới', kind: 'bool', hint: 'Cần đặt CHAT_DEEPSEEK_KEY trên máy chủ. Tắt thì chỉ còn nút Zalo và Liên hệ.' },
      { key: 'contact.phone_role', label: 'Chú thích hotline', kind: 'text', loc: true, builtin: (l) => T(l).footer.leaderRole },
      { key: 'contact.address', label: 'Địa chỉ', kind: 'text', loc: true, builtin: (l) => T(l).footer.address },
    ],
  },
  {
    id: 'footer',
    tab: 'contact',
    title: 'Chân trang',
    desc: 'Mọi chữ và liên kết ở cuối các trang công khai.',
    fields: [
      { key: 'footer.description', label: 'Mô tả', kind: 'area', loc: true, builtin: (l) => T(l).footer.brandDesc },
      { key: 'footer.badge', label: 'Dòng phụ dưới mô tả', kind: 'text', loc: true, builtin: (l) => T(l).footer.stemBadge },
      { key: 'footer.nav_title', label: 'Tiêu đề cột liên kết', kind: 'text', loc: true, builtin: (l) => T(l).footer.navTitle },
      { key: 'footer.links', label: 'Liên kết', kind: 'links', hint: 'Đường dẫn bắt đầu bằng / (trang trong website) hoặc https://. Xoá hết để ẩn cột này.' },
      { key: 'footer.contact_title', label: 'Tiêu đề cột liên hệ', kind: 'text', loc: true, builtin: (l) => T(l).footer.contactTitle },
      { key: 'footer.email_label', label: 'Nhãn email', kind: 'text', loc: true, builtin: () => 'Email' },
      { key: 'footer.hotline_label', label: 'Nhãn hotline', kind: 'text', loc: true, builtin: () => 'Hotline' },
      { key: 'footer.address_label', label: 'Nhãn địa chỉ', kind: 'text', loc: true, builtin: (l) => (l === 'vi' ? 'Địa chỉ' : 'Address') },
      { key: 'footer.portal_label', label: 'Nút truy cập cổng', kind: 'text', loc: true, builtin: (l) => T(l).footer.accessPortal },
      { key: 'footer.portal_url', label: 'Đường dẫn nút truy cập cổng', kind: 'url' },
      { key: 'footer.copyright', label: 'Bản quyền', kind: 'text', loc: true, builtin: (l) => T(l).footer.copyright },
      { key: 'footer.legal', label: 'Dòng pháp lý', kind: 'text', loc: true, builtin: (l) => T(l).footer.legalBadge },
    ],
  },
  {
    id: 'legal',
    tab: 'contact',
    title: 'Điều khoản & chính sách dữ liệu',
    desc: 'Hiện trong cửa sổ xác nhận trước khi khách gửi thông tin liên hệ. Dòng bắt đầu bằng "## " là tiêu đề mục; để một dòng trống giữa các đoạn.',
    fields: [{ key: 'legal.terms', label: 'Nội dung điều khoản', kind: 'long', loc: true, builtin: (l) => DEFAULT_TERMS[l], hint: 'Nội dung mẫu đã được lưu sẵn, hãy nhờ bộ phận pháp lý rà soát trước khi công bố.' }],
  },
];

const TABS: { value: Tab; label: string }[] = [
  { value: 'general', label: 'Thông tin chung' },
  { value: 'contact', label: 'Liên hệ & chân trang' },
  { value: 'team', label: 'Đội ngũ' },
  { value: 'posts', label: 'Bài viết' },
];

const keysOf = (tab: Tab) => SECTIONS.filter((s) => s.tab === tab).flatMap((s) => s.fields.flatMap((f) => (f.loc ? [`${f.key}.vi`, `${f.key}.en`] : [f.key])));

interface Link {
  label_vi: string;
  label_en: string;
  url: string;
}

function parseLinks(raw: string): Link[] {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v.map((r) => ({ label_vi: String(r?.label_vi ?? ''), label_en: String(r?.label_en ?? ''), url: String(r?.url ?? '') })) : [];
  } catch {
    return [];
  }
}

function LinksField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const links = parseLinks(value);
  const commit = (next: Link[]) => onChange(JSON.stringify(next));
  const set = (i: number, patch: Partial<Link>) => commit(links.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...links];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    commit(next);
  };

  return (
    <div className="flex flex-col gap-2">
      {links.map((l, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_1.2fr_auto] items-center gap-2 max-md:grid-cols-1 max-md:rounded-lg max-md:border max-md:border-border max-md:p-2">
          <FxInput value={l.label_vi} onChange={(e) => set(i, { label_vi: e.target.value })} placeholder="Nhãn (Tiếng Việt)" maxLength={80} />
          <FxInput value={l.label_en} onChange={(e) => set(i, { label_en: e.target.value })} placeholder="Label (English)" maxLength={80} />
          <FxInput value={l.url} onChange={(e) => set(i, { url: e.target.value })} placeholder="/news hoặc https://…" mono maxLength={500} />
          <div className="flex items-center">
            <IconButton icon={ArrowUp} label="Lên" disabled={i === 0} onClick={() => move(i, -1)} />
            <IconButton icon={ArrowDown} label="Xuống" disabled={i === links.length - 1} onClick={() => move(i, 1)} />
            <IconButton icon={Trash2} label="Xoá" danger onClick={() => commit(links.filter((_, j) => j !== i))} />
          </div>
        </div>
      ))}
      {links.length < 12 && (
        <FxButton size="sm" icon={Plus} className="w-fit" onClick={() => commit([...links, { label_vi: '', label_en: '', url: '' }])}>
          Thêm liên kết
        </FxButton>
      )}
    </div>
  );
}

interface Props {
  user: any;
  teams: TeamItem[];
  tab: Tab;
  values: Record<string, string>;
  defaults: Record<string, string>;
  members?: MemberRow[];
  posts?: PostRow[];
  postsMeta?: PostsMeta;
}

/** Settings of one tab; only that tab's keys are sent on save. Empty text = the built-in wording stays. */
function SettingsTab({ tab, stored, defaults }: { tab: 'general' | 'contact'; stored: Record<string, string>; defaults: Record<string, string> }) {
  const keys = useMemo(() => keysOf(tab), [tab]);
  const initial = useMemo(() => {
    const all: Record<string, string> = { ...stored, 'legal.terms.vi': stored['legal.terms.vi'] || DEFAULT_TERMS.vi, 'legal.terms.en': stored['legal.terms.en'] || DEFAULT_TERMS.en };
    return Object.fromEntries(keys.map((k) => [k, all[k] ?? '']));
  }, [stored, keys]);
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [lang, setLang] = useState<'vi' | 'en'>('vi');
  const [saving, setSaving] = useState(false);
  const dirty = useMemo(() => JSON.stringify(values) !== JSON.stringify(initial), [values, initial]);
  useUnsavedGuard(dirty, saving);

  const set = (key: string, v: string) => setValues((s) => ({ ...s, [key]: v }));
  const val = (key: string) => values[key] ?? '';

  const save = () => {
    setSaving(true);
    // the server drops values equal to the default / empty ones (= back to built-in text)
    router.post('/admin/site', { values }, { preserveScroll: true, onFinish: () => setSaving(false) });
  };

  const renderField = (f: FieldDef) => {
    const key = f.loc ? `${f.key}.${lang}` : f.key;
    const placeholder = f.builtin?.(lang) ?? defaults[key] ?? '';
    const label = f.loc ? `${f.label} (${lang === 'vi' ? 'Tiếng Việt' : 'English'})` : f.label;

    if (f.kind === 'bool') {
      return (
        <div key={key} className="flex items-center justify-between gap-3 rounded-[10px] bg-surface p-3">
          <span className="text-[13px] font-medium">{f.label}</span>
          <Switch checked={val(key) !== '0'} onChange={(on) => set(key, on ? '1' : '0')} label={f.label} />
        </div>
      );
    }
    return (
      <Field key={key} label={label} hint={f.hint}>
        {f.kind === 'image' ? (
          <ImageUploadField value={val(key)} onChange={(v) => set(key, v)} fallback={defaults[key] ?? ''} />
        ) : f.kind === 'links' ? (
          <LinksField value={val(key) || defaults[key] || '[]'} onChange={(v) => set(key, v)} />
        ) : f.kind === 'long' ? (
          <FxTextarea value={val(key)} onChange={(e) => set(key, e.target.value)} placeholder={placeholder} rows={16} maxLength={20000} className="font-mono text-[12.5px]" />
        ) : f.kind === 'area' ? (
          <FxTextarea value={val(key)} onChange={(e) => set(key, e.target.value)} placeholder={placeholder} maxLength={1000} />
        ) : (
          <FxInput value={val(key)} onChange={(e) => set(key, e.target.value)} placeholder={placeholder} maxLength={f.kind === 'url' ? 500 : 255} />
        )}
      </Field>
    );
  };

  return (
    <>
      <div className="flex items-center gap-3">
        <span className="text-[13px] text-muted-foreground">Ngôn ngữ đang chỉnh:</span>
        <Segmented
          value={lang}
          onChange={setLang}
          options={[
            { value: 'vi', label: 'Tiếng Việt' },
            { value: 'en', label: 'English' },
          ]}
        />
      </div>

      <div className="grid items-start gap-4 pb-16 xl:grid-cols-2">
        {SECTIONS.filter((s) => s.tab === tab).map((s) => (
          <Panel key={s.id} className="flex flex-col gap-3.5">
            <PanelTitle title={s.title} desc={s.desc} />
            {s.fields.map(renderField)}
          </Panel>
        ))}
      </div>
      <SaveBar visible={dirty} processing={saving} onSave={save} onCancel={discardChanges} />
    </>
  );
}

/** White-label editor of the public website: settings, team (About page) and posts (/news). */
export default function SiteEdit({ user, teams, tab, values, defaults, members, posts, postsMeta }: Props) {
  return (
    <AdminLayout user={user} teams={teams} currentTab="site" title="Nội dung website" breadcrumbs={[{ label: 'Nền tảng' }, { label: 'Nội dung website' }]}>
      <div className="flex flex-col gap-5">
        <PageHeader
          title="Nội dung website"
          desc="Tuỳ chỉnh thương hiệu, văn bản, hình ảnh, đội ngũ và bài viết của trang công khai. Ô để trống sẽ dùng nội dung mặc định."
          actions={
            <a href={tab === 'posts' ? '/news' : tab === 'team' ? '/about' : '/'} target="_blank" rel="noreferrer">
              <FxButton icon={ExternalLink}>Xem website</FxButton>
            </a>
          }
        />

        <Segmented value={tab} onChange={(v) => router.get('/admin/site', v === 'general' ? {} : { tab: v })} options={TABS} />

        {(tab === 'general' || tab === 'contact') && <SettingsTab key={tab} tab={tab} stored={values} defaults={defaults} />}
        {tab === 'team' && <TeamTab members={members ?? []} />}
        {tab === 'posts' && postsMeta && <PostsTab rows={posts ?? []} meta={postsMeta} />}
      </div>
    </AdminLayout>
  );
}
