<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Vite;
use Tests\TestCase;

/** Backend tests must not need `pnpm build`: CI runs PHPUnit on a checkout without public/build. */
class NoFrontendBuildTest extends TestCase
{
    use RefreshDatabase;

    public function test_pages_render_without_a_vite_manifest(): void
    {
        $this->seed();
        // point Vite at a build that cannot exist: rendering must still work under the test base class
        Vite::useBuildDirectory('no-build-' . bin2hex(random_bytes(4)));
        Vite::useHotFile(storage_path('framework/testing/no-hot-file'));

        foreach (['/', '/pricing', '/features', '/login'] as $url) {
            $this->get($url)->assertOk();
        }
    }
}
