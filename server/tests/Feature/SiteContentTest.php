<?php

namespace Tests\Feature;

use App\Models\Post;
use App\Models\TeamMember;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class SiteContentTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
    }

    private function root(): User
    {
        return User::where('role', 'SUPER_ADMIN')->firstOrFail();
    }

    private function orgAdmin(): User
    {
        return User::where('role', 'ORG_ADMIN')->firstOrFail();
    }

    private function makePost(array $attrs = []): Post
    {
        static $n = 0;
        $n++;

        return Post::create($attrs + [
            'type' => 'news', 'title_vi' => "Tin số {$n}", 'title_en' => "News {$n}", 'slug' => "tin-so-{$n}",
            'excerpt_vi' => 'Tóm tắt', 'excerpt_en' => 'Summary', 'body_vi' => "# Nội dung {$n}", 'body_en' => "# Body {$n}",
            'published_at' => now()->subMinutes(100 - $n),
        ]);
    }

    public function test_about_page_is_seeded_from_the_old_hardcoded_team(): void
    {
        $members = $this->get('/about')->assertOk()->viewData('page')['props']['members'];

        $this->assertCount(7, $members);
        $this->assertSame('Lê Minh Khôi', $members[0]['name']);
        $this->assertTrue($members[0]['featured']);
        $this->assertSame('Cố vấn', $members[6]['group']);
        $this->assertSame('TEAM LEADER & OPERATIONS', $members[0]['badge']['en']);
    }

    public function test_only_platform_super_admin_manages_team_and_posts(): void
    {
        $admin = $this->orgAdmin();
        $member = TeamMember::firstOrFail();
        $payload = ['name' => 'Hacker', 'role_vi' => 'x', 'group' => 'Nhóm phát triển'];

        $this->actingAs($admin)->get('/admin/site?tab=team')->assertRedirect('/admin');
        $this->actingAs($admin)->getJson('/admin/site/posts/create')->assertForbidden();
        $this->actingAs($admin)->post('/admin/site/team', $payload)->assertForbidden();
        $this->actingAs($admin)->put("/admin/site/team/{$member->id}", $payload)->assertForbidden();
        $this->actingAs($admin)->delete("/admin/site/team/{$member->id}")->assertForbidden();
        $this->actingAs($admin)->post('/admin/site/posts', ['type' => 'news', 'title_vi' => 'x'])->assertForbidden();
        $this->assertSame(0, Post::count());
        $this->assertDatabaseHas('team_members', ['id' => $member->id, 'name' => $member->name]);

        $root = $this->root();
        $this->actingAs($root)->get('/admin/site?tab=team')->assertOk()->assertInertia(fn ($p) => $p->component('Admin/Site/Edit')->where('tab', 'team')->has('members', 7));
        $this->actingAs($root)->post('/admin/site/team', $payload + ['github' => 'https://github.com/x', 'photo_url' => '/storage/site/a.png'])->assertRedirect();
        $new = TeamMember::where('name', 'Hacker')->firstOrFail();
        $this->assertGreaterThan(TeamMember::whereKeyNot($new->id)->max('sort_order'), $new->sort_order, 'new members go last');

        $this->actingAs($root)->post('/admin/site/team', $payload + ['photo_url' => 'javascript:alert(1)'])->assertSessionHasErrors('photo_url');

        // reorder: the new member first and hidden
        $ids = TeamMember::orderBy('sort_order')->pluck('id')->all();
        $items = array_map(fn ($id) => ['id' => $id, 'visible' => true], array_merge([$new->id], array_diff($ids, [$new->id])));
        $items[0]['visible'] = false;
        $this->actingAs($root)->post('/admin/site/team/reorder', ['items' => $items])->assertRedirect();
        $this->assertSame($new->id, TeamMember::orderBy('sort_order')->value('id'));
        $this->assertNotContains('Hacker', collect($this->get('/about')->viewData('page')['props']['members'])->pluck('name'));

        $this->actingAs($root)->delete("/admin/site/team/{$new->id}")->assertRedirect();
        $this->assertDatabaseMissing('team_members', ['id' => $new->id]);
        $this->assertTrue(DB::table('audit_logs')->where('action', 'site.team.delete')->exists());
    }

    public function test_posts_slug_is_unique_and_generated_from_the_title(): void
    {
        $root = $this->root();
        $this->actingAs($root)->post('/admin/site/posts', ['type' => 'news', 'title_vi' => 'Ra mắt Đề thi mới', 'body_vi' => 'abc'])->assertRedirect();
        $this->actingAs($root)->post('/admin/site/posts', ['type' => 'news', 'title_vi' => 'Ra mắt Đề thi mới'])->assertRedirect();
        $this->assertEqualsCanonicalizing(['ra-mat-de-thi-moi', 'ra-mat-de-thi-moi-2'], Post::pluck('slug')->all());
        $this->assertNull(Post::first()->published_at, 'new posts are drafts unless published');
        $this->assertSame($root->id, Post::first()->author_id);

        $this->actingAs($root)->post('/admin/site/posts', ['type' => 'news', 'title_vi' => 'Khác', 'slug' => 'ra-mat-de-thi-moi'])->assertSessionHasErrors('slug');
        $this->actingAs($root)->post('/admin/site/posts', ['type' => 'news', 'title_vi' => 'Khác', 'slug' => 'Có Dấu'])->assertSessionHasErrors('slug');
        $this->actingAs($root)->post('/admin/site/posts', ['type' => 'release', 'title_vi' => 'Bản mới'])->assertSessionHasErrors('version');

        // updating a post may keep its own slug
        $p = Post::where('slug', 'ra-mat-de-thi-moi')->first();
        $this->actingAs($root)->put("/admin/site/posts/{$p->id}", ['type' => 'news', 'title_vi' => 'Đổi tên', 'slug' => 'ra-mat-de-thi-moi'])->assertSessionHasNoErrors();
        $this->assertSame('Đổi tên', $p->fresh()->title_vi);
        $this->assertTrue(DB::table('audit_logs')->where('action', 'site.post.update')->exists());

        // admin screens: list with filters, editor
        $this->actingAs($root)->get('/admin/site?tab=posts&status=draft&q=Đổi')->assertOk()
            ->assertInertia(fn ($pg) => $pg->component('Admin/Site/Edit')->has('posts', 1)->where('postsMeta.total', 1)->where('postsMeta.filters.status', 'draft'));
        $this->actingAs($root)->get('/admin/site/posts/create')->assertOk()->assertInertia(fn ($pg) => $pg->component('Admin/Site/PostEdit')->where('post', null));
        $this->actingAs($root)->get("/admin/site/posts/{$p->id}/edit")->assertOk()->assertInertia(fn ($pg) => $pg->where('post.slug', 'ra-mat-de-thi-moi'));
    }

    public function test_drafts_and_scheduled_posts_are_not_public(): void
    {
        $root = $this->root();
        $draft = $this->makePost(['published_at' => null, 'slug' => 'nhap']);
        $later = $this->makePost(['published_at' => now()->addDay(), 'slug' => 'sap-dang']);
        $live = $this->makePost(['slug' => 'da-dang']);

        $this->get('/news/nhap')->assertNotFound();
        $this->get('/news/sap-dang')->assertNotFound();
        $this->getJson('/api/v1/public/posts/nhap')->assertNotFound();
        $this->get('/news/da-dang')->assertOk()->assertInertia(fn ($p) => $p->component('Public/NewsShow')->where('post.slug', 'da-dang'));
        $this->get('/news')->assertOk()->assertInertia(fn ($p) => $p->component('Public/News')->has('posts.data', 1));
        $this->assertSame(['da-dang'], array_column($this->getJson('/api/v1/public/posts')->json('data'), 'slug'));
        $this->assertSame(['da-dang'], array_column($this->get('/')->viewData('page')['props']['latestPosts'], 'slug'));
        $this->assertStringNotContainsString('/news/nhap', $this->get('/sitemap.xml')->getContent());

        // publish / unpublish from the list
        $this->actingAs($root)->post("/admin/site/posts/{$draft->id}/publish")->assertRedirect();
        $this->get('/news/nhap')->assertOk();
        $this->actingAs($root)->post("/admin/site/posts/{$draft->id}/unpublish")->assertRedirect();
        $this->assertNull($draft->fresh()->published_at);
        $this->actingAs($this->orgAdmin())->post("/admin/site/posts/{$live->id}/unpublish")->assertForbidden();
        $this->assertNotNull($live->fresh()->published_at);

        $this->actingAs($root)->delete("/admin/site/posts/{$later->id}")->assertRedirect('/admin/site?tab=posts');
        $this->assertDatabaseMissing('posts', ['id' => $later->id]);
        $this->assertTrue(DB::table('audit_logs')->where('action', 'site.post.delete')->exists());
    }

    public function test_public_api_shapes(): void
    {
        $this->makePost(['type' => 'release', 'version' => '0.1.1', 'slug' => 'ban-011', 'title_vi' => 'Bản 0.1.1', 'title_en' => null]);
        $this->makePost(['type' => 'release', 'version' => '0.1.2', 'slug' => 'ban-012', 'title_vi' => 'Bản 0.1.2', 'title_en' => 'Release 0.1.2']);
        $this->makePost(['type' => 'news', 'slug' => 'tin-moi']);
        $this->makePost(['type' => 'release', 'version' => '0.2.0', 'slug' => 'ban-020', 'published_at' => null]);

        $list = $this->getJson('/api/v1/public/posts?type=release&limit=5&locale=en')->assertOk()->json('data');
        $this->assertSame(['ban-012', 'ban-011'], array_column($list, 'slug'), 'published releases, newest first');
        $this->assertSame(['title', 'slug', 'type', 'excerpt', 'version', 'cover_image', 'pinned', 'published_at', 'url'], array_keys($list[0]));
        $this->assertSame('Release 0.1.2', $list[0]['title']);
        $this->assertSame('Bản 0.1.1', $list[1]['title'], 'english falls back to vietnamese');
        $this->assertStringEndsWith('/news/ban-012', $list[0]['url']);
        $this->assertCount(1, $this->getJson('/api/v1/public/posts?limit=1')->json('data'));

        $one = $this->getJson('/api/v1/public/posts/ban-012?locale=vi')->assertOk()->json('data');
        $this->assertSame('0.1.2', $one['version']);
        $this->assertStringStartsWith('# Nội dung', $one['body']);

        $this->getJson('/api/v1/public/whats-new?version=v0.1.1')->assertOk()->assertJsonPath('data.slug', 'ban-011')->assertJsonPath('matched', true);
        $this->getJson('/api/v1/public/whats-new?version=9.9.9')->assertOk()->assertJsonPath('data.slug', 'ban-012')->assertJsonPath('matched', false);
        $this->getJson('/api/v1/public/whats-new?version=0.2.0')->assertJsonPath('data.slug', 'ban-012', 'a draft release is never served');

        $facts = $this->getJson('/api/v1/public/facts')->assertOk()->json();
        $this->assertSame(['tin-moi', 'ban-012', 'ban-011'], array_column($facts['news'], 'slug'));
    }

    public function test_landing_chat_get_news_returns_published_posts(): void
    {
        config(['services.landing_chat.key' => 'sk-test']);
        $this->makePost(['slug' => 'da-dang', 'title_vi' => 'Bản tin tháng 12']);
        $this->makePost(['slug' => 'nhap', 'title_vi' => 'Nháp bí mật', 'published_at' => null]);

        $sse = fn (array $deltas) => implode('', array_map(fn ($d) => 'data: ' . json_encode(['choices' => [['delta' => $d]]]) . "\n\n", $deltas)) . "data: [DONE]\n\n";
        Http::fakeSequence('api.deepseek.com/*')
            ->push($sse([['tool_calls' => [['index' => 0, 'id' => 'call_1', 'type' => 'function', 'function' => ['name' => 'get_news', 'arguments' => '{}']]]]]), 200)
            ->push($sse([['content' => 'Có bản tin tháng 12.']]), 200);

        $this->post('/chat', ['lang' => 'vi', 'messages' => [['role' => 'user', 'content' => 'Có tin gì mới?']]])->assertOk()->streamedContent();

        $requests = Http::recorded();
        $this->assertContains('get_news', array_column(array_column($requests[0][0]->data()['tools'], 'function'), 'name'));
        $tool = collect($requests[1][0]->data()['messages'])->firstWhere('role', 'tool');
        $this->assertStringContainsString('Bản tin tháng 12', $tool['content']);
        $this->assertStringNotContainsString('Nháp bí mật', $tool['content']);
    }

    public function test_footer_links_are_editable_and_sanitized(): void
    {
        \App\Support\SiteSettings::save(['footer.links' => json_encode([
            ['label_vi' => 'Tin <b>mới</b>', 'label_en' => 'News', 'url' => '/news'],
            ['label_vi' => 'Xấu', 'url' => 'javascript:alert(1)'],
        ])]);
        $links = json_decode(\App\Support\SiteSettings::all()['footer.links'], true);
        $this->assertSame([['label_vi' => 'Tin mới', 'label_en' => 'News', 'url' => '/news']], $links);

        \App\Support\SiteSettings::save(['footer.links' => '[]']);
        $this->assertSame('[]', \App\Support\SiteSettings::all()['footer.links'], 'an empty list hides the column');
    }
}
