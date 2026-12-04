<?php

namespace Tests\Feature;

use App\Services\ClientReleaseService;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class ClientReleaseServiceTest extends TestCase
{
    private static function release(string $tag, string $published, array $extra = []): array
    {
        $v = ClientReleaseService::versionFromTag($tag) ?? '0.0.0';

        return $extra + [
            'tag_name' => $tag,
            'draft' => false,
            'prerelease' => false,
            'published_at' => $published,
            'body' => '',
            'assets' => [
                ['name' => "FoxyExam.Client_{$v}_x64-setup.exe", 'browser_download_url' => "https://example.test/{$tag}/setup.exe", 'size' => 13_000_000, 'digest' => 'sha256:' . str_repeat('a', 64)],
                ['name' => "FoxyExam.Client_{$v}_x64-setup.exe.sig", 'browser_download_url' => "https://example.test/{$tag}/setup.exe.sig", 'size' => 400],
                ['name' => "FoxyExam.Client_{$v}_x64_en-US.msi", 'browser_download_url' => "https://example.test/{$tag}/setup.msi", 'size' => 16_000_000],
                ['name' => 'latest.json', 'browser_download_url' => "https://example.test/{$tag}/latest.json", 'size' => 900],
            ],
        ];
    }

    public function test_tag_formats(): void
    {
        $this->assertSame('0.1.2', ClientReleaseService::versionFromTag('client-v0.1.2'));
        $this->assertSame('0.1.1', ClientReleaseService::versionFromTag('client-v0.1.1-d272de4'));
        $this->assertNull(ClientReleaseService::versionFromTag('server-v1.0.0'));
        $this->assertNull(ClientReleaseService::versionFromTag('client-vnext'));
    }

    public function test_picks_the_highest_semver_not_the_first_listed(): void
    {
        $picked = ClientReleaseService::pickLatest([
            self::release('client-v0.1.1-d272de4', '2026-12-03T00:00:00Z'),
            self::release('client-v0.1.10', '2026-12-01T00:00:00Z'),
            self::release('client-v0.1.9', '2026-12-02T00:00:00Z'),
            self::release('client-v0.2.0', '2026-12-04T00:00:00Z', ['draft' => true]),
            self::release('client-v0.3.0', '2026-12-04T00:00:00Z', ['prerelease' => true]),
            self::release('server-v9.0.0', '2026-12-04T00:00:00Z'),
        ]);

        $this->assertSame('client-v0.1.10', $picked['tag_name']);
    }

    public function test_old_rebuild_tags_still_work(): void
    {
        $picked = ClientReleaseService::pickLatest([
            self::release('client-v0.1.1', '2026-11-20T00:00:00Z'),
            self::release('client-v0.1.1-d272de4', '2026-11-25T00:00:00Z'),
            self::release('client-v0.1.0-dd48e9c', '2026-11-26T00:00:00Z'),
        ]);

        $this->assertSame('client-v0.1.1-d272de4', $picked['tag_name']);
    }

    public function test_get_latest_reads_github(): void
    {
        Cache::flush();
        Http::fake(['api.github.com/*' => Http::response([
            self::release('client-v0.1.1-d272de4', '2026-11-25T00:00:00Z'),
            self::release('client-v0.1.2', '2026-12-04T00:00:00Z'),
        ])]);

        $latest = ClientReleaseService::getLatest();

        $this->assertSame('v0.1.2', $latest['version']);
        $this->assertSame('client-v0.1.2', $latest['tag']);
        $this->assertSame('FoxyExam.Client_0.1.2_x64-setup.exe', $latest['exe_name']);
        $this->assertSame('FoxyExam.Client_0.1.2_x64_en-US.msi', $latest['msi_name']);
    }

    public function test_falls_back_when_github_has_no_client_release(): void
    {
        Cache::flush();
        Http::fake(['api.github.com/*' => Http::response([self::release('server-v1.0.0', '2026-12-04T00:00:00Z')])]);

        $this->assertSame('client-v0.1.0', ClientReleaseService::getLatest()['tag']);
    }
}
