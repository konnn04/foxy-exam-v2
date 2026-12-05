<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Plan extends Model
{
    use HasFactory;

    protected $fillable = [
        'name',
        'display_name',
        'price',
        'overage_price',
        'setup_fee',
        'billing_cycle',
        'period_months',
        'tier',
        'sort_order',
        'max_exams_per_month',
        'exam_credits_per_cycle',
        'ai_credits_per_cycle',
        'max_students_per_exam',
        'storage_limit_gb',
        'has_ai_proctoring',
        'has_code_replay',
        'is_active',
    ];

    protected $casts = [
        'price' => 'float',
        'overage_price' => 'float',
        'setup_fee' => 'float',
        'period_months' => 'integer',
        'sort_order' => 'integer',
        'max_exams_per_month' => 'integer',
        'exam_credits_per_cycle' => 'integer',
        'ai_credits_per_cycle' => 'integer',
        'max_students_per_exam' => 'integer',
        'storage_limit_gb' => 'integer',
        'has_ai_proctoring' => 'boolean',
        'has_code_replay' => 'boolean',
        'is_active' => 'boolean',
    ];

    public const DEFAULT_AI_CREDITS = 30;

    /** Exam credits granted each cycle (default: the monthly exam limit). */
    public function examAllowance(): int
    {
        return (int) ($this->exam_credits_per_cycle ?? $this->max_exams_per_month ?? 0);
    }

    public function aiAllowance(): int
    {
        if ($this->ai_credits_per_cycle !== null) {
            return (int) $this->ai_credits_per_cycle;
        }

        return $this->name === 'FREE' ? 5 : self::DEFAULT_AI_CREDITS;
    }

    /** Months of one credit cycle; 0 = the allowance is granted once for the whole subscription. */
    public function periodMonths(): int
    {
        return max(0, (int) ($this->period_months ?? 1));
    }

    /** "lớp", "học kỳ", "năm"... what the price is for. */
    public function periodLabel(): string
    {
        return match (true) {
            $this->tier === 'class' => 'lớp',
            $this->periodMonths() === 0 => 'gói',
            $this->periodMonths() === 6 => 'học kỳ',
            $this->periodMonths() === 12 => 'năm',
            $this->periodMonths() === 1 => 'tháng',
            default => $this->periodMonths() . ' tháng',
        };
    }

    public function allowsOverage(): bool
    {
        return (float) ($this->overage_price ?? 0) > 0;
    }

    public function subscriptions(): HasMany
    {
        return $this->hasMany(Subscription::class);
    }
}
