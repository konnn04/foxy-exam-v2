<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('posts', function (Blueprint $table) {
            $table->id();
            $table->string('type', 20)->default('news');
            $table->string('title_vi', 200);
            $table->string('title_en', 200)->nullable();
            $table->string('slug', 160)->unique();
            $table->string('excerpt_vi', 500)->nullable();
            $table->string('excerpt_en', 500)->nullable();
            $table->longText('body_vi')->nullable();
            $table->longText('body_en')->nullable();
            $table->string('cover_image', 500)->nullable();
            $table->string('version', 40)->nullable();
            $table->timestamp('published_at')->nullable();
            $table->boolean('pinned')->default(false);
            $table->foreignId('author_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->index(['published_at', 'type']);
            $table->index(['type', 'version']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('posts');
    }
};
