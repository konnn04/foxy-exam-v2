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

    public function test_multi_monitor_and_always_on_top_default_on_and_can_be_turned_off(): void
    {
        $c = MonitoringConfig::normalize([]);
        $this->assertTrue($c['allow_multi_monitor']);
        $this->assertTrue($c['always_on_top']);

        $c = MonitoringConfig::fromRequest([], ['allow_multi_monitor' => false, 'always_on_top' => false]);
        $this->assertFalse($c['allow_multi_monitor']);
        $this->assertFalse($c['always_on_top']);
    }

    public function test_audio_is_recorded_only_with_the_microphone_and_can_be_turned_off(): void
    {
        $this->assertFalse(MonitoringConfig::normalize([])['record_audio']);
        $this->assertTrue(MonitoringConfig::normalize(['require_mic' => true])['record_audio']);
        $this->assertFalse(MonitoringConfig::fromRequest(['require_mic' => true], ['record_audio' => false])['record_audio']);
    }
}
