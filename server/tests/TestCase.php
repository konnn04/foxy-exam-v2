<?php

namespace Tests;

use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    /**
     * Pages render `@vite(...)` (resources/views/app.blade.php), which reads public/build/manifest.json. The backend
     * tests never build the frontend (CI runs them without Node), so Vite is replaced by Laravel's no-op version.
     * Production and `npm run dev` are untouched.
     */
    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutVite();
    }

    /**
     * Act as `$user` while the ACTIVE organization is a school (default HCMUS).
     * A Super Admin who has not switched into a school is in the ROOT/platform context,
     * where courses, exams and question banks do not exist (see EnforceContextScope).
     */
    protected function asSchoolAdmin(\App\Models\User $user, string $orgCode = 'HCMUS'): static
    {
        $org = \App\Models\Organization::where('code', $orgCode)->firstOrFail();

        return $this->actingAs($user)->withSession(['foxy_active_org_id' => $org->id]);
    }
}
