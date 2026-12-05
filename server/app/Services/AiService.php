<?php

namespace App\Services;

use App\Models\Exam;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Throwable;

class AiService
{
    /**
     * Biến phục vụ giả lập trạng thái cho Unit / Feature Test.
     * @var bool|null
     */
    protected static ?bool $fakeStatus = null;

    /**
     * Giả lập trạng thái của AI Service trong môi trường kiểm thử.
     */
    public static function fakeAvailable(?bool $isAvailable): void
    {
        static::$fakeStatus = $isAvailable;
    }

    /**
     * Đặt lại trạng thái giả lập.
     */
    public static function resetFake(): void
    {
        static::$fakeStatus = null;
    }

    /**
     * Kiểm tra xem AI Worker có đang hoạt động và phản hồi hay không.
     */
    public static function isAvailable(): bool
    {
        // 1. Kiểm tra trạng thái fake nếu đang chạy test
        if (static::$fakeStatus !== null) {
            return static::$fakeStatus;
        }

        // 2. Nếu đang chạy test suite mặc định và chưa set AI_WORKER_URL, cho phép pass để không phá vỡ các test cũ
        if (app()->environment('testing') && static::endpoints() === []) {
            return true;
        }

        return static::getStatus() === 'ONLINE';
    }

    /** Does one service answer a ping right now? "face" | "objects"; false when it is not configured. */
    public static function serviceOnline(string $which): bool
    {
        if (static::$fakeStatus !== null) {
            return static::$fakeStatus;
        }
        $base = rtrim((string) config(['face' => 'services.ai_face.url', 'objects' => 'services.ai_objects.url', 'agent' => 'services.ai_agent.url'][$which]), '/');
        if ($base === '' && $which === 'agent') {
            return true; // no agent configured: nothing to wait for
        }
        if ($base === '') {
            // the legacy single worker serves both; a test environment with nothing configured behaves as online
            $legacy = rtrim((string) config('services.ai_worker.url'), '/');
            if ($legacy === '') {
                return app()->environment('testing');
            }
            $base = $legacy;
        }
        $key = "foxy_ai_ping_{$which}";
        $cached = Cache::get($key);
        if ($cached !== null) {
            return $cached;
        }
        try {
            $ok = Http::timeout((float) config('services.ai_worker.timeout', 2.0))->get("{$base}/health")->successful();
        } catch (Throwable) {
            $ok = false;
        }
        Cache::put($key, $ok, now()->addSeconds($ok ? 10 : 5));

        return $ok;
    }

    /** Base URLs of the configured AI services (the legacy single AI_WORKER_URL counts when the new ones are empty). */
    public static function endpoints(): array
    {
        $list = array_values(array_filter([
            rtrim((string) config('services.ai_face.url'), '/'),
            rtrim((string) config('services.ai_objects.url'), '/'),
            rtrim((string) config('services.ai_agent.url'), '/'),
        ]));

        return $list ?: array_values(array_filter([rtrim((string) config('services.ai_worker.url'), '/')]));
    }

    private static function call(string $service, string $path, array $files, array $query = []): ?array
    {
        $base = rtrim((string) config("services.{$service}.url"), '/');
        if ($base === '') {
            return null;
        }
        try {
            $req = Http::timeout((float) config('services.ai_worker.timeout', 2.0) + 6)
                ->withHeaders(array_filter(['X-AI-Token' => (string) config("services.{$service}.token")]));
            foreach ($files as $name => $bytes) {
                $req = $req->attach($name, $bytes, "{$name}.jpg");
            }
            $res = $req->post($base . $path . ($query ? '?' . http_build_query($query) : ''));

            return $res->successful() ? $res->json() : null;
        } catch (Throwable) {
            return null;
        }
    }

    /** @return array{count:int}|null */
    public static function faces(string $frame): ?array
    {
        return static::call('ai_face', '/v1/faces', ['frame' => $frame]);
    }

    /** Embedding of the largest face. @return array{count:int,score:?float,embedding:?list<float>}|null */
    public static function embed(string $frame): ?array
    {
        return static::call('ai_face', '/v1/embed', ['frame' => $frame]);
    }

    /** @return array{match:?bool,similarity:?float,reason:?string,threshold:float}|null */
    public static function verify(string $reference, string $frame): ?array
    {
        return static::call('ai_face', '/v1/verify', ['reference' => $reference, 'frame' => $frame]);
    }

    /** @return array{objects:array,prohibited:string[]}|null */
    public static function detectObjects(string $frame, float $minScore = 0.5): ?array
    {
        return static::call('ai_objects', '/v1/detect', ['frame' => $frame], ['min_score' => $minScore]);
    }

    /** The object service's /health (device, loaded / available models); null when it is not configured or not answering. */
    public static function objectHealth(): ?array
    {
        $base = rtrim((string) config('services.ai_objects.url'), '/');
        if ($base === '') {
            return null;
        }
        try {
            $res = Http::timeout((float) config('services.ai_worker.timeout', 2.0))->get("{$base}/health");

            return $res->successful() && is_array($res->json()) ? $res->json() : null;
        } catch (Throwable) {
            return null;
        }
    }

