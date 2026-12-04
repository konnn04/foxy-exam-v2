<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Admin\Concerns\PlatformOnly;
use App\Http\Controllers\Controller;
use App\Models\Post;
use App\Support\Audit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Inertia\Inertia;

/** News, release notes and announcements of the public website (list lives in /admin/site?tab=posts). */
class SitePostController extends Controller
{
    use PlatformOnly;

    public const SLUG_RULE = 'regex:/^[a-z0-9]+(?:-[a-z0-9]+)*$/';

    private function page(?Post $post)
    {
        $user = Auth::user();

        return Inertia::render('Admin/Site/PostEdit', [
            'user' => ['id' => $user->id, 'name' => $user->name, 'username' => $user->username, 'email' => $user->email, 'role' => $user->role],
            'teams' => [],
            'post' => $post ? $post->only(['id', 'type', 'title_vi', 'title_en', 'slug', 'excerpt_vi', 'excerpt_en', 'body_vi', 'body_en', 'cover_image', 'version', 'pinned'])
                + ['published_at' => $post->published_at?->toIso8601String(), 'url' => $post->url()] : null,
        ]);
    }

    public function create()
    {
        $this->authorizePlatform();

        return $this->page(null);
    }

    public function edit(int $id)
    {
        $this->authorizePlatform();

        return $this->page(Post::findOrFail($id));
    }

    private function validated(Request $request, ?Post $post): array
    {
        $v = $request->validate([
            'type' => ['required', Rule::in(Post::TYPES)],
            'title_vi' => ['required', 'string', 'max:200'],
            'title_en' => ['nullable', 'string', 'max:200'],
            'slug' => ['nullable', 'string', 'max:160', self::SLUG_RULE, Rule::unique('posts', 'slug')->ignore($post?->id)],
            'excerpt_vi' => ['nullable', 'string', 'max:500'],
            'excerpt_en' => ['nullable', 'string', 'max:500'],
            'body_vi' => ['nullable', 'string', 'max:100000'],
            'body_en' => ['nullable', 'string', 'max:100000'],
            'cover_image' => ['nullable', 'string', 'max:500', 'regex:#^(https?://|/(?!/))#i'],
            'version' => ['nullable', 'required_if:type,release', 'string', 'max:40', 'regex:/^v?\d+(\.\d+){0,3}([-+][0-9A-Za-z.-]+)?$/'],
            'published_at' => ['nullable', 'date'],
            'pinned' => ['boolean'],
        ], [
            'slug.unique' => 'Đường dẫn này đã được bài khác dùng.',
            'slug.regex' => 'Đường dẫn chỉ gồm chữ thường không dấu, số và dấu gạch ngang.',
            'version.required_if' => 'Bản phát hành cần số phiên bản, ví dụ 0.1.2.',
        ]);
        foreach (['title_vi', 'title_en', 'excerpt_vi', 'excerpt_en'] as $k) {
            if (isset($v[$k])) {
                $v[$k] = trim(strip_tags($v[$k]));
            }
        }
        $v['version'] = isset($v['version']) && $v['type'] === 'release' ? ltrim($v['version'], 'vV') : null;
        $v['slug'] = ($v['slug'] ?? '') !== '' ? $v['slug'] : self::uniqueSlug($v['title_vi'], $post?->id);
        $v['pinned'] = (bool) ($v['pinned'] ?? false);

        return $v;
    }

    public static function uniqueSlug(string $title, ?int $ignore = null): string
    {
        $base = Str::limit(Str::slug($title), 120, '') ?: 'bai-viet';
        $slug = $base;
        for ($i = 2; Post::where('slug', $slug)->when($ignore, fn ($q) => $q->whereKeyNot($ignore))->exists(); $i++) {
            $slug = "{$base}-{$i}";
        }

        return $slug;
    }

    public function store(Request $request)
    {
        $this->authorizePlatform();
        $post = Post::create($this->validated($request, null) + ['author_id' => Auth::id()]);
        Audit::record('site.post.create', "Tạo bài viết {$post->title_vi}", 'post', $post->id, ['type' => $post->type, 'published' => $post->published_at !== null]);

        return redirect("/admin/site/posts/{$post->id}/edit")->with('success', $post->published_at ? 'Đã đăng bài viết.' : 'Đã lưu nháp.');
    }

    public function update(Request $request, int $id)
    {
        $this->authorizePlatform();
        $post = Post::findOrFail($id);
        $post->update($this->validated($request, $post));
        Audit::record('site.post.update', "Sửa bài viết {$post->title_vi}", 'post', $post->id, ['published' => $post->published_at !== null]);

        return back()->with('success', 'Đã lưu bài viết.');
    }

    public function publish(int $id)
    {
        $this->authorizePlatform();
        $post = Post::findOrFail($id);
        if (!$post->isPublished()) {
            $post->update(['published_at' => now()]);
        }
        Audit::record('site.post.publish', "Đăng bài viết {$post->title_vi}", 'post', $post->id);

        return back()->with('success', 'Đã đăng bài viết.');
    }

    public function unpublish(int $id)
    {
        $this->authorizePlatform();
        $post = Post::findOrFail($id);
        $post->update(['published_at' => null]);
        Audit::record('site.post.unpublish', "Gỡ bài viết {$post->title_vi}", 'post', $post->id);

        return back()->with('success', 'Đã chuyển bài viết về nháp.');
    }

    public function destroy(int $id)
    {
        $this->authorizePlatform();
        $post = Post::findOrFail($id);
        $post->delete();
        Audit::record('site.post.delete', "Xoá bài viết {$post->title_vi}", 'post', $id, ['slug' => $post->slug]);

        return redirect('/admin/site?tab=posts')->with('success', 'Đã xoá bài viết.');
    }
}
