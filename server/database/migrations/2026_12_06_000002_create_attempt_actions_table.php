<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('attempt_actions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('exam_attempt_id')->constrained('exam_attempts')->cascadeOnDelete();
            $table->string('kind', 16);
            $table->unsignedBigInteger('classical_question_id')->nullable();
            $table->unsignedBigInteger('programming_problem_id')->nullable();
            $table->json('detail')->nullable();
            $table->timestamp('created_at')->nullable();
            $table->index(['exam_attempt_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('attempt_actions');
    }
};
