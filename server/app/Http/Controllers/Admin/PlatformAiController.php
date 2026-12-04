<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Services\QuestionGenerator;
use App\Services\TenantContext;
use App\Support\Audit;
use App\Support\SystemAi;
use App\Support\SystemSetting;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Inertia\Inertia;
use RuntimeException;

/** /admin/platform/ai: the system AI provider and the credit prices. Super Admin in the platform context only. */
class PlatformAiController extends Controller
{
    public static function authorizePlatform(): array
    {
        abort_unless(Auth::user()?->role === 'SUPER_ADMIN' && app(TenantContext::class)->inPlatformContext(), 403, 'Chỉ Super Admin ở ngữ cảnh nền tảng mới dùng được trang này.');
        $u = Auth::user();

        return ['id' => $u->id, 'name' => $u->name, 'username' => $u->username, 'email' => $u->email, 'role' => $u->role];
    }

    public function show()
    {
        return Inertia::render('Admin/Platform/Ai', [
            'user' => self::authorizePlatform(),
            'teams' => [],
            'systemAi' => SystemAi::settings(),
            'providers' => collect(QuestionGenerator::PROVIDERS)->map(fn ($p, $k) => ['value' => $k, 'label' => $p['label'], 'model' => $p['model'], 'files' => $p['files']])->values(),
            'costs' => ['exam' => SystemAi::examCost(), 'ai' => SystemAi::aiCost()],
        ]);
    }

    public function update(Request $request)
    {
        self::authorizePlatform();
        $v = $request->validate([
            'provider' => ['required', 'in:' . implode(',', array_keys(QuestionGenerator::PROVIDERS))],
            'model' => ['nullable', 'string', 'max:80', 'regex:/^[A-Za-z0-9._\-\/:]+$/'],
            'api_key' => ['nullable', 'string', 'max:300'],
            'remove_key' => ['nullable', 'boolean'],
            'enabled' => ['required', 'boolean'],
            'exam_cost' => ['required', 'integer', 'min:0', 'max:1000'],
            'ai_cost' => ['required', 'integer', 'min:0', 'max:1000'],
        ]);
        SystemAi::save($v['provider'], $v['model'] ?? '', (bool) $v['enabled'], $v['api_key'] ?? null, !empty($v['remove_key']));
        SystemSetting::put('credits.exam_cost', (int) $v['exam_cost']);
        SystemSetting::put('credits.ai_cost', (int) $v['ai_cost']);
        Audit::record('platform.ai', 'Cập nhật AI hệ thống (' . QuestionGenerator::PROVIDERS[$v['provider']]['label'] . ($v['enabled'] ? ', bật' : ', tắt') . ')', null, null, [
            'key_changed' => !empty($v['api_key']) || !empty($v['remove_key']),
            'exam_cost' => (int) $v['exam_cost'],
            'ai_cost' => (int) $v['ai_cost'],
        ]);

        return back()->with('success', 'Đã lưu cấu hình AI hệ thống.');
    }

    /** Uses the saved settings even when switched off, so the key can be checked before it is opened to schools. */
    public function test(QuestionGenerator $gen)
    {
        self::authorizePlatform();
        $s = SystemAi::settings();
        $key = QuestionGenerator::decryptKey((SystemSetting::get('ai.system', [])['api_key'] ?? null));
        if (!$key) {
            return response()->json(['ok' => false, 'message' => 'Chưa nhập khoá API của AI hệ thống.'], 422);
        }
        try {
            $r = $gen->call(['provider' => $s['provider'], 'model' => $s['model'], 'key' => $key], ['count' => 1, 'kinds' => ['true_false'], 'difficulty' => 'EASY', 'language' => 'vi', 'points' => 1, 'instructions' => null], 'Hà Nội là thủ đô của Việt Nam.');

            return response()->json(['ok' => count($r['questions']) > 0, 'model' => $r['model']]);
        } catch (RuntimeException $e) {
            return response()->json(['ok' => false, 'message' => $e->getMessage()], 422);
        } catch (\Throwable $e) {
            report($e);

            return response()->json(['ok' => false, 'message' => 'Không kết nối được tới nhà cung cấp AI.'], 502);
        }
    }
}
