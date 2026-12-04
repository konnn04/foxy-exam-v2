import React from 'react';
import { Head, Link } from '@inertiajs/react';
import { ArrowLeft, CalendarDays } from 'lucide-react';
import PublicLayout from '@/layouts/PublicLayout';
import PostCard, { ArticleMarkdown, TypeChip, type PublicPost } from '@/components/public/PostCard';
import { CtaBand } from '@/components/public/blocks';
import { useLanguage } from '@/contexts/LanguageContext';
import { useSite } from '@/hooks/use-site';
import { formatDate } from '@/lib/datetime';

interface Props {
  post: PublicPost & { body: { vi: string; en: string } };
  related: PublicPost[];
  canonical: string;
}

export default function NewsShow({ post, related, canonical }: Props) {
  const { lang } = useLanguage();
  const site = useSite();
  const brand = site.get('brand.name', 'EXAM GUARD');
  const title = post.title[lang];
  const desc = post.excerpt[lang] || post.body[lang].replace(/[#*_`>[\]()-]/g, '').slice(0, 160);
  const image = post.cover_image ? new URL(post.cover_image, canonical).href : undefined;

  return (
    <PublicLayout>
      <Head title={`${title} · ${brand}`}>
        <meta head-key="description" name="description" content={desc} />
        <link head-key="canonical" rel="canonical" href={canonical} />
        <meta head-key="og:type" property="og:type" content="article" />
        <meta head-key="og:title" property="og:title" content={title} />
        <meta head-key="og:description" property="og:description" content={desc} />
        <meta head-key="og:url" property="og:url" content={canonical} />
        {image && <meta head-key="og:image" property="og:image" content={image} />}
        {post.published_at && <meta head-key="article:published_time" property="article:published_time" content={post.published_at} />}
      </Head>

      <article className="bg-white">
        <header className="relative overflow-hidden bg-slate-950 text-white">
          <div className="pointer-events-none absolute -top-32 left-1/2 h-[380px] w-[760px] -translate-x-1/2 rounded-full bg-blue-600/30 blur-[110px]" />
          <div className="relative mx-auto max-w-[820px] px-4 py-14 sm:px-6 sm:py-18 lg:px-8">
            <Link href="/news" className="mb-6 inline-flex items-center gap-1.5 text-[13px] font-semibold text-blue-300 hover:text-blue-200">
              <ArrowLeft className="size-4" /> {lang === 'vi' ? 'Tất cả tin tức' : 'All news'}
            </Link>
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <TypeChip post={post} lang={lang} />
              <span className="inline-flex items-center gap-1.5 font-mono text-[12.5px] text-slate-400">
                <CalendarDays className="size-3.5" /> {formatDate(post.published_at)}
              </span>
            </div>
            <h1 className="text-[28px] font-extrabold leading-[1.2] tracking-tight sm:text-[40px]">{title}</h1>
            {post.excerpt[lang] && <p className="mt-4 text-[16px] leading-relaxed text-slate-300 sm:text-[17px]">{post.excerpt[lang]}</p>}
          </div>
        </header>

        <div className="mx-auto max-w-[820px] px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
          {post.cover_image && <img src={post.cover_image} alt="" className="mb-8 w-full rounded-2xl border border-slate-200 shadow-sm" />}
          <ArticleMarkdown source={post.body[lang]} />
        </div>
      </article>

      {related.length > 0 && (
        <section className="border-t border-slate-200 bg-slate-50 py-12 sm:py-16">
          <div className="mx-auto max-w-[1240px] px-4 sm:px-6 lg:px-8">
            <h2 className="mb-6 text-xl font-bold text-slate-900">{lang === 'vi' ? 'Bài viết liên quan' : 'Related posts'}</h2>
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {related.map((p) => (
                <PostCard key={p.id} post={p} lang={lang} />
              ))}
            </div>
          </div>
        </section>
      )}

      <CtaBand
        title={lang === 'vi' ? 'Muốn dùng thử tại đơn vị của bạn?' : 'Want to try it at your institution?'}
        desc={lang === 'vi' ? 'Để lại thông tin, đội ngũ sẽ liên hệ trong 24 giờ làm việc.' : 'Leave your details and we will get back within one working day.'}
        primary={{ label: lang === 'vi' ? 'Đăng ký tư vấn' : 'Contact us', href: '/#tu-van' }}
        secondary={{ label: lang === 'vi' ? 'Xem tính năng' : 'See features', href: '/features' }}
      />
    </PublicLayout>
  );
}
