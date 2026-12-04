<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** Append-only ledger line. */
class CreditTransaction extends Model
{
    public const UPDATED_AT = null;

    protected $fillable = ['organization_id', 'kind', 'delta', 'balance_after', 'reason', 'ref', 'note', 'actor_id', 'idempotency_key'];

    protected $casts = ['delta' => 'integer', 'balance_after' => 'integer'];

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }

    public function actor(): BelongsTo
    {
        return $this->belongsTo(User::class, 'actor_id');
    }
}
