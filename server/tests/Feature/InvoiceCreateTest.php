<?php

namespace Tests\Feature;

use App\Models\Invoice;
use App\Models\Organization;
use App\Models\Plan;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class InvoiceCreateTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
    }

    private function body(array $over = []): array
    {
        return array_merge([
            'organization_id' => Organization::where('code', '!=', 'ROOT')->value('id') ?? Organization::value('id'),
            'plan_id' => Plan::where('name', 'SEM_S')->value('id') ?? Plan::value('id'),
            'amount' => 1_200_000, 'status' => 'PENDING', 'payment_method' => 'BANK_TRANSFER', 'notes' => 'Thanh toán 2 tháng',
        ], $over);
    }

    public function test_the_platform_admin_issues_an_invoice(): void
    {
        $root = User::where('role', 'SUPER_ADMIN')->firstOrFail();
        $before = Invoice::count();

        $this->actingAs($root)->post('/admin/invoices', $this->body())->assertRedirect('/admin/saas-plans');
        $inv = Invoice::latest('id')->firstOrFail();
        $this->assertSame($before + 1, Invoice::count());
        $this->assertMatchesRegularExpression('/^INV-\d{8}-[A-Z0-9]{5}$/', $inv->invoice_code);
        $this->assertSame('PENDING', $inv->status);
        $this->assertNull($inv->paid_at);

        $this->actingAs($root)->post('/admin/invoices', $this->body(['status' => 'PAID']));
        $this->assertNotNull(Invoice::latest('id')->first()->paid_at);

        $this->actingAs($root)->post('/admin/invoices', $this->body(['amount' => -5]))->assertSessionHasErrors('amount');
    }

    public function test_a_school_cannot_issue_invoices(): void
    {
        $teacher = User::where('role', 'ORG_ADMIN')->firstOrFail();
        $before = Invoice::count();
        $this->actingAs($teacher)->post('/admin/invoices', $this->body());
        $this->assertSame($before, Invoice::count());
    }
}
