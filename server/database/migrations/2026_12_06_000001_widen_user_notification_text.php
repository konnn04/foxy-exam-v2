<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** A notification may carry a whole violation report summary: the body is free length, the title fits a long exam name. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('user_notifications', function (Blueprint $table) {
            $table->text('body')->nullable()->change();
            $table->string('title', 255)->change();
        });
    }

    public function down(): void
    {
        Schema::table('user_notifications', function (Blueprint $table) {
            $table->string('body', 500)->nullable()->change();
            $table->string('title', 160)->change();
        });
    }
};
