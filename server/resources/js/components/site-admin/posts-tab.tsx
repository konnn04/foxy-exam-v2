import React from 'react';
import { Link, router } from '@inertiajs/react';
import { Eye, EyeOff, ExternalLink, Newspaper, Pencil, Pin, Plus, Send, Trash2 } from 'lucide-react';
import { FxList, useServerQuery } from '@/components/foxy/fx-list';
import { FxButton, IconButton, Pill, type Tone } from '@/components/foxy/ui';
import { useDialog } from '@/components/foxy/dialogs';
import { formatDateTime } from '@/lib/datetime';

export interface PostRow {
  id: number;
  type: 'news' | 'release' | 'announcement';
  title: string;
  title_en: string | null;
  slug: string;
  version: string | null;
  pinned: boolean;
  published_at: string | null;
  updated_at: string | null;
  author: string | null;
}

export interface PostsMeta {
  total: number;
  page: number;
  last_page: number;
  per_page: number;
  filters: Record<string, string>;
}

export const POST_TYPES: { value: PostRow['type']; label: string; tone: Tone }[] = [
  { value: 'news', label: 'Tin tức', tone: 'info' },
  { value: 'release', label: 'Phát hành', tone: 'violet' },
  { value: 'announcement', label: 'Thông báo', tone: 'warning' },
];

export function postStatus(publishedAt: string | null): { label: string; tone: Tone } {
  if (!publishedAt) return { label: 'Nháp', tone: 'neutral' };
  if (new Date(publishedAt).getTime() > Date.now()) return { label: 'Hẹn giờ', tone: 'info' };
  return { label: 'Đã đăng', tone: 'success' };
}

/** Posts list: server-side search, type and status filters. */
export default function PostsTab({ rows, meta }: { rows: PostRow[]; meta: PostsMeta }) {
  const dialog = useDialog();
  const onQuery = useServerQuery(['posts', 'postsMeta']);

  const toggle = (p: PostRow) => router.post(`/admin/site/posts/${p.id}/${p.published_at ? 'unpublish' : 'publish'}`, {}, { preserveScroll: true });
  const remove = async (p: PostRow) => {
    if (await dialog.confirm({ title: `Xoá bài "${p.title}"?`, text: 'Bài viết và đường dẫn của nó sẽ mất hẳn.', confirmLabel: 'Xoá', tone: 'danger' })) {
      router.delete(`/admin/site/posts/${p.id}`, { preserveScroll: true });
    }
  };

  return (
    <FxList<PostRow>
      rows={rows}
      server={{ total: meta.total, page: meta.page, lastPage: meta.last_page, perPage: meta.per_page, values: meta.filters, onQuery }}
      searchText={(r) => `${r.title} ${r.slug}`}
      searchPlaceholder="Tìm theo tiêu đề, đường dẫn, phiên bản…"
      filters={[
        { key: 'type', label: 'Loại', options: POST_TYPES.map((t) => ({ value: t.value, label: t.label })) },
        {
          key: 'status',
          label: 'Trạng thái',
          options: [
            { value: 'published', label: 'Đã đăng' },
            { value: 'draft', label: 'Nháp' },
            { value: 'scheduled', label: 'Hẹn giờ' },
          ],
        },
      ]}
      toolbarExtra={
        <Link href="/admin/site/posts/create">
          <FxButton variant="primary" icon={Plus}>
            Viết bài
          </FxButton>
        </Link>
      }
      onRowClick={(r) => router.visit(`/admin/site/posts/${r.id}/edit`)}
      columns={[
        {
          key: 'title',
          label: 'Tiêu đề',
          width: 'minmax(260px,3fr)',
          render: (r) => (
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-medium">
                {r.pinned && <Pin className="size-3.5 shrink-0 text-amber-500" />}
                <span className="truncate">{r.title}</span>
              </div>
              <div className="truncate font-mono text-[11.5px] text-muted-foreground">/news/{r.slug}</div>
            </div>
          ),
        },
        {
          key: 'type',
          label: 'Loại',
          width: '130px',
          render: (r) => {
            const t = POST_TYPES.find((x) => x.value === r.type);
            return (
              <Pill tone={t?.tone ?? 'neutral'} size="sm">
                {t?.label ?? r.type}
                {r.version ? ` ${r.version}` : ''}
              </Pill>
            );
          },
        },
        {
          key: 'status',
          label: 'Trạng thái',
          width: '110px',
          render: (r) => {
            const s = postStatus(r.published_at);
            return (
              <Pill tone={s.tone} size="sm">
                {s.label}
              </Pill>
            );
          },
        },
        { key: 'published_at', label: 'Ngày đăng', width: '140px', hideOnMobile: true, render: (r) => <span className="tabular-nums text-muted-foreground">{r.published_at ? formatDateTime(r.published_at) : '—'}</span> },
        { key: 'author', label: 'Người viết', width: 'minmax(120px,1fr)', hideOnMobile: true, render: (r) => <span className="truncate text-muted-foreground">{r.author ?? '—'}</span> },
      ]}
      actionsWidth="136px"
      actions={(r) => (
        <div className="flex items-center" onClick={(e) => e.stopPropagation()}>
          <IconButton icon={Pencil} label="Sửa" onClick={() => router.visit(`/admin/site/posts/${r.id}/edit`)} />
          <IconButton icon={r.published_at ? EyeOff : Send} label={r.published_at ? 'Gỡ về nháp' : 'Đăng ngay'} onClick={() => toggle(r)} />
          {postStatus(r.published_at).label === 'Đã đăng' ? (
            <a href={`/news/${r.slug}`} target="_blank" rel="noreferrer" title="Xem trên website" className="flex size-[30px] items-center justify-center rounded-md text-foreground/80 hover:bg-muted">
              <ExternalLink className="size-[15px]" />
            </a>
          ) : (
            <IconButton icon={Eye} label="Chưa đăng nên chưa xem được" disabled className="opacity-40" />
          )}
          <IconButton icon={Trash2} label="Xoá" danger onClick={() => remove(r)} />
        </div>
      )}
      empty={{ icon: Newspaper, title: 'Chưa có bài viết', desc: 'Tin tức, ghi chú phát hành và thông báo hiện ở trang /news và trong ứng dụng FoxyClient.' }}
    />
  );
}
