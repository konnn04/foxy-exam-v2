<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** Balances of one organization. Changed only through App\Services\CreditService. */
class OrganizationCredit extends Model
{
    protected $fillable = [
        'organization_id', 'exam_credits', 'ai_credits', 'exam_overage', 'exam_allowance', 'ai_allowance',
        'cycle_key', 'renews_at', 'last_topup_at', 'allow_system_ai', 'notices',
    ];

    protected $casts = [
        'exam_credits' => 'integer',
        'exam_overage' => 'integer',
        'ai_credits' => 'integer',
        'exam_allowance' => 'integer',
        'ai_allowance' => 'integer',
        'renews_at' => 'datetime',
        'last_topup_at' => 'datetime',
        'allow_system_ai' => 'boolean',
        'notices' => 'array',
    ];

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }
}
