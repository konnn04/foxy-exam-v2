<?php

namespace App\Http\Controllers;

use App\Models\Post;
use Illuminate\Http\Request;
use Inertia\Inertia;

/** Public /news pages. Only published posts; pinned posts lead the list. */
class NewsController extends Controller
{
    private const PER_PAGE = 9;

    public function index(Request $request)
    {
        $type = in_array($request->query('type'), Post::TYPES, true) ? (string) $request->query('type') : '';
        $page = Post::published()->when($type !== '', fn ($q) => $q->where('type', $type))
            ->orderByDesc('pinned')->orderByDesc('published_at')->orderByDesc('id')
            ->paginate(self::PER_PAGE)->withQueryString();

        return Inertia::render('Public/News', [
            'type' => $type,
            'posts' => [
                'data' => $page->getCollection()->map(fn (Post $p) => $p->toBilingual())->values(),
                'current_page' => $page->currentPage(), 'last_page' => $page->lastPage(), 'total' => $page->total(),
                'from' => $page->firstItem(), 'to' => $page->lastItem(),
                'prev_page_url' => $page->previousPageUrl(), 'next_page_url' => $page->nextPageUrl(),
            ],
        ]);
    }

    public function show(string $slug)
    {
        $post = Post::published()->where('slug', $slug)->firstOrFail();
        $related = Post::published()->where('type', $post->type)->whereKeyNot($post->id)
            ->orderByDesc('published_at')->limit(3)->get()->map(fn (Post $p) => $p->toBilingual())->values();

        return Inertia::render('Public/NewsShow', [
            'post' => $post->toBilingual(true),
            'related' => $related,
            'canonical' => $post->url(),
        ]);
    }

    /** Newest published posts for the landing block, the facts API and the assistant. */
    public static function latest(int $n = 3): array
    {
        return Post::published()->orderByDesc('published_at')->orderByDesc('id')->limit($n)->get()
            ->map(fn (Post $p) => $p->toBilingual())->values()->all();
    }
}