    /** Makes `model` the object service's default and loads it now, after the response (weights may download first). */
    public static function warmObjectModel(string $model): void
    {
        $base = rtrim((string) config('services.ai_objects.url'), '/');
        if ($base === '') {
            return;
        }
        \Illuminate\Support\defer(function () use ($base, $model) {
            try {
                Http::connectTimeout(2)->timeout(120)->acceptJson()
                    ->withHeaders(array_filter(['X-AI-Token' => (string) config('services.ai_objects.token')]))
                    ->post($base . '/v1/model', ['model' => $model, 'preload' => true]);
            } catch (Throwable $e) {
                \Illuminate\Support\Facades\Log::warning('object model warm-up failed', ['model' => $model, 'error' => $e->getMessage()]);
            }
        });
    }

    /**
     * Lấy chuỗi trạng thái chi tiết của máy chủ AI ('ONLINE', 'OFFLINE', 'UNCONFIGURED').
     */
    public static function getStatus(): string
    {
        if (static::$fakeStatus !== null) {
            return static::$fakeStatus ? 'ONLINE' : 'OFFLINE';
        }

        if (app()->environment('testing') && static::endpoints() === []) {
            return 'ONLINE';
        }

        $endpoints = static::endpoints();

        if ($endpoints === []) {
            return 'UNCONFIGURED';
        }

        // Đọc cache ngắn hạn (10s) để tránh spam kết nối tới laptop / tunnel
        $cacheKey = 'foxy_ai_worker_health_status';
        $cachedStatus = Cache::get($cacheKey);
        if ($cachedStatus !== null) {
            return $cachedStatus;
        }

        $timeout = (float) config('services.ai_worker.timeout', 2.0);

        try {
            // every configured service must answer: a face service without the object service is not "online"
            $all = true;
            foreach ($endpoints as $endpoint) {
                $all = $all && Http::timeout($timeout)->get("{$endpoint}/health")->successful();
            }
            if ($all) {
                Cache::put($cacheKey, 'ONLINE', now()->addSeconds(10));
                return 'ONLINE';
            }
        } catch (Throwable) {
            // Không kết nối được tới laptop / tunnel
        }

        Cache::put($cacheKey, 'OFFLINE', now()->addSeconds(5));
        return 'OFFLINE';
    }

    /**
     * Kiểm tra điều kiện tiên quyết về AI cho một kỳ thi cụ thể.
     * 
     * @return array{required: bool, available: bool, status: string, message: string}
     */
    /**
     * Tells the supervisor agent to join the candidate's exam room (and phone room) right away instead of waiting
     * for its periodic room scan. Runs after the response is sent; a missing or slow agent never delays a candidate.
     */
    public static function wakeAgent(\App\Models\ExamAttempt $attempt, Exam $exam): void
    {
        $cfg = $exam->monitoring_config ?? [];
        $base = rtrim((string) config('services.ai_agent.url'), '/');
        if ($base === '' || !(!empty($cfg['ai_identity']) || !empty($cfg['ai_objects']) || !empty($cfg['extra_camera_objects']))) {
            return;
        }
        $payload = [
            'exam_id' => $exam->id,
            'user_id' => $attempt->user_id,
            'attempt_id' => $attempt->id,
            'phone' => ($cfg['extra_camera'] ?? 'off') !== 'off',
        ];
        \Illuminate\Support\defer(function () use ($base, $payload) {
            try {
                Http::connectTimeout(2)->timeout(3)->acceptJson()
                    ->withHeaders(array_filter(['X-AI-Token' => (string) config('services.ai_agent.token')]))
                    ->post($base . '/v1/watch', $payload);
            } catch (\Throwable $e) {
                \Illuminate\Support\Facades\Log::warning('AI agent wake-up failed', ['error' => $e->getMessage()]);
            }
        });
    }

    public static function checkExamRequirement(Exam $exam): array
    {
        // AI_ENFORCE=false: the AI worker is not deployed (yet) - never block candidates because of it
        if (!config('services.ai_worker.enforce', true)) {
            return [
                'required' => false,
                'available' => true,
                'status' => 'DISABLED',
                'message' => __('api.ai.disabled'),
            ];
        }

        $cfg = $exam->monitoring_config ?? [];
        // the camera and MediaPipe run on the candidate's machine; only identity and prohibited objects need a service
        $needFace = !empty($cfg['ai_identity']);
        $needObjects = !empty($cfg['ai_objects']) || !empty($cfg['extra_camera_objects']);

        if (!$needFace && !$needObjects) {
            return [
                'required' => false,
                'available' => true,
                'status' => 'NOT_REQUIRED',
                'message' => __('api.ai.not_required'),
            ];
        }

        // the agent does the actual per-second analysis, so it must be up whenever a service is needed
        $isAvailable = (!$needFace || static::serviceOnline('face')) && (!$needObjects || static::serviceOnline('objects')) && static::serviceOnline('agent');
        $status = $isAvailable ? 'ONLINE' : 'OFFLINE';

        if ($isAvailable) {
            return [
                'required' => true,
                'available' => true,
                'status' => $status,
                'message' => __('api.ai.online'),
            ];
        }

        return [
            'required' => true,
            'available' => false,
            'status' => $status,
            'message' => __('api.ai.offline'),
        ];
    }
}
