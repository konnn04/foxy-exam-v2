<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * One row per minute of an attempt: how the candidate typed, clicked, looked at the screen and kept the exam window,
 * how busy the machine was, and what was flagged in that minute. Built when the attempt ends (and rebuilt by
 * `behaviour:collect`), it is the data set for anomaly analysis. Numbers only: no content, picture or sound.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('attempt_behaviour_samples', function (Blueprint $table) {
            $table->id();
            $table->foreignId('exam_attempt_id')->constrained('exam_attempts')->cascadeOnDelete();
            $table->foreignId('exam_id')->constrained()->cascadeOnDelete();
            $table->unsignedSmallInteger('minute');
            $table->unsignedInteger('keys')->default(0);
            $table->unsignedInteger('injected_keys')->default(0);
            $table->unsignedInteger('pastes')->default(0);
            $table->unsignedInteger('clicks')->default(0);
            $table->unsignedSmallInteger('ikd_ms')->nullable();
            $table->unsignedSmallInteger('ikd_sd')->nullable();
            $table->unsignedTinyInteger('attention')->nullable();
            $table->unsignedTinyInteger('faces_max')->nullable();
            $table->unsignedTinyInteger('no_face_s')->nullable();
            $table->unsignedTinyInteger('away_s')->nullable();
            $table->unsignedSmallInteger('blur_n')->default(0);
            $table->unsignedTinyInteger('blur_s')->default(0);
            $table->unsignedTinyInteger('cpu_max')->nullable();
            $table->unsignedTinyInteger('ram_max')->nullable();
            $table->unsignedSmallInteger('violations')->default(0);
            $table->unsignedSmallInteger('violations_high')->default(0);
            $table->json('violation_types')->nullable();
            // what the proctors decided about the violations of this minute: confirmed / false_positive / null (not reviewed)
            $table->string('label', 16)->nullable();
            $table->timestamp('created_at')->nullable();
            $table->unique(['exam_attempt_id', 'minute']);
            $table->index(['exam_id', 'exam_attempt_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('attempt_behaviour_samples');
    }
};
