<?php

namespace Tests\Feature;

use App\Models\Organization;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class PlanDeleteTest extends TestCase
{
    use RefreshDatabase;

    private User $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        $this->root = User::where('role', 'SUPER_ADMIN')->firstOrFail();
    }

    private function plan(): Plan
    {
        return Plan::create(['name' => 'TEMP', 'display_name' => 'Tạm', 'price' => 1000, 'max_exams_per_month' => 5, 'max_students_per_exam' => 50, 'storage_limit_gb' => 1, 'is_active' => true]);
    }

    private function subscribe(Plan $plan, string $status): void
    {
        Subscription::create(['organization_id' => Organization::first()->id, 'plan_id' => $plan->id, 'starts_at' => now()->subMonth(), 'ends_at' => now()->addMonth(), 'status' => $status]);
    }

    public function test_a_plan_in_use_is_not_deleted_and_the_admin_is_told_why(): void
    {
        $plan = $this->plan();
        $this->subscribe($plan, 'ACTIVE');

        $this->actingAs($this->root)->from('/admin/saas-plans')->post("/admin/plans/{$plan->id}/delete")
            ->assertRedirect('/admin/saas-plans')->assertSessionHas('error');
        $this->assertDatabaseHas('plans', ['id' => $plan->id, 'is_active' => true]);
    }

    public function test_a_plan_with_only_past_subscriptions_stops_selling_instead_and_can_sell_again(): void
    {
        $plan = $this->plan();
        $this->subscribe($plan, 'EXPIRED');

        $this->actingAs($this->root)->from('/admin/saas-plans')->post("/admin/plans/{$plan->id}/delete")->assertSessionHas('success');
        $this->assertDatabaseHas('plans', ['id' => $plan->id, 'is_active' => false]);

        $this->actingAs($this->root)->from('/admin/saas-plans')->post("/admin/plans/{$plan->id}/activate")->assertSessionHas('success');
        $this->assertDatabaseHas('plans', ['id' => $plan->id, 'is_active' => true]);
    }

    public function test_an_unused_plan_is_deleted(): void
    {
        $plan = $this->plan();
        $this->actingAs($this->root)->post("/admin/plans/{$plan->id}/delete")->assertRedirect('/admin/saas-plans')->assertSessionHas('success');
        $this->assertDatabaseMissing('plans', ['id' => $plan->id]);
    }

    public function test_an_inertia_save_without_its_own_message_gets_a_generic_one(): void
    {
        $this->actingAs($this->root)->withHeader('X-Inertia', 'true')->from('/admin/saas-plans')
            ->post('/admin/plans', ['name' => 'TEMP2', 'display_name' => 'Tạm 2', 'price' => 2000, 'max_exams_per_month' => 5, 'max_students_per_exam' => 50, 'storage_limit_gb' => 1])
            ->assertSessionHas('saved', 'Đã lưu thay đổi');
    }

    public function test_the_form_can_stop_selling_a_plan_but_never_the_free_one(): void
    {
        $plan = $this->plan();
        $form = ['display_name' => 'Tạm', 'price' => 1000, 'max_exams_per_month' => 5, 'max_students_per_exam' => 50, 'storage_limit_gb' => 1];
        $this->actingAs($this->root)->post("/admin/plans/{$plan->id}/update", $form + ['is_active' => false])->assertRedirect();
        $this->assertFalse($plan->fresh()->is_active);
        $this->actingAs($this->root)->post("/admin/plans/{$plan->id}/update", $form)->assertRedirect();
        $this->assertFalse($plan->fresh()->is_active, 'a form without the flag keeps the current state');

        $free = Plan::where('name', 'FREE')->firstOrFail();
        $this->actingAs($this->root)->post("/admin/plans/{$free->id}/update", $form + ['is_active' => false])->assertRedirect();
        $this->assertTrue($free->fresh()->is_active);
    }

    public function test_editing_a_plan_moves_the_credits_of_schools_on_it_now(): void
    {
        $plan = $this->plan();
        $plan->update(['exam_credits_per_cycle' => 30, 'ai_credits_per_cycle' => 30]);
        $org = Organization::first();
        $this->subscribe($plan, 'ACTIVE');
        $credits = app(\App\Services\CreditService::class);
        $credits->renewIfDue($org);
        $credits->consume($org, 'exam', 4, 'exam:1');
        $this->assertSame(26, $credits->balance($org, 'exam'));

        $form = ['display_name' => 'Tạm', 'price' => 1000, 'max_exams_per_month' => 5, 'max_students_per_exam' => 50, 'storage_limit_gb' => 1, 'ai_credits_per_cycle' => 30];
        $this->actingAs($this->root)->post("/admin/plans/{$plan->id}/update", $form + ['exam_credits_per_cycle' => 40])->assertSessionHas('success', fn ($m) => str_contains($m, '1 tổ chức'));
        $this->assertSame(36, $credits->balance($org, 'exam'), 'the balance moves by the change of the allowance');
        $this->assertSame(40, $credits->account($org)->exam_allowance);
        $this->assertSame(30, $credits->balance($org, 'ai'), 'an unchanged allowance is left alone');

        $this->actingAs($this->root)->post("/admin/plans/{$plan->id}/update", $form + ['exam_credits_per_cycle' => 1]);
        $this->assertSame(0, $credits->balance($org, 'exam'), 'never below zero');
        $this->assertSame(1, $credits->account($org)->fresh()->exam_allowance);
    }
}
