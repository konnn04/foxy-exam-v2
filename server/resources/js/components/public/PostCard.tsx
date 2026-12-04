import React from 'react';
import { Link } from '@inertiajs/react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ArrowRight, Megaphone, Newspaper, Pin, Rocket } from 'lucide-react';
import { formatDate } from '@/lib/datetime';

type Loc = { vi: string; en: string };
export type PostType = 'news' | 'release' | 'announcement';
export interface PublicPost {
  id: number;
  slug: string;
  type: PostType;
  version: string | null;
  cover_image: string | null;
  pinned: boolean;
  published_at: string | null;
  title: Loc;
  excerpt: Loc;
  body?: Loc;
}

export const POST_TYPE_LABEL: Record<PostType, Loc> = {
  news: { vi: 'Tin tức', en: 'News' },
  release: { vi: 'Bản phát hành', en: 'Release notes' },
  announcement: { vi: 'Thông báo', en: 'Announcement' },
};

const TYPE_STYLE: Record<PostType, { icon: React.ComponentType<{ className?: string }>; chip: string; cover: string }> = {
  news: { icon: Newspaper, chip: 'bg-blue-50 text-blue-700 border-blue-100', cover: 'from-blue-600 to-indigo-800' },
  release: { icon: Rocket, chip: 'bg-violet-50 text-violet-700 border-violet-100', cover: 'from-violet-600 to-indigo-900' },
  announcement: { icon: Megaphone, chip: 'bg-amber-50 text-amber-700 border-amber-100', cover: 'from-amber-500 to-orange-700' },
};

export function TypeChip({ post, lang }: { post: Pick<PublicPost, 'type' | 'version'>; lang: 'vi' | 'en' }) {
  const s = TYPE_STYLE[post.type] ?? TYPE_STYLE.news;
  const Icon = s.icon;
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${s.chip}`}>
      <Icon className="size-3" />
      {POST_TYPE_LABEL[post.type]?.[lang] ?? post.type}
      {post.version ? ` ${post.version}` : ''}
    </span>
  );
}

/** Cover image, or a gradient with the type icon when the post has none. */
export function PostCover({ post, className = '' }: { post: PublicPost; className?: string }) {
  const s = TYPE_STYLE[post.type] ?? TYPE_STYLE.news;
  const Icon = s.icon;
  if (post.cover_image) return <img src={post.cover_image} alt="" loading="lazy" className={`aspect-[16/9] w-full object-cover ${className}`} />;
  return (
    <div className={`flex aspect-[16/9] w-full items-center justify-center bg-gradient-to-br ${s.cover} ${className}`}>
      <Icon className="size-10 text-white/70" />
    </div>
  );
}

export default function PostCard({ post, lang }: { post: PublicPost; lang: 'vi' | 'en' }) {
  return (
    <Link href={`/news/${post.slug}`} className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs transition-all hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md">
      <PostCover post={post} />
      <div className="flex flex-1 flex-col gap-2.5 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <TypeChip post={post} lang={lang} />
          {post.pinned && <Pin className="size-3.5 text-amber-500" />}
          <span className="ml-auto font-mono text-[11.5px] text-slate-400">{formatDate(post.published_at)}</span>
        </div>
        <h3 className="text-[17px] font-bold leading-snug text-slate-900 group-hover:text-blue-700">{post.title[lang]}</h3>
        {post.excerpt[lang] && <p className="line-clamp-3 text-[13.5px] leading-relaxed text-slate-600">{post.excerpt[lang]}</p>}
        <span className="mt-auto inline-flex items-center gap-1.5 pt-1 text-[13px] font-semibold text-blue-700">
          {lang === 'vi' ? 'Đọc tiếp' : 'Read more'}
          <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>
    </Link>
  );
}

/** Article body on the public site: GitHub markdown, links allowed (react-markdown drops unsafe urls), no raw HTML. */
export function ArticleMarkdown({ source }: { source: string }) {
  return (
    <div className="text-[15.5px] leading-[1.8] text-slate-700">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h2 className="mb-3 mt-8 text-2xl font-extrabold text-slate-900">{children}</h2>,
          h2: ({ children }) => <h2 className="mb-3 mt-8 text-xl font-bold text-slate-900">{children}</h2>,
          h3: ({ children }) => <h3 className="mb-2 mt-6 text-lg font-bold text-slate-900">{children}</h3>,
          p: ({ children }) => <p className="my-4">{children}</p>,
          a: ({ href, children }) => (
            <a href={href} className="font-semibold text-blue-700 underline underline-offset-2 hover:text-blue-800" {...(href?.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})}>
              {children}
            </a>
          ),
          ul: ({ children }) => <ul className="my-4 list-disc space-y-1.5 pl-6">{children}</ul>,
          ol: ({ children }) => <ol className="my-4 list-decimal space-y-1.5 pl-6">{children}</ol>,
          blockquote: ({ children }) => <blockquote className="my-5 border-l-4 border-blue-200 bg-blue-50/50 py-1 pl-4 text-slate-600">{children}</blockquote>,
          code: ({ children }) => <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.88em] text-slate-800">{children}</code>,
          pre: ({ children }) => <pre className="my-5 overflow-auto rounded-xl bg-slate-950 p-4 text-[13px] text-slate-100 [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-slate-100">{children}</pre>,
          img: ({ src, alt }) => <img src={typeof src === 'string' ? src : undefined} alt={alt ?? ''} loading="lazy" className="my-6 w-full rounded-xl border border-slate-200" />,
          table: ({ children }) => <div className="my-5 overflow-x-auto"><table className="w-full border-collapse text-sm">{children}</table></div>,
          th: ({ children }) => <th className="border border-slate-200 bg-slate-50 px-3 py-2 text-left font-semibold">{children}</th>,
          td: ({ children }) => <td className="border border-slate-200 px-3 py-2">{children}</td>,
          hr: () => <hr className="my-8 border-slate-200" />,
        }}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
}
