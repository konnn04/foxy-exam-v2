<?php

namespace App\Support;

/**
 * The plans of the project proposal (docs/PRICING.md). One exam credit = one attempt: one candidate sitting one exam.
 * Used by the seeder and the migration that moved the platform to per-attempt pricing.
 */
final class PlanCatalog
{
    private const BASE = ['max_exams_per_month' => 9999, 'has_ai_proctoring' => true, 'has_code_replay' => true];

    public const PLANS = [
        'FREE' => self::BASE + [
            'display_name' => 'Thí điểm', 'tier' => 'pilot', 'sort_order' => 1, 'price' => 0, 'period_months' => 0,
            'exam_credits_per_cycle' => 200, 'ai_credits_per_cycle' => 5, 'max_students_per_exam' => 100, 'storage_limit_gb' => 5,
            'overage_price' => null, 'setup_fee' => null,
        ],
        'CLASS_50' => self::BASE + [
            'display_name' => 'Theo lớp ≤ 50 SV', 'tier' => 'class', 'sort_order' => 10, 'price' => 500000, 'period_months' => 0,
            'exam_credits_per_cycle' => 50, 'ai_credits_per_cycle' => 10, 'max_students_per_exam' => 50, 'storage_limit_gb' => 5,
            'overage_price' => null, 'setup_fee' => null,
        ],
        'CLASS_100' => self::BASE + [
            'display_name' => 'Theo lớp ≤ 100 SV', 'tier' => 'class', 'sort_order' => 11, 'price' => 900000, 'period_months' => 0,
            'exam_credits_per_cycle' => 100, 'ai_credits_per_cycle' => 10, 'max_students_per_exam' => 100, 'storage_limit_gb' => 10,
            'overage_price' => null, 'setup_fee' => null,
        ],
        'CLASS_300' => self::BASE + [
            'display_name' => 'Theo lớp ≤ 300 SV', 'tier' => 'class', 'sort_order' => 12, 'price' => 2400000, 'period_months' => 0,
            'exam_credits_per_cycle' => 300, 'ai_credits_per_cycle' => 20, 'max_students_per_exam' => 300, 'storage_limit_gb' => 20,
            'overage_price' => null, 'setup_fee' => null,
        ],
        'SEM_S' => self::BASE + [
            'display_name' => 'Học kỳ S', 'tier' => 'semester', 'sort_order' => 20, 'price' => 18000000, 'period_months' => 6,
            'exam_credits_per_cycle' => 2000, 'ai_credits_per_cycle' => 100, 'max_students_per_exam' => 500, 'storage_limit_gb' => 200,
            'overage_price' => 9000, 'setup_fee' => null,
        ],
        'SEM_M' => self::BASE + [
            'display_name' => 'Học kỳ M', 'tier' => 'semester', 'sort_order' => 21, 'price' => 42500000, 'period_months' => 6,
            'exam_credits_per_cycle' => 5000, 'ai_credits_per_cycle' => 200, 'max_students_per_exam' => 1000, 'storage_limit_gb' => 500,
            'overage_price' => 9000, 'setup_fee' => null,
        ],
        'SEM_L' => self::BASE + [
            'display_name' => 'Học kỳ L', 'tier' => 'semester', 'sort_order' => 22, 'price' => 80000000, 'period_months' => 6,
            'exam_credits_per_cycle' => 10000, 'ai_credits_per_cycle' => 400, 'max_students_per_exam' => 2000, 'storage_limit_gb' => 1000,
            'overage_price' => 9000, 'setup_fee' => null,
        ],
        'ONPREM' => self::BASE + [
            'display_name' => 'Tại chỗ', 'tier' => 'onprem', 'sort_order' => 30, 'price' => 70000000, 'period_months' => 12,
            'exam_credits_per_cycle' => 1000000, 'ai_credits_per_cycle' => 1000, 'max_students_per_exam' => 5000, 'storage_limit_gb' => 2000,
            'overage_price' => null, 'setup_fee' => 30000000,
        ],
    ];

    public const TIERS = ['pilot', 'class', 'semester', 'onprem'];
}
