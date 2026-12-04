import React, { useMemo, useState } from 'react';
import { router } from '@inertiajs/react';
import { ExternalLink, EyeOff, Send, Trash2 } from 'lucide-react';
import AdminLayout from '@/layouts/AdminLayout';
import { type TeamItem } from '@/components/team-switcher';
import { Field, FormSection, FxButton, FxInput, FxTextarea, PageHeader, Panel, Pill, RadioCards, Segmented, Switch } from '@/components/foxy/ui';
import { SaveBar, discardChanges, useUnsavedGuard } from '@/components/foxy/save-bar';
import { ImageUploadField } from '@/components/foxy/image-upload-field';
import { DateTimeInput } from '@/components/foxy/datetime-input';
import { MarkdownPreview } from '@/components/foxy/markdown';
import { useDialog } from '@/components/foxy/dialogs';
import { POST_TYPES, postStatus } from '@/components/site-admin/posts-tab';

type PostType = 'news' | 'release' | 'announcement';
interface PostData {
  id?: number;
  type: PostType;
  title_vi: string;
  title_en: string;
  slug: string;
  excerpt_vi: string;
  excerpt_en: string;
  body_vi: string;
  body_en: string;
  cover_image: string;
  version: string;
  pinned: boolean;
  published_at: string | null;
  url?: string;
}

interface Props {
  user: any;
  teams: TeamItem[];
  post: (Partial<Record<keyof PostData, unknown>> & { id: number; url: string }) | null;
}

const TYPE_DESC: Record<PostType, string> = {
  news: 'Tin về sản phẩm, sự kiện, khách hàng.',
  release: 'Ghi chú phát hành FoxyClient, hiện trong mục "Có gì mới" của ứng dụng.',
  announcement: 'Thông báo bảo trì, thay đổi chính sách.',
};

/** Vietnamese title -> url slug (the server does the same when the field is left empty). */
const slugify = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);

function fromProps(post: Props['post']): PostData {
  const s = (k: keyof PostData) => (post?.[k] == null ? '' : String(post[k]));
  return {
    type: ((post?.type as PostType) ?? 'news') as PostType,
    title_vi: s('title_vi'),
    title_en: s('title_en'),
    slug: s('slug'),
    excerpt_vi: s('excerpt_vi'),
    excerpt_en: s('excerpt_en'),
    body_vi: s('body_vi'),
    body_en: s('body_en'),
    cover_image: s('cover_image'),
    version: s('version'),
    pinned: Boolean(post?.pinned),
    published_at: (post?.published_at as string | null) ?? null,
  };
}

