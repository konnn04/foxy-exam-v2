<?php

namespace App\Support;

/**
 * Platform-wide tuning of the supervisor agent's analysis and of the exam app's camera / screen quality
 * (system_settings `ai.tuning`). The agent reads it through GET /api/internal/v1/agent/config, FoxyClient through
 * the `media` block of the exam detail and of the realtime session. See docs/SYSTEM_GUIDE.md §16.7.
 */
final class AiTuning
{
    public const KEY = 'ai.tuning';

    /** Object models of ai/object-service (app/registry.py). YOLO needs the optional ultralytics build (AGPL-3.0). */
    public const OBJECT_MODELS = [
        'ssdlite320_mobilenet_v3_large' => ['label' => 'SSDLite320 MobileNetV3', 'family' => 'torchvision', 'licence' => 'BSD-3-Clause', 'note' => 'Nhanh nhất, kém chính xác nhất (mặc định)'],
        'fasterrcnn_mobilenet_v3_large_fpn' => ['label' => 'Faster R-CNN MobileNetV3 FPN', 'family' => 'torchvision', 'licence' => 'BSD-3-Clause', 'note' => 'Nhanh, bắt vật nhỏ tốt hơn'],
        'retinanet_resnet50_fpn_v2' => ['label' => 'RetinaNet ResNet50 FPN v2', 'family' => 'torchvision', 'licence' => 'BSD-3-Clause', 'note' => 'Chính xác, chậm trên CPU'],
        'fasterrcnn_resnet50_fpn_v2' => ['label' => 'Faster R-CNN ResNet50 FPN v2', 'family' => 'torchvision', 'licence' => 'BSD-3-Clause', 'note' => 'Chính xác nhất, cần GPU'],
        'yolov8n' => ['label' => 'YOLOv8n', 'family' => 'yolo', 'licence' => 'AGPL-3.0', 'note' => 'Rất nhanh'],
        'yolov8s' => ['label' => 'YOLOv8s', 'family' => 'yolo', 'licence' => 'AGPL-3.0', 'note' => 'Nhanh'],
        'yolov8m' => ['label' => 'YOLOv8m', 'family' => 'yolo', 'licence' => 'AGPL-3.0', 'note' => 'Chính xác'],
        'yolo11n' => ['label' => 'YOLO11n', 'family' => 'yolo', 'licence' => 'AGPL-3.0', 'note' => 'Rất nhanh'],
        'yolo11s' => ['label' => 'YOLO11s', 'family' => 'yolo', 'licence' => 'AGPL-3.0', 'note' => 'Nhanh'],
        'yolo11m' => ['label' => 'YOLO11m', 'family' => 'yolo', 'licence' => 'AGPL-3.0', 'note' => 'Chính xác'],
    ];

    public const CAMERA_RESOLUTIONS = ['640x360', '960x540', '1280x720'];
    public const SCREEN_RESOLUTIONS = ['1280x720', '1600x900', '1920x1080'];

    public const DEFAULTS = [
        'agent' => [
            'face_fps' => 0.5,
            'object_fps' => 1.0,
            'phone_fps' => 1.0,
            'screen_fps' => 0.2,
            'object_min_score' => 0.5,
            'face_match_threshold' => 0.35,
            'object_model' => 'ssdlite320_mobilenet_v3_large',
            'device_window' => 3,
            'device_need' => 2,
            'device_cooldown' => 60,
            'face_window' => 5,
            'face_need' => 3,
            'face_cooldown' => 120,
            'people_window' => 3,
            'people_need' => 2,
            'people_cooldown' => 60,
        ],
        'media' => [
            'camera_resolution' => '1280x720',
            'camera_fps' => 15,
            'camera_bitrate_kbps' => 900,
            'screen_resolution' => '1280x720',
            'screen_fps' => 5,
            'screen_bitrate_kbps' => 600,
            'simulcast' => false,
        ],
    ];

