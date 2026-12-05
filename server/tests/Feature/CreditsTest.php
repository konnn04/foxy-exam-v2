<?php

namespace Tests\Feature;

use App\Models\Course;
use App\Models\CreditTransaction;
use App\Models\Exam;
use App\Models\Organization;
use App\Models\OrganizationCredit;
use App\Models\Plan;
use App\Models\QuestionSet;
use App\Models\Subscription;
use App\Models\User;
use App\Models\UserNotification;
use App\Services\CreditService;
use App\Support\SystemAi;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class CreditsTest extends TestCase
{
    use RefreshDatabase;

    private const MODEL_JSON = '{"questions":[{"kind":"true_false","content":"Hà Nội ở miền Bắc.","is_true":true},{"kind":"single_choice","content":"Thủ đô?","options":[{"text":"Hà Nội","correct":true},{"text":"Huế","correct":false}]}]}';

    private User $admin;
    private User $teacher;
    private User $root;
    private Organization $ou;
    private QuestionSet $set;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        $this->admin = User::where('username', 'admin_ou')->firstOrFail();
        $this->teacher = User::where('username', 'teacher_ou')->firstOrFail();
        $this->root = User::where('role', 'SUPER_ADMIN')->firstOrFail();
        $this->ou = $this->admin->organization;
        $this->set = QuestionSet::create(['organization_id' => $this->ou->id, 'name' => 'Bộ', 'code' => 'CR-01', 'type' => 'CLASSICAL', 'status' => 'DRAFT', 'max_score' => 10]);
    }

    private function credits(): CreditService
    {
        return app(CreditService::class);
    }

    private function generate(User $as)
    {
        return $this->actingAs($as)->postJson("/admin/question-sets/{$this->set->id}/ai/generate", [
            'text' => 'Hà Nội là thủ đô.', 'count' => 2, 'kinds' => ['true_false'], 'difficulty' => 'mixed', 'language' => 'vi',
        ]);
    }

    private function enableSystemAi(): void
    {
        SystemAi::save('deepseek', 'deepseek-chat', true, 'sk-system-9999', false);
    }

    public function test_the_first_look_grants_the_plan_allowance(): void
    {
        $row = $this->credits()->account($this->ou);
        $sem = Plan::where('name', 'SEM_S')->firstOrFail();

        $this->assertSame($sem->exam_credits_per_cycle, $row->exam_credits, 'exam credits are the attempts of the plan');
        $this->assertSame(2000, $row->exam_credits);
        $this->assertSame(100, $row->ai_credits);
        $this->assertSame(2, CreditTransaction::where('organization_id', $this->ou->id)->where('reason', 'grant')->count());

        $free = Plan::where('name', 'FREE')->firstOrFail();
        $this->assertSame(5, $free->aiAllowance());
        $this->assertSame(30, (new Plan(['name' => 'X', 'max_exams_per_month' => 7]))->aiAllowance(), 'missing value: 30 AI credits');
        $this->assertSame(7, (new Plan(['name' => 'X', 'max_exams_per_month' => 7]))->examAllowance());
    }

    public function test_the_school_own_key_costs_nothing(): void
    {
        $this->enableSystemAi();
        $this->actingAs($this->admin)->post('/admin/organization/ai', ['provider' => 'deepseek', 'api_key' => 'sk-own-1111', 'enabled' => true])->assertRedirect();
        Http::fake(['api.deepseek.com/*' => Http::response(['choices' => [['message' => ['content' => self::MODEL_JSON]]]])]);
        $before = $this->credits()->balance($this->ou, 'ai');

        $this->generate($this->teacher)->assertOk()->assertJsonPath('source', 'own')->assertJsonPath('charged', 0);

        Http::assertSent(fn (HttpRequest $r) => $r->hasHeader('Authorization', 'Bearer sk-own-1111'));
        $this->assertSame($before, $this->credits()->balance($this->ou, 'ai'));
        $this->assertSame(0, CreditTransaction::where('organization_id', $this->ou->id)->where('reason', 'usage')->count());
    }

    public function test_the_system_key_is_charged_once_and_refunded_when_the_provider_fails(): void
    {
        $this->enableSystemAi();
        Http::fake(['api.deepseek.com/*' => Http::sequence()
            ->push(['choices' => [['message' => ['content' => self::MODEL_JSON]]]])
            ->push(['error' => ['message' => 'boom']], 500)
            ->push(['choices' => [['message' => ['content' => '{"questions":[]}']]]])]);
        $before = $this->credits()->balance($this->ou, 'ai');

        $this->generate($this->teacher)->assertOk()->assertJsonPath('source', 'system')->assertJsonPath('charged', 1)->assertJsonPath('ai_credits', $before - 1);
        Http::assertSent(fn (HttpRequest $r) => $r->hasHeader('Authorization', 'Bearer sk-system-9999'));
        $this->assertSame($before - 1, $this->credits()->balance($this->ou, 'ai'));

        // provider error: the credit comes back
        $this->generate($this->teacher)->assertStatus(422);
        $this->assertSame($before - 1, $this->credits()->balance($this->ou, 'ai'));
        // no usable question: refunded too
        $this->generate($this->teacher)->assertStatus(422);
        $this->assertSame($before - 1, $this->credits()->balance($this->ou, 'ai'));

        $ledger = CreditTransaction::where('organization_id', $this->ou->id)->where('kind', 'ai')->whereIn('reason', ['usage', 'refund'])->orderBy('id')->pluck('reason')->all();
        $this->assertSame(['usage', 'usage', 'refund', 'usage', 'refund'], $ledger);

        // a refund is never written twice
        $usage = CreditTransaction::where('reason', 'usage')->where('kind', 'ai')->orderByDesc('id')->firstOrFail();
        $this->credits()->refund($usage, 'again');
        $this->assertSame($before - 1, $this->credits()->balance($this->ou, 'ai'));
    }

    public function test_out_of_ai_credits_or_not_allowed_is_refused_before_calling_the_provider(): void
    {
        $this->enableSystemAi();
        Http::fake();
        $balance = $this->credits()->balance($this->ou, 'ai');
        $this->credits()->adjust($this->ou, 'ai', -$balance, 'adjust', 'test', $this->root->id);

        $this->generate($this->teacher)->assertStatus(422)->assertJsonPath('message', fn ($m) => str_contains($m, 'hết credit AI'));
        Http::assertNothingSent();

        $this->credits()->adjust($this->ou, 'ai', 5, 'topup', 'test', $this->root->id);
        $this->credits()->setAllowSystemAi($this->ou, false);
        $this->generate($this->teacher)->assertStatus(422)->assertJsonPath('message', fn ($m) => str_contains($m, 'AI hệ thống chưa được mở'));
        Http::assertNothingSent();
        $this->assertSame(5, $this->credits()->balance($this->ou, 'ai'));
    }

    public function test_attempts_take_exam_credits_and_the_semester_plan_bills_overage(): void
    {
        $course = Course::create(['organization_id' => $this->ou->id, 'code' => 'CR101', 'name' => 'Môn CR']);
        $post = fn (string $title) => $this->actingAs($this->admin)->post('/admin/exams', [
            'course_id' => $course->id, 'question_set_id' => $this->set->id, 'title' => $title, 'duration_minutes' => 30, 'ai_face_check' => false,
        ]);
        $this->credits()->adjust($this->ou, 'exam', 1 - $this->credits()->balance($this->ou, 'exam'), 'adjust', 'test', $this->root->id);

        $post('Kỳ 1')->assertSessionHasNoErrors()->assertRedirect('/admin/exams');
        $this->assertSame(1, $this->credits()->balance($this->ou, 'exam'), 'creating an exam is free: attempts are charged');

        $this->assertFalse($this->credits()->takeAttempt($this->ou, 'attempt:1')['overage']);
        $this->assertSame(0, $this->credits()->balance($this->ou, 'exam'));
        $this->assertDatabaseHas('credit_transactions', ['organization_id' => $this->ou->id, 'kind' => 'exam', 'delta' => -1, 'reason' => 'usage', 'ref' => 'attempt:1']);

        // SEM_S has an overage price: the next attempts go on and are counted
        $this->assertTrue($this->credits()->takeAttempt($this->ou, 'attempt:2')['overage']);
        $this->assertTrue($this->credits()->takeAttempt($this->ou, 'attempt:3')['overage']);
        $this->assertSame(2, OrganizationCredit::where('organization_id', $this->ou->id)->value('exam_overage'));
        $post('Kỳ 2')->assertSessionHasNoErrors();

        // a class pack has none: at 0 a new attempt and a new exam are refused
        $class = Plan::where('name', 'CLASS_50')->firstOrFail();
        $this->flushSession();
        $this->actingAs($this->root)->postJson("/admin/platform/credits/{$this->ou->id}/plan", ['plan_id' => $class->id, 'months' => 1])->assertOk();
        $this->assertSame(50, $this->credits()->balance($this->ou, 'exam'));
        $this->assertSame(0, OrganizationCredit::where('organization_id', $this->ou->id)->value('exam_overage'), 'a new cycle clears the overage');
        $this->credits()->adjust($this->ou, 'exam', -50, 'adjust', 'test', $this->root->id);
        try {
            $this->credits()->takeAttempt($this->ou, 'attempt:4');
            $this->fail('a class pack at 0 must refuse');
        } catch (\App\Exceptions\InsufficientCredits) {
        }
        $post('Kỳ 3')->assertSessionHasErrors(['message' => 'Đơn vị đã hết lượt thi (còn 0, cần 1). Liên hệ quản trị nền tảng để nạp thêm hoặc gia hạn gói.']);
        $this->assertFalse(Exam::where('title', 'Kỳ 3')->exists());
    }

    public function test_the_daily_command_renews_per_plan_and_is_idempotent(): void
    {
        $this->credits()->consume($this->ou, 'ai', 40, 'test');
        $this->assertSame(60, $this->credits()->balance($this->ou, 'ai'));

        $this->artisan('credits:daily')->assertSuccessful();
        $this->assertSame(60, $this->credits()->balance($this->ou, 'ai'), 'same cycle: nothing renewed');

        // keep OU's semester subscription running into its second semester
        $this->ou->subscriptions()->update(['ends_at' => now()->addYears(2)]);
        $this->travel(1)->months();
        $this->artisan('credits:daily')->assertSuccessful();
        $this->assertSame(60, $this->credits()->balance($this->ou, 'ai'), 'a semester plan does not renew after one month');

        $this->travel(5)->months();
        $this->travel(1)->days();
        $this->artisan('credits:daily')->assertSuccessful();
        $this->artisan('credits:daily')->assertSuccessful();

        $row = OrganizationCredit::where('organization_id', $this->ou->id)->firstOrFail();
        $this->assertSame(100, $row->ai_credits, 'reset to the SEM_S allowance');
        $this->assertSame(2000, $row->exam_credits);
        $this->assertSame(2, CreditTransaction::where('organization_id', $this->ou->id)->where('reason', 'renewal')->count(), 'one renewal line per kind, however often it runs');
        $this->assertSame(40, CreditTransaction::where('organization_id', $this->ou->id)->where('reason', 'renewal')->where('kind', 'ai')->value('delta'));
    }

    public function test_low_balance_is_announced_once_and_the_platform_hears_about_empty_schools(): void
    {
        $staff = User::where('organization_id', $this->ou->id)->whereIn('role', ['ORG_ADMIN', 'TEACHER'])->count();
        $this->credits()->adjust($this->ou, 'ai', -85, 'adjust', 'test', $this->root->id); // 15 of 100 left
        $low = fn () => UserNotification::where('type', 'credits')->where('title', 'Sắp hết credit AI')->count();
        $this->assertSame($staff, $low());

        $this->artisan('credits:daily')->assertSuccessful();
        $this->artisan('credits:daily')->assertSuccessful();
        $this->credits()->consume($this->ou, 'ai', 1, 'test');
        $this->assertSame($staff, $low(), 'still low: no second warning');

        $this->credits()->consume($this->ou, 'ai', 14, 'test');
        $this->assertSame($staff, UserNotification::where('title', 'Đã hết credit AI')->count());

        $this->artisan('credits:daily')->assertSuccessful();
        $this->artisan('credits:daily')->assertSuccessful();
        $this->assertSame(1, UserNotification::where('user_id', $this->root->id)->where('type', 'credits')->count(), 'platform told once');

        // expiry reminder 3 days before, once
        $this->ou->subscriptions()->update(['ends_at' => now()->addDays(3)->setTime(12, 0)]);
        $this->artisan('credits:daily')->assertSuccessful();
        $this->artisan('credits:daily')->assertSuccessful();
        $this->assertSame($staff, UserNotification::where('title', 'Gói dịch vụ hết hạn sau 3 ngày')->count());
    }

    public function test_only_the_platform_admin_tops_up_and_changes_plans(): void
    {
        $url = "/admin/platform/credits/{$this->ou->id}";
        $this->actingAs($this->admin)->postJson("{$url}/adjust", ['kind' => 'ai', 'reason' => 'topup', 'amount' => 50, 'note' => 'x'])->assertForbidden();
        $this->actingAs($this->admin)->postJson("{$url}/system-ai", ['allow' => false])->assertForbidden();
        $this->actingAs($this->admin)->getJson($url)->assertForbidden();
        // a Super Admin standing inside the school is that school's admin
        $this->asSchoolAdmin($this->root, 'OU')->postJson("{$url}/adjust", ['kind' => 'ai', 'reason' => 'topup', 'amount' => 50, 'note' => 'x'])->assertForbidden();
        $this->flushSession();
        $before = $this->credits()->balance($this->ou, 'ai');

        $this->actingAs($this->root)->postJson("{$url}/adjust", ['kind' => 'ai', 'reason' => 'topup', 'amount' => 50, 'note' => 'Hợp đồng 12'])
            ->assertOk()->assertJsonPath('organization.ai_credits', $before + 50);
        $this->assertDatabaseHas('audit_logs', ['action' => 'credits.topup', 'target_id' => (string) $this->ou->id]);
        $this->actingAs($this->root)->postJson("{$url}/adjust", ['kind' => 'exam', 'reason' => 'adjust', 'amount' => -100000, 'note' => 'x'])->assertStatus(422);
        $this->actingAs($this->root)->postJson("{$url}/adjust", ['kind' => 'exam', 'reason' => 'topup', 'amount' => -1, 'note' => 'x'])->assertStatus(422);

        $this->actingAs($this->root)->postJson("{$url}/system-ai", ['allow' => false])->assertOk()->assertJsonPath('organization.allow_system_ai', false);

        $free = Plan::where('name', 'FREE')->firstOrFail();
        $this->actingAs($this->root)->postJson("{$url}/plan", ['plan_id' => $free->id, 'months' => 1])->assertOk()
            ->assertJsonPath('organization.plan', 'FREE')->assertJsonPath('organization.ai_credits', 5)->assertJsonPath('organization.exam_credits', 200);
        $this->assertSame(1, Subscription::where('organization_id', $this->ou->id)->where('status', 'ACTIVE')->count());

        $this->actingAs($this->root)->get('/admin/platform/credits?q=OU')->assertOk()
            ->assertInertia(fn ($p) => $p->component('Admin/Platform/Credits')->where('organizations.0.code', 'OU'));
    }

    public function test_the_system_ai_key_is_stored_encrypted_and_only_the_platform_manages_it(): void
    {
        $payload = ['provider' => 'deepseek', 'model' => '', 'api_key' => 'sk-platform-4321', 'enabled' => true, 'exam_cost' => 2, 'ai_cost' => 1];
        $this->actingAs($this->admin)->post('/admin/platform/ai', $payload)->assertForbidden();
        $this->actingAs($this->root)->post('/admin/platform/ai', $payload)->assertRedirect();

        $raw = \Illuminate\Support\Facades\DB::table('system_settings')->where('key', 'ai.system')->value('value');
        $this->assertStringNotContainsString('sk-platform-4321', $raw);
        $this->assertSame('sk-platform-4321', SystemAi::config()['key']);
        $this->assertSame(2, SystemAi::examCost());
        $page = $this->actingAs($this->root)->get('/admin/platform/ai')->assertOk();
        $this->assertStringNotContainsString('sk-platform', $page->getContent());
        $this->assertStringContainsString('4321', $page->getContent());

        Http::fake(['api.deepseek.com/*' => Http::response(['choices' => [['message' => ['content' => self::MODEL_JSON]]]])]);
        $this->actingAs($this->root)->postJson('/admin/platform/ai/test')->assertOk()->assertJsonPath('ok', true);
        Http::assertSent(fn (HttpRequest $r) => $r->hasHeader('Authorization', 'Bearer sk-platform-4321'));
        $this->assertSame(0, CreditTransaction::where('reason', 'usage')->count(), 'a connection test is free');
        $this->assertDatabaseHas('audit_logs', ['action' => 'platform.ai']);
    }

    public function test_the_root_admin_edits_plan_allowances(): void
    {
        $pro = Plan::where('name', 'SEM_S')->firstOrFail();
        $this->actingAs($this->root)->post("/admin/plans/{$pro->id}/update", [
            'display_name' => 'Pro', 'price' => 1, 'max_exams_per_month' => 30, 'max_students_per_exam' => 100, 'storage_limit_gb' => 20,
            'exam_credits_per_cycle' => 40, 'ai_credits_per_cycle' => 1000,
        ])->assertRedirect();
        $this->assertSame(40, $pro->fresh()->examAllowance());
        $this->assertSame(1000, $pro->fresh()->aiAllowance());

        $this->actingAs($this->admin)->post("/admin/plans/{$pro->id}/update", ['display_name' => 'x', 'price' => 0, 'max_exams_per_month' => 1, 'max_students_per_exam' => 1, 'storage_limit_gb' => 1, 'ai_credits_per_cycle' => 99999])->assertForbidden();
    }

    public function test_a_school_admin_sees_only_its_own_balance_and_ledger(): void
    {
        $other = Organization::create(['name' => 'Khác', 'code' => 'OTHER', 'slug' => 'other', 'type' => 'UNIVERSITY', 'status' => 'ACTIVE']);
        $this->credits()->adjust($other, 'ai', 7, 'topup', 'bí mật của trường khác', $this->root->id);
        $this->credits()->adjust($this->ou, 'ai', 3, 'topup', 'của OU', $this->root->id);

        $this->actingAs($this->admin)->get('/admin/saas-plans')->assertOk()->assertInertia(fn ($p) => $p
            ->where('credits.ai_credits', 103)
            ->where('credits.ledger.data.0.note', 'của OU')
            ->where('credits.ledger.data', fn ($rows) => collect($rows)->every(fn ($r) => $r['note'] !== 'bí mật của trường khác')));
        $this->assertStringNotContainsString('bí mật của trường khác', $this->actingAs($this->admin)->get('/admin/saas-plans')->getContent());

        $this->actingAs($this->admin)->get('/admin/platform/credits')->assertRedirect('/admin');
        $this->actingAs($this->teacher)->get('/admin/saas-plans')->assertRedirect();
    }
}
