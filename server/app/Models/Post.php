<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** News, release notes and announcements of the public website. published_at null = draft, in the future = scheduled. */
class Post extends Model
{
    public const TYPES = ['news', 'release', 'announcement'];

    protected $fillable = ['type', 'title_vi', 'title_en', 'slug', 'excerpt_vi', 'excerpt_en', 'body_vi', 'body_en', 'cover_image', 'version', 'published_at', 'pinned', 'author_id'];

    protected $casts = ['published_at' => 'datetime', 'pinned' => 'boolean'];

    public function author(): BelongsTo
    {
        return $this->belongsTo(User::class, 'author_id');
    }

    public function scopePublished(Builder $q): Builder
    {
        return $q->whereNotNull('published_at')->where('published_at', '<=', now());
    }

    public function isPublished(): bool
    {
        return $this->published_at !== null && $this->published_at->lte(now());
    }

    /** Localized field with the Vietnamese text as fallback. */
    public function localized(string $field, string $locale): string
    {
        $en = $this->{"{$field}_en"};

        return (string) ($locale === 'en' && filled($en) ? $en : $this->{"{$field}_vi"});
    }

    public function url(): string
    {
        return url('/news/' . $this->slug);
    }

    /** Shape of the public API and the website lists (no body). */
    public function toSummary(string $locale): array
    {
        return [
            'title' => $this->localized('title', $locale),
            'slug' => $this->slug,
            'type' => $this->type,
            'excerpt' => $this->localized('excerpt', $locale),
            'version' => $this->version,
            'cover_image' => $this->cover_image,
            'pinned' => $this->pinned,
            'published_at' => $this->published_at?->toIso8601String(),
            'url' => $this->url(),
        ];
    }

    public function toDetail(string $locale): array
    {
        return $this->toSummary($locale) + ['body' => $this->localized('body', $locale)];
    }

    /** Both languages, for the website pages (the visitor switches language without a reload). */
    public function toBilingual(bool $withBody = false): array
    {
        $out = [
            'id' => $this->id,
            'slug' => $this->slug,
            'type' => $this->type,
            'version' => $this->version,
            'cover_image' => $this->cover_image,
            'pinned' => $this->pinned,
            'published_at' => $this->published_at?->toIso8601String(),
            'title' => ['vi' => $this->localized('title', 'vi'), 'en' => $this->localized('title', 'en')],
            'excerpt' => ['vi' => $this->localized('excerpt', 'vi'), 'en' => $this->localized('excerpt', 'en')],
        ];
        if ($withBody) {
            $out['body'] = ['vi' => $this->localized('body', 'vi'), 'en' => $this->localized('body', 'en')];
        }

        return $out;
    }
}
