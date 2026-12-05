<?php

use App\Support\PlanCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Plans are priced per attempt (one candidate sitting one exam), as in the project proposal: a per-class pack, a
 * semester pack with an overage price, an on-premise licence. Exam credits now count attempts.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('plans', function (Blueprint $table) {
            // 0 = one-off (credits granted once for the subscription), otherwise the length of a credit cycle
            $table->unsignedSmallInteger('period_months')->default(1)->after('billing_cycle');
            $table->string('tier', 16)->default('semester')->after('period_months');
            $table->decimal('overage_price', 12, 2)->nullable()->after('price');
            $table->decimal('setup_fee', 12, 2)->nullable()->after('overage_price');
            $table->unsignedSmallInteger('sort_order')->default(0);
        });
        Schema::table('organization_credits', function (Blueprint $table) {
            // attempts taken after the balance reached 0, billed at the plan's overage price
            $table->unsignedInteger('exam_overage')->default(0)->after('ai_credits');
        });

        // existing plans keep their rows (subscriptions point at them); the two sold plans become the first pack of
        // their kind, every other plan of the catalogue is added
        $rename = ['PRO' => 'CLASS_50', 'ENTERPRISE' => 'SEM_S'];
        foreach ($rename as $from => $to) {
            if (!DB::table('plans')->where('name', $to)->exists()) {
                DB::table('plans')->where('name', $from)->update(['name' => $to]);
            }
        }
        foreach (PlanCatalog::PLANS as $name => $row) {
            $values = $row + ['billing_cycle' => $row['period_months'] === 12 ? 'YEARLY' : ($row['period_months'] === 0 ? 'ONCE' : 'MONTHLY'), 'updated_at' => now()];
            DB::table('plans')->where('name', $name)->exists()
                ? DB::table('plans')->where('name', $name)->update($values)
                : DB::table('plans')->insert($values + ['name' => $name, 'created_at' => now(), 'is_active' => true]);
        }
        foreach (['PRO', 'ENTERPRISE'] as $old) {
            DB::table('plans')->where('name', $old)->update(['is_active' => false]);
        }
    }

    public function down(): void
    {
        Schema::table('organization_credits', function (Blueprint $table) {
            $table->dropColumn('exam_overage');
        });
        Schema::table('plans', function (Blueprint $table) {
            $table->dropColumn(['period_months', 'tier', 'overage_price', 'setup_fee', 'sort_order']);
        });
    }
};
