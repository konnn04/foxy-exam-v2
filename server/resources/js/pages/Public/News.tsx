import React from 'react';
import { Head, Link, router } from '@inertiajs/react';
import { ChevronLeft, ChevronRight, Newspaper } from 'lucide-react';
import PublicLayout from '@/layouts/PublicLayout';
import PageHero from '@/components/public/PageHero';
import PostCard, { POST_TYPE_LABEL, type PostType, type PublicPost } from '@/components/public/PostCard';
import { useLanguage } from '@/contexts/LanguageContext';
import { useSite } from '@/hooks/use-site';

interface Props {
  type: '' | PostType;
  posts: {
    data: PublicPost[];
    current_page: number;
    last_page: number;
    total: number;
    prev_page_url: string | null;
    next_page_url: string | null;
  };
}

const FILTERS: ('' | PostType)[] = ['', 'news', 'release', 'announcement'];

export default function News({ type, posts }: Props) {
  const { lang } = useLanguage();
  const site = useSite();
  const brand = site.get('brand.name', 'EXAM GUARD');
  const title = lang === 'vi' ? 'Tin tức & cập nhật' : 'News & updates';
  const desc = lang === 'vi' ? 'Tin mới, ghi chú phát hành ứng dụng và thông báo từ đội ngũ.' : 'News, app release notes and announcements from the team.';

  return (
    <PublicLayout>
      <Head title={`${title} · ${brand}`}>
        <meta head-key="description" name="description" content={desc} />
      </Head>

      <PageHero icon={Newspaper} eyebrow={lang === 'vi' ? 'Tin tức' : 'News'} title={title} desc={desc} />

      <section className="bg-slate-50 py-12 sm:py-16">
        <div className="mx-auto max-w-[1240px] px-4 sm:px-6 lg:px-8">
          <div className="mb-8 flex flex-wrap items-center gap-2">
            {FILTERS.map((f) => {
              const on = f === type;
              return (
                <Link
                  key={f || 'all'}
                  href={f ? `/news?type=${f}` : '/news'}
                  preserveScroll
                  className={`rounded-full border px-4 py-1.5 text-[13px] font-semibold transition-colors ${
                    on ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                  }`}
                >
                  {f ? POST_TYPE_LABEL[f][lang] : lang === 'vi' ? 'Tất cả' : 'All'}
                </Link>
              );
            })}
          </div>

          {posts.data.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-16 text-center text-slate-500">
              {lang === 'vi' ? 'Chưa có bài viết nào.' : 'No posts yet.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {posts.data.map((p) => (
                <PostCard key={p.id} post={p} lang={lang} />
              ))}
            </div>
          )}

          {posts.last_page > 1 && (
            <div className="mt-10 flex items-center justify-center gap-3 text-sm">
              <button
                type="button"
                disabled={!posts.prev_page_url}
                onClick={() => posts.prev_page_url && router.visit(posts.prev_page_url)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="size-4" /> {lang === 'vi' ? 'Trước' : 'Previous'}
              </button>
              <span className="font-mono text-slate-500">
                {posts.current_page} / {posts.last_page}
              </span>
              <button
                type="button"
                disabled={!posts.next_page_url}
                onClick={() => posts.next_page_url && router.visit(posts.next_page_url)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {lang === 'vi' ? 'Sau' : 'Next'} <ChevronRight className="size-4" />
              </button>
            </div>
          )}
        </div>
      </section>
    </PublicLayout>
  );
}
