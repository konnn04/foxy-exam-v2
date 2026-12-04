<?php

namespace Tests\Unit;

use App\Support\MonitoringConfig;
use PHPUnit\Framework\TestCase;

class BannedAppsConfigTest extends TestCase
{
    public function test_the_exam_list_and_the_off_switch_are_kept(): void
    {
        $c = MonitoringConfig::fromRequest([], ['banned_apps' => ['OBS*', 'zalo.exe', 'zalo'], 'banned_apps_off' => true]);
        $this->assertSame(['obs*', 'zalo'], $c['banned_apps']);
        $this->assertTrue($c['banned_apps_off']);

        $this->assertFalse(MonitoringConfig::fromRequest([], ['banned_apps' => ['zalo']])['banned_apps_off']);
    }
}
