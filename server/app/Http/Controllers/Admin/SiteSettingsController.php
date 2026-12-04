<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Admin\Concerns\PlatformOnly;
use App\Http\Controllers\Controller;
use App\Models\Post;
use App\Models\TeamMember;
use App\Support\SiteSettings;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Storage;
use Inertia\Inertia;

/** White-label editor of the public website. Platform (ROOT) Super Admin only; EnforceContextScope guards the path too. */
class SiteSettingsController extends Controller
{
    use PlatformOnly;

    public const TABS = ['general', 'contact', 'team', 'posts'];
    private const POSTS_PER_PAGE = 20;

    public function show(Request $request)
    {
        $this->authorizePlatform();
        $user = Auth::user();
        $tab = in_array($request->query('tab'), self::TABS, true) ? $request->query('tab') : 'general';

        $props = [
            'user' => ['id' => $user->id, 'name' => $user->name, 'username' => $user->username, 'email' => $user->email, 'role' => $user->role],
            'teams' => [],
            'tab' => $tab,
            ...SiteSettings::forEditor(),
        ];

        if ($tab === 'team') {
            $props['members'] = TeamMember::orderBy('sort_order')->orderBy('id')->get()->map(fn (TeamMember $m) => $m->only([
                'id', 'name', 'role_vi', 'role_en', 'bio_vi', 'bio_en', 'badge_vi', 'badge_en', 'meta', 'photo_url', 'email', 'phone', 'github', 'linkedin', 'group', 'featured', 'visible', 'sort_order',
            ]))->values();
        }

        if ($tab === 'posts') {
            $q = trim((string) $request->query('q', ''));
            $type = in_array($request->query('type'), Post::TYPES, true) ? (string) $request->query('type') : '';
            $status = in_array($request->query('status'), ['published', 'draft', 'scheduled'], true) ? (string) $request->query('status') : '';
            $page = Post::with('author:id,name')
                ->when($q !== '', fn ($b) => $b->where(fn ($w) => $w->where('title_vi', 'like', "%{$q}%")->orWhere('title_en', 'like', "%{$q}%")->orWhere('slug', 'like', "%{$q}%")->orWhere('version', 'like', "%{$q}%")))
                ->when($type !== '', fn ($b) => $b->where('type', $type))
                ->when($status === 'published', fn ($b) => $b->published())
                ->when($status === 'draft', fn ($b) => $b->whereNull('published_at'))
                ->when($status === 'scheduled', fn ($b) => $b->where('published_at', '>', now()))
                ->orderByRaw('published_at is null desc')->orderByDesc('published_at')->orderByDesc('id')
                ->paginate(self::POSTS_PER_PAGE)->withQueryString();

            $props['posts'] = $page->getCollection()->map(fn (Post $p) => [
                'id' => $p->id, 'type' => $p->type, 'title' => $p->title_vi, 'title_en' => $p->title_en, 'slug' => $p->slug, 'version' => $p->version,
                'pinned' => $p->pinned, 'published_at' => $p->published_at?->toIso8601String(), 'updated_at' => $p->updated_at?->toIso8601String(), 'author' => $p->author?->name,
            ])->values();
            $props['postsMeta'] = ['total' => $page->total(), 'page' => $page->currentPage(), 'last_page' => $page->lastPage(), 'per_page' => $page->perPage(), 'filters' => ['q' => $q, 'type' => $type, 'status' => $status]];
        }

        return Inertia::render('Admin/Site/Edit', $props);
    }

    public function update(Request $request)
    {
        $this->authorizePlatform();
        $data = $request->validate(['values' => ['required', 'array']]);
        SiteSettings::save($data['values']);
        \App\Support\Audit::record('site.update', 'Cập nhật nội dung website', null, null, ['fields' => count($data['values'])]);

        return back()->with('success', 'Đã lưu nội dung website.');
    }

    public function upload(Request $request)
    {
        $this->authorizePlatform();
        $request->validate(['file' => ['required', 'image', 'mimes:png,jpg,jpeg,webp,gif', 'max:5120']]);
        $path = $request->file('file')->store('site', 'public');

        return response()->json(['url' => Storage::disk('public')->url($path)]);
    }
}