/** Editor of one post: bilingual markdown with live preview, draft / publish / schedule. */
export default function PostEdit({ user, teams, post }: Props) {
  const dialog = useDialog();
  const initial = useMemo(() => fromProps(post), [post]);
  const [form, setForm] = useState<PostData>(initial);
  const [lang, setLang] = useState<'vi' | 'en'>('vi');
  const [view, setView] = useState<'write' | 'preview' | 'split'>('split');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const dirty = !post || JSON.stringify(form) !== JSON.stringify(initial);
  useUnsavedGuard(!!post && dirty, saving);

  const set = <K extends keyof PostData>(k: K, v: PostData[K]) => setForm((f) => ({ ...f, [k]: v }));
  const status = postStatus(post ? initial.published_at : null);

  const submit = (data: PostData) => {
    setSaving(true);
    const opts = { preserveScroll: true, onError: (e: Record<string, string>) => setErrors(e), onSuccess: () => setErrors({}), onFinish: () => setSaving(false) };
    if (post) router.put(`/admin/site/posts/${post.id}`, { ...data }, opts);
    else router.post('/admin/site/posts', { ...data }, opts);
  };

  const remove = async () => {
    if (post && (await dialog.confirm({ title: 'Xoá bài viết?', text: 'Bài viết và đường dẫn của nó sẽ mất hẳn.', confirmLabel: 'Xoá', tone: 'danger' }))) {
      router.delete(`/admin/site/posts/${post.id}`);
    }
  };

  const bodyKey = lang === 'vi' ? 'body_vi' : 'body_en';
  const isPublished = status.label === 'Đã đăng';

  return (
    <AdminLayout
      user={user}
      teams={teams}
      currentTab="site"
      title={post ? 'Sửa bài viết' : 'Viết bài'}
      breadcrumbs={[{ label: 'Nền tảng' }, { label: 'Nội dung website', href: '/admin/site?tab=posts' }, { label: post ? initial.title_vi || 'Bài viết' : 'Viết bài' }]}
    >
      <div className="flex flex-col gap-5 pb-20">
        <PageHeader
          title={post ? initial.title_vi || 'Bài viết' : 'Viết bài mới'}
          onBack={() => router.visit('/admin/site?tab=posts')}
          badges={post ? <Pill tone={status.tone}>{status.label}</Pill> : undefined}
          actions={
            <>
              {post && isPublished && (
                <a href={`/news/${initial.slug}`} target="_blank" rel="noreferrer">
                  <FxButton icon={ExternalLink}>Xem</FxButton>
                </a>
              )}
              {post && <FxButton icon={Trash2} onClick={remove}>Xoá</FxButton>}
              {initial.published_at ? (
                <FxButton icon={EyeOff} disabled={saving} onClick={() => submit({ ...form, published_at: null })}>
                  Gỡ về nháp
                </FxButton>
              ) : (
                <FxButton variant="primary" icon={Send} disabled={saving || !form.title_vi.trim()} onClick={() => submit({ ...form, published_at: form.published_at ?? new Date().toISOString() })}>
                  {form.published_at ? 'Hẹn giờ đăng' : 'Đăng ngay'}
                </FxButton>
              )}
            </>
          }
        />

        <Panel>
          <FormSection title="Loại bài" desc="Bản phát hành cần số phiên bản để ứng dụng FoxyClient tìm đúng ghi chú.">
            <RadioCards value={form.type} onChange={(v) => set('type', v)} options={POST_TYPES.map((t) => ({ value: t.value, label: t.label, desc: TYPE_DESC[t.value] }))} minWidth={180} />
            {form.type === 'release' && (
              <Field label="Phiên bản" required hint="Ví dụ 0.1.2 (trùng số phiên bản của FoxyClient)." error={errors.version}>
                <FxInput value={form.version} onChange={(e) => set('version', e.target.value)} placeholder="0.1.2" mono maxLength={40} className="max-w-[200px]" />
              </Field>
            )}
          </FormSection>

          <FormSection title="Tiêu đề & đường dẫn" desc="Tiếng Anh để trống thì trang tiếng Anh dùng bản tiếng Việt.">
            <Field label="Tiêu đề (Tiếng Việt)" required error={errors.title_vi}>
              <FxInput value={form.title_vi} onChange={(e) => set('title_vi', e.target.value)} maxLength={200} />
            </Field>
            <Field label="Tiêu đề (English)" optional error={errors.title_en}>
              <FxInput value={form.title_en} onChange={(e) => set('title_en', e.target.value)} maxLength={200} />
            </Field>
            <Field
              label="Đường dẫn"
              hint={`/news/${form.slug || slugify(form.title_vi) || '…'}`}
              error={errors.slug}
              aside={
                <button type="button" className="cursor-pointer text-primary hover:underline" onClick={() => set('slug', slugify(form.title_vi))}>
                  Tạo từ tiêu đề
                </button>
              }
            >
              <FxInput value={form.slug} onChange={(e) => set('slug', e.target.value.toLowerCase())} placeholder={slugify(form.title_vi) || 'tu-dong-tao-tu-tieu-de'} mono maxLength={160} />
            </Field>
          </FormSection>

          <FormSection title="Tóm tắt & ảnh bìa" desc="Tóm tắt hiện trong danh sách tin, trên trang chủ và trong ứng dụng.">
            <Field label="Tóm tắt (Tiếng Việt)" error={errors.excerpt_vi}>
              <FxTextarea value={form.excerpt_vi} onChange={(e) => set('excerpt_vi', e.target.value)} maxLength={500} rows={3} />
            </Field>
            <Field label="Tóm tắt (English)" optional error={errors.excerpt_en}>
              <FxTextarea value={form.excerpt_en} onChange={(e) => set('excerpt_en', e.target.value)} maxLength={500} rows={3} />
            </Field>
            <Field label="Ảnh bìa" optional hint="Tỉ lệ 16:9, tối thiểu 1200×675." error={errors.cover_image}>
              <ImageUploadField value={form.cover_image} onChange={(v) => set('cover_image', v)} />
            </Field>
          </FormSection>

          <FormSection title="Đăng bài" desc="Để trống ngày đăng là bản nháp. Ngày trong tương lai thì bài tự hiện khi tới giờ.">
            <Field label="Ngày đăng" optional hint="dd/MM/yyyy HH:mm" error={errors.published_at}>
              <DateTimeInput value={form.published_at} onChange={(v) => set('published_at', v)} />
            </Field>
            <div className="flex items-center justify-between gap-3 rounded-[10px] bg-surface p-3">
              <span className="text-[13px] font-medium">Ghim lên đầu trang Tin tức</span>
              <Switch checked={form.pinned} onChange={(v) => set('pinned', v)} label="Ghim" />
            </div>
          </FormSection>
        </Panel>

        <Panel className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold">Nội dung (Markdown)</div>
            <div className="flex flex-wrap items-center gap-2">
              <Segmented
                size="sm"
                value={lang}
                onChange={setLang}
                options={[
                  { value: 'vi', label: 'Tiếng Việt' },
                  { value: 'en', label: 'English' },
                ]}
              />
              <Segmented
                size="sm"
                value={view}
                onChange={setView}
                options={[
                  { value: 'write', label: 'Soạn' },
                  { value: 'split', label: 'Song song' },
                  { value: 'preview', label: 'Xem trước' },
                ]}
              />
            </div>
          </div>
          {errors[bodyKey] && <div className="text-xs text-danger-fg">{errors[bodyKey]}</div>}
          <div className={`grid gap-3 ${view === 'split' ? 'lg:grid-cols-2' : ''}`}>
            {view !== 'preview' && (
              <FxTextarea
                value={form[bodyKey]}
                onChange={(e) => set(bodyKey, e.target.value)}
                rows={22}
                maxLength={100000}
                className="font-mono text-[12.5px]"
                placeholder={'## Có gì mới\n\n- Tính năng A\n- Sửa lỗi B'}
              />
            )}
            {view !== 'write' && (
              <div className="min-h-[200px] overflow-auto rounded-lg border border-border bg-surface/50 px-4 py-3">
                {form[bodyKey].trim() ? <MarkdownPreview source={form[bodyKey]} /> : <span className="text-sm text-muted-foreground">Chưa có nội dung.</span>}
              </div>
            )}
          </div>
        </Panel>
      </div>
      <SaveBar visible={dirty && !!form.title_vi.trim()} processing={saving} onSave={() => submit(form)} onCancel={post ? discardChanges : () => router.visit('/admin/site?tab=posts')} saveLabel={post ? 'Lưu thay đổi' : form.published_at ? 'Lưu' : 'Lưu nháp'} />
    </AdminLayout>
  );
}
