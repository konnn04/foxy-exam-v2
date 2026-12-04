<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** Exam / AI credits per organization and their ledger (docs/SYSTEM_GUIDE.md, "Tín dụng (credit) và AI hệ thống"). */
    public function up(): void
    {
        Schema::table('plans', function (Blueprint $table) {
            // NULL = default (exam: max_exams_per_month, AI: 30)
            $table->unsignedInteger('exam_credits_per_cycle')->nullable()->after('max_exams_per_month');
            $table->unsignedInteger('ai_credits_per_cycle')->nullable()->after('exam_credits_per_cycle');
        });
        DB::table('plans')->where('name', 'FREE')->update([
            'exam_credits_per_cycle' => DB::raw('max_exams_per_month'),
            'ai_credits_per_cycle' => 5,
        ]);

        Schema::create('organization_credits', function (Blueprint $table) {
            $table->id();
            $table->foreignId('organization_id')->unique()->constrained('organizations')->cascadeOnDelete();
            $table->unsignedInteger('exam_credits')->default(0);
            $table->unsignedInteger('ai_credits')->default(0);
            // allowance of the current cycle: the 20% warning is measured against it
            $table->unsignedInteger('exam_allowance')->default(0);
            $table->unsignedInteger('ai_allowance')->default(0);
            $table->string('cycle_key', 64)->nullable();
            $table->timestamp('renews_at')->nullable();
            $table->timestamp('last_topup_at')->nullable();
            $table->boolean('allow_system_ai')->default(true);
            $table->json('notices')->nullable();
            $table->timestamps();
        });

        Schema::create('credit_transactions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('organization_id')->constrained('organizations')->cascadeOnDelete();
            $table->string('kind', 8);    // exam | ai
            $table->integer('delta');
            $table->unsignedInteger('balance_after');
            $table->string('reason', 16); // grant | renewal | topup | usage | refund | adjust
            $table->string('ref', 80)->nullable();
            $table->string('note', 255)->nullable();
            $table->foreignId('actor_id')->nullable()->constrained('users')->nullOnDelete();
            // a renewal or a refund can never be written twice
            $table->string('idempotency_key', 120)->nullable()->unique();
            $table->timestamp('created_at')->nullable();

            $table->index(['organization_id', 'id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('credit_transactions');
        Schema::dropIfExists('organization_credits');
        Schema::table('plans', function (Blueprint $table) {
            $table->dropColumn(['exam_credits_per_cycle', 'ai_credits_per_cycle']);
        });
    }
};
