<?php

namespace App\Http\Controllers\Api\V1\Public;

use App\Http\Controllers\Controller;
use App\Models\Post;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** Published posts for FoxyClient's "What's new" and any reader. Drafts and scheduled posts never appear. */
class PostController extends Controller
{
    private function locale(Request $request): string
    {
        return $request->query('locale') === 'en' ? 'en' : 'vi';
    }

    public function index(Request $request): JsonResponse
    {
        $locale = $this->locale($request);
        $type = in_array($request->query('type'), Post::TYPES, true) ? (string) $request->query('type') : null;
        $limit = max(1, min(50, (int) $request->query('limit', 10)));
        $posts = Post::published()->when($type, fn ($q, $t) => $q->where('type', $t))
            ->orderByDesc('published_at')->orderByDesc('id')->limit($limit)->get();

        return response()->json(['data' => $posts->map(fn (Post $p) => $p->toSummary($locale))->values()])
            ->header('Cache-Control', 'public, max-age=60');
    }

    public function show(Request $request, string $slug): JsonResponse
    {
        $post = Post::published()->where('slug', $slug)->firstOrFail();

        return response()->json(['data' => $post->toDetail($this->locale($request))])->header('Cache-Control', 'public, max-age=60');
    }

    /** The release post of the given app version, else the latest release; `matched` says which. */
    public function whatsNew(Request $request): JsonResponse
    {
        $version = ltrim(mb_substr(trim((string) $request->query('version', '')), 0, 40), 'vV');
        $releases = Post::published()->where('type', 'release')->orderByDesc('published_at')->orderByDesc('id');

        $post = $version !== '' ? (clone $releases)->where('version', $version)->first() : null;
        $matched = $post !== null;
        $post ??= $releases->first();

        return response()->json([
            'data' => $post?->toDetail($this->locale($request)),
            'matched' => $matched,
        ])->header('Cache-Control', 'public, max-age=60');
    }
}
