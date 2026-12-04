<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** A person on the public About page (team or advisor), managed in /admin/site?tab=team. */
class TeamMember extends Model
{
    protected $fillable = ['name', 'role_vi', 'role_en', 'bio_vi', 'bio_en', 'badge_vi', 'badge_en', 'meta', 'photo_url', 'email', 'phone', 'github', 'linkedin', 'group', 'featured', 'sort_order', 'visible'];

    protected $casts = ['featured' => 'boolean', 'visible' => 'boolean', 'sort_order' => 'integer'];

    public function toPublic(): array
    {
        return [
            'id' => $this->id,
            'name' => $this->name,
            'role' => ['vi' => $this->role_vi, 'en' => $this->role_en ?: $this->role_vi],
            'bio' => ['vi' => (string) $this->bio_vi, 'en' => (string) ($this->bio_en ?: $this->bio_vi)],
            'badge' => ['vi' => (string) $this->badge_vi, 'en' => (string) ($this->badge_en ?: $this->badge_vi)],
            'meta' => $this->meta,
            'photo_url' => $this->photo_url,
            'email' => $this->email,
            'phone' => $this->phone,
            'github' => $this->github,
            'linkedin' => $this->linkedin,
            'group' => $this->group,
            'featured' => $this->featured,
        ];
    }
}
