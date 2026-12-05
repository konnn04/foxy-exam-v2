<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Services\AiService;
use App\Support\AiTuning;
use App\Support\Audit;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;

/** /admin/platform/ai-tuning: the supervisor agent's analysis and the exam app's media quality. Super Admin in the platform context only. */
class PlatformAiTuningController extends Controller
{
    public function show()
    {
        $health = AiService::objectHealth();

        return Inertia::render('Admin/Platform/AiTuning', [
            'user' => PlatformAiController::authorizePlatform(),
            'teams' => [],
            'agent' => AiTuning::agent(),
            'media' => AiTuning::media(),
            'defaults' => AiTuning::DEFAULTS,
            'models' => collect(AiTuning::OBJECT_MODELS)->map(fn ($m, $k) => ['value' => $k] + $m)->values(),
            'cameraResolutions' => AiTuning::CAMERA_RESOLUTIONS,
            'screenResolutions' => AiTuning::SCREEN_RESOLUTIONS,
            'objectService' => $health === null ? null : [
                'device' => $health['device'] ?? null,
                'default' => $health['models']['default'] ?? null,
                'loaded' => array_values($health['models']['loaded'] ?? []),
                // an older service without the registry only runs SSDLite
                'available' => array_values($health['models']['available'] ?? ['ssdlite320_mobilenet_v3_large']),
            ],
        ]);
    }

    public function update(Request $request)
    {
        PlatformAiController::authorizePlatform();
        $v = $request->validate(AiTuning::rules());
        $health = AiService::objectHealth();
        $available = $health['models']['available'] ?? null;
        if (is_array($available) && !in_array($v['agent']['object_model'], $available, true)) {
            throw ValidationException::withMessages(['agent.object_model' => 'Dịch vụ vật thể chưa cài mô hình này (YOLO cần bản dựng có ultralytics).']);
        }

        $before = AiTuning::agent();
        AiTuning::save($v['agent'], $v['media']);
        $agent = AiTuning::agent();
        if ($agent['object_model'] !== $before['object_model']) {
            AiService::warmObjectModel($agent['object_model']);
        }
        Audit::record('platform.ai_tuning', 'Cập nhật cấu hình AI & media', null, null, ['agent' => $agent, 'media' => AiTuning::media()]);

        return back()->with('success', 'Đã lưu cấu hình AI & media. Agent áp dụng trong khoảng 1 phút, ứng dụng thi áp dụng từ lượt vào thi tiếp theo.');
    }
}