    /** Validation of the admin form ({agent: {...}, media: {...}}). */
    public static function rules(): array
    {
        $fps = ['required', 'numeric', 'between:0.2,5'];
        $window = ['required', 'integer', 'between:1,20'];
        $cooldown = ['required', 'integer', 'between:10,3600'];

        return [
            'agent' => ['required', 'array'],
            'agent.face_fps' => $fps,
            'agent.object_fps' => $fps,
            'agent.phone_fps' => $fps,
            'agent.screen_fps' => ['required', 'numeric', 'between:0.05,2'],
            'agent.object_min_score' => ['required', 'numeric', 'between:0.2,0.95'],
            'agent.face_match_threshold' => ['required', 'numeric', 'between:0.1,0.9'],
            'agent.object_model' => ['required', 'string', 'in:' . implode(',', array_keys(self::OBJECT_MODELS))],
            'agent.device_window' => $window,
            'agent.device_need' => [...$window, 'lte:agent.device_window'],
            'agent.device_cooldown' => $cooldown,
            'agent.face_window' => $window,
            'agent.face_need' => [...$window, 'lte:agent.face_window'],
            'agent.face_cooldown' => $cooldown,
            'agent.people_window' => $window,
            'agent.people_need' => [...$window, 'lte:agent.people_window'],
            'agent.people_cooldown' => $cooldown,
            'media' => ['required', 'array'],
            'media.camera_resolution' => ['required', 'in:' . implode(',', self::CAMERA_RESOLUTIONS)],
            'media.camera_fps' => ['required', 'integer', 'between:5,30'],
            'media.camera_bitrate_kbps' => ['required', 'integer', 'between:150,2500'],
            'media.screen_resolution' => ['required', 'in:' . implode(',', self::SCREEN_RESOLUTIONS)],
            'media.screen_fps' => ['required', 'integer', 'between:1,15'],
            'media.screen_bitrate_kbps' => ['required', 'integer', 'between:150,3000'],
            'media.simulcast' => ['required', 'boolean'],
        ];
    }

    /** Stored values over the defaults, each cast to the default's type; unknown keys are dropped. */
    private static function section(string $name): array
    {
        $stored = SystemSetting::get(self::KEY, []);
        $stored = is_array($stored) && is_array($stored[$name] ?? null) ? $stored[$name] : [];
        $out = [];
        foreach (self::DEFAULTS[$name] as $k => $default) {
            $v = $stored[$k] ?? $default;
            $out[$k] = match (true) {
                is_bool($default) => (bool) $v,
                is_int($default) => (int) $v,
                is_float($default) => (float) $v,
                default => (string) $v,
            };
        }

        return $out;
    }

    public static function agent(): array
    {
        return self::section('agent');
    }

    public static function media(): array
    {
        return self::section('media');
    }

    public static function save(array $agent, array $media): void
    {
        SystemSetting::put(self::KEY, [
            'agent' => array_intersect_key($agent, self::DEFAULTS['agent']),
            'media' => array_intersect_key($media, self::DEFAULTS['media']),
        ]);
    }

    /** What the exam app applies to getUserMedia / getDisplayMedia and to its LiveKit publications. */
    public static function clientMedia(): array
    {
        $m = self::media();
        [$cw, $ch] = array_map('intval', explode('x', $m['camera_resolution']));
        [$sw, $sh] = array_map('intval', explode('x', $m['screen_resolution']));

        return [
            'camera' => ['width' => $cw, 'height' => $ch, 'fps' => $m['camera_fps'], 'max_bitrate' => $m['camera_bitrate_kbps'] * 1000, 'content_hint' => 'detail', 'degradation' => 'balanced'],
            'screen' => ['width' => $sw, 'height' => $sh, 'fps' => $m['screen_fps'], 'max_bitrate' => $m['screen_bitrate_kbps'] * 1000, 'content_hint' => 'detail', 'degradation' => 'maintain-resolution'],
            'simulcast' => $m['simulcast'],
        ];
    }
}
