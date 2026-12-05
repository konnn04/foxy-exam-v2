<?php

namespace App\Http\Controllers\Api\Internal;

use App\Http\Controllers\Controller;
use App\Models\ExamAttempt;
use App\Services\Realtime;
use App\Support\AiTuning;
use App\Support\FaceReference;
use App\Support\MonitoringConfig;
use App\Support\ProhibitedObjects;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * What the supervisor agent (ai/supervisor-agent) needs to know about an attempt: is it still running, which AI checks
 * the exam asks for, and the student's reference face. It writes violations through the normal bulk endpoint, and
 * reports here when a prohibited object comes into view or leaves it (the candidate's paper is locked meanwhile).
 * HMAC-signed like every internal call.
 */
class AgentController extends Controller
{
    private function describe(ExamAttempt $a): array
    {
        $cfg = $a->exam->monitoring_config ?? [];
        $phone = ($cfg['extra_camera'] ?? 'off') !== 'off';

        return [
            'attempt_id' => $a->id,
            'exam_id' => $a->exam_id,
            'user_id' => $a->user_id,
            'org_id' => (int) $a->exam->organization_id,
            'running' => $a->status === 'IN_PROGRESS' && $a->voided_at === null,
            'config' => [
                'ai_objects' => !empty($cfg['ai_face_check']) && !empty($cfg['ai_objects']),
                'ai_identity' => !empty($cfg['ai_face_check']) && !empty($cfg['ai_identity']),
                'extra_camera_objects' => $phone && !empty($cfg['extra_camera_objects']),
                'prohibited_labels' => ProhibitedObjects::clean($cfg['prohibited_labels'] ?? []),
                'ai_object_lock' => MonitoringConfig::objectLockOn($cfg),
                // another person is looked for on every camera, whatever else the exam watches
                'people_camera' => !empty($cfg['ai_face_check']),
                'people_phone' => $phone,
            ],
            'has_reference' => FaceReference::has($a->user),
        ];
    }

    /** The analysis settings tuned at /admin/platform/ai-tuning; the agent polls this about once a minute. */
    public function config(): JsonResponse
    {
        return response()->json(AiTuning::agent());
    }

    public function attempt(int $id): JsonResponse
    {
        $a = ExamAttempt::with(['exam', 'user'])->find($id);

        return $a ? response()->json($this->describe($a)) : response()->json(['message' => 'unknown attempt'], 404);
    }

    /** The phone room is named after (student, exam): find the attempt it belongs to. */
    public function lookup(Request $request): JsonResponse
    {
        $a = ExamAttempt::with(['exam', 'user'])
            ->where('user_id', (int) $request->query('user'))->where('exam_id', (int) $request->query('exam'))
            ->where('status', 'IN_PROGRESS')->orderByDesc('id')->first();

        return $a ? response()->json($this->describe($a)) : response()->json(['message' => 'no running attempt'], 404);
    }

    public function faceReference(int $id)
    {
        $a = ExamAttempt::with('user')->find($id);
        $bytes = $a ? FaceReference::bytes($a->user) : null;

        return $bytes === null ? response()->json(['message' => 'no reference'], 404) : response($bytes, 200, ['Content-Type' => 'image/jpeg']);
    }

    /** Unit-length embeddings of every image of a phone enrolment; 404 when there are none (the agent then embeds the single reference). */
    public function faceEmbeddings(int $id): JsonResponse
    {
        $a = ExamAttempt::with('user')->find($id);
        $list = $a && FaceReference::has($a->user) ? FaceReference::embeddings($a->user) : [];

        return $list === [] ? response()->json(['message' => 'no embeddings'], 404) : response()->json(['embeddings' => $list, 'count' => count($list)]);
    }

    /**
     * POST /agent/attempts/{id}/object-lock {locked, source: camera|phone, labels}: the agent saw a prohibited object
     * appear (locked, re-sent every ~15 s while it stays) or disappear. The candidate gets AI_LOCK / AI_UNLOCK, and the
     * lock is kept in device_info.ai_lock per source for the proctor pages. No violation here: the agent reports
     * PROHIBITED_DEVICE on its own.
     */
    public function objectLock(Request $request, int $id): JsonResponse
    {
        $v = $request->validate([
            'locked' => ['required', 'boolean'],
            'source' => ['required', 'in:camera,phone'],
            'labels' => ['nullable', 'array', 'max:10'],
            'labels.*' => ['string', 'max:40'],
        ]);
        $locked = (bool) $v['locked'];
        $source = $v['source'];
        $labels = array_values(array_unique(array_filter((array) ($v['labels'] ?? []), fn ($l) => is_string($l) && $l !== '')));
        if ($locked && $labels === []) {
            return response()->json(['message' => 'labels are required to lock'], 422);
        }

        $result = DB::transaction(function () use ($id, $locked, $source, $labels) {
            $a = ExamAttempt::with('exam')->lockForUpdate()->find($id);
            if (!$a) {
                return null;
            }
            $dev = is_array($a->device_info) ? $a->device_info : [];
            $locks = is_array($dev['ai_lock'] ?? null) ? $dev['ai_lock'] : [];
            $running = $a->status === 'IN_PROGRESS' && $a->voided_at === null;
            $on = $running && MonitoringConfig::objectLockOn($a->exam?->monitoring_config);

            $next = $locks;
            if ($locked && $on) {
                $next[$source] = ['labels' => $labels, 'since' => $locks[$source]['since'] ?? now()->toIso8601String()];
            } elseif (!$running) {
                $next = [];
            } elseif (!$locked) {
                unset($next[$source]);
            }
            if ($next !== $locks) {
                if ($next === []) {
                    unset($dev['ai_lock']);
                } else {
                    $dev['ai_lock'] = $next;
                }
                $a->device_info = $dev;
                $a->save();
            }

            return [$a, $running, $on];
        });
        if ($result === null) {
            return response()->json(['message' => 'unknown attempt'], 404);
        }
        [$attempt, $running, $on] = $result;
        if (!$running) {
            return response()->json(['ok' => false, 'error' => 'not_running'], 409);
        }
        if ($locked && !$on) {
            return response()->json(['ok' => true, 'sent' => false, 'reason' => 'option_off']);
        }

        $names = implode(', ', array_map(fn ($l) => mb_strtolower(ProhibitedObjects::LABELS[$l] ?? $l), $labels));
        $sent = app(Realtime::class)->signal($attempt, ['command' => array_filter([
            'id' => ($locked ? 'ailock-' : 'aiunlock-') . bin2hex(random_bytes(4)),
            'type' => $locked ? 'AI_LOCK' : 'AI_UNLOCK',
            'source' => $source,
            'labels' => $labels,
            'message' => $locked ? "Phát hiện vật bị cấm trong khung hình: {$names}. Hãy cất đi để tiếp tục làm bài." : null,
        ], fn ($x) => $x !== null && $x !== [])]);

        return response()->json(['ok' => true, 'sent' => $sent]);
    }
}
