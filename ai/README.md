# FoxyExam AI services

Three small services, **not part of `docker.compose.server.yml`**: run them on any machine that can reach the
core (a laptop or GPU box behind a tunnel works). The core calls them only through `App\Services\AiService`
(`AI_FACE_URL`, `AI_OBJECT_URL`, `AI_TOKEN`); when they are absent exams still run, the on-device MediaPipe
checks keep working and `AI_ENFORCE=false` lets exams that ask for face monitoring start.

| Service | Port | Model | Endpoints |
|---|---|---|---|
| `face-service` | 8090 | insightface `buffalo_s` (ArcFace embeddings, CPU) | `GET /health`, `POST /v1/faces`, `POST /v1/verify` |
| `object-service` | 8091 | a registry of COCO detectors, SSDLite320 MobileNetV3 by default (see [Object models](#object-models)) | `GET /health`, `POST /v1/detect?min_score=0.5&model=…`, `POST /v1/model` |
| `supervisor-agent` | 8099 | LiveKit Python SDK, runs the two above on live video | `GET /health`, `POST /webhook` |

Measured on CPU after warm-up: face ≈ 35 ms, objects ≈ 80 ms per frame. The first request downloads the weights
(`~/.insightface`, `~/.cache/torch`; the Dockerfiles point them at `/models`, mount a volume to keep them).

All writes need the header `X-AI-Token` equal to `AI_TOKEN` when that variable is set.

## Contract

```
POST /v1/faces    multipart: frame            -> {count, faces:[{bbox, score}]}
POST /v1/embed    multipart: frame            -> {count, score, embedding}   (largest face)
POST /v1/verify   multipart: reference, frame -> {match, similarity, threshold, reference_faces, frame_faces, reason}
                  reason (when match is null): no_face_in_reference | no_face_in_frame | multiple_faces_in_frame
POST /v1/detect   multipart: frame, ?min_score, ?model -> {objects:[{label, score, bbox}], prohibited:[label]}
                  422 when `model` is unknown or not installed in this image
POST /v1/model    json {model, preload=true}  -> {ok, models}   (the default model for requests without `model`)
GET  /health      objects: {..., device, models:{default, loaded:[], available:[], max_loaded, all:[{name, family, licence, note}]}}
```

Environment: `AI_TOKEN`, `FACE_MODEL` (default `buffalo_s`), `FACE_MATCH_THRESHOLD` (cosine, default `0.35`),
`PROHIBITED_LABELS` (default `cell phone,laptop,book,remote,tv`).

## How the exam uses them: the supervisor agent

`supervisor-agent` (port 8099) is the piece that runs the two services **in real time**. It joins LiveKit as a hidden
participant, subscribes to the candidates' camera tracks (and the screen share, only to keep its latest frame as
evidence) and to each phone's private room. Frames never leave the server side: nothing is sent by the client.

Each check has its own rate (defaults: identity 0.5 fps, objects 1 fps, phone camera 1 fps, screen snapshot 0.2 fps).
The candidate camera is sampled at the faster of identity / objects, and each frame runs only the checks that are due.

```
LiveKit  --webhook (room_started / participant_joined / track_published)-->  agent  (+ reconcile with ListRooms every 30 s)
agent    --1 fps frame-->  object-service  (/v1/detect)      face-service (/v1/embed)
agent    --signed-->  core  GET /api/internal/v1/agent/attempts/{id}  (running? which checks? has a reference face?)
agent    --signed-->  record  POST /internal/v1/evidence     (the frame as evidence)
agent    --signed-->  core  POST /api/internal/v1/events/bulk (the violation, with evidence_id)
```

Rules (`agent/rules.py`):

| Check | Source | Fires when | Quiet afterwards |
|---|---|---|---|
| `PROHIBITED_DEVICE` | candidate camera (`ai_objects`) and phone camera (`extra_camera_objects`) | the same prohibited label is seen in 2 of the last 3 analysed frames | 60 s per label |
| `FACE_MISMATCH` | candidate camera (`ai_identity`) | the face differs from the enrolled photo (cosine < 0.35) in 3 of the last 5 single-face frames | 120 s |
| `MULTIPLE_PEOPLE` | phone camera | more than one person in 2 of the last 3 frames | 60 s |

The windows (N of M), cooldowns, thresholds, rates and object model are the defaults of the root admin's
**Cấu hình AI & media** page (below); "frames" are analysed frames, so 3 frames at 0.5 fps span 6 s.

Paper lock (`ai_object_lock`, on by default with an object check): besides the violation, the agent tracks whether a
prohibited object is in view per source (`rules.Presence`): it enters "present" on 2 of 3 frames, leaves on 3 empty frames
in a row (or 5 s since the last sighting), and drops the lock when the camera sends nothing for 10 s. Each change, and a
refresh every 15 s while it stays, goes to the core as a signed `POST /api/internal/v1/agent/attempts/{id}/object-lock
{locked, labels, source}`; the core sends `AI_LOCK` / `AI_UNLOCK` to the app, which covers the paper (clock running) and
unlocks by itself after 45 s without a refresh.

The enrolled photo comes from the core (`has_reference`); students without one are not judged, and the lobby makes them
enrol first. Findings are estimates, so they wait for a proctor like every AI violation.

Environment: `LIVEKIT_URL` (as the agent reaches it, `ws://livekit:7880`), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`,
`CORE_URL`, `RT_INTERNAL_SECRET`, `RECORD_URL` (internal), `AI_FACE_URL`, `AI_OBJECT_URL`, `AI_TOKEN`; fallbacks used
until the core answers: `AGENT_FPS` (objects), `AGENT_FACE_FPS`, `AGENT_PHONE_FPS`, `AGENT_SCREEN_FPS`,
`OBJECT_MIN_SCORE`, `FACE_MATCH_THRESHOLD`, `OBJECT_MODEL`; `AGENT_CONFIG_SECONDS` (60) is the refresh period.
Add the agent to LiveKit's webhook list next to the record service (`webhook.urls: [..., "https://<agent>/webhook"]`)
and set `AI_AGENT_URL` in the core so exams that need AI wait for the agent's `/health`.

### Tuning without redeploying

`/admin/platform/ai-tuning` (root admin, platform context, audited as `platform.ai_tuning`) stores everything in
`system_settings` key `ai.tuning`:

- **agent**: per-check rates, object min score, face match threshold (cosine, the agent's own; the face service's
  `FACE_MATCH_THRESHOLD` only serves `/v1/verify`), N-of-M windows and cooldowns of `PROHIBITED_DEVICE`, `FACE_MISMATCH`,
  `MULTIPLE_PEOPLE`, and the object model. The agent reads them from the signed `GET /api/internal/v1/agent/config` at
  start and every 60 s; when the core is unreachable it keeps the last good answer (the env values until the first one).
  It sends `min_score` and `model` with every `/v1/detect`; a model the service refuses (422) is dropped and the
  service's default is used. Saving a new model also asks the object service to load it (`POST /v1/model`).
- **media**: the exam app's camera (resolution, fps, max bitrate), screen share (resolution cap, fps, max bitrate) and
  simulcast. FoxyClient gets them as `media` in `GET /student/exams/{id}` and `POST /student/realtime/session`, applies
  them to `getUserMedia` / `getDisplayMedia` (contentHint `detail` for both) and to the LiveKit publication
  (`maxBitrate`, `maxFramerate`, degradation `balanced` for the camera, `maintain-resolution` for the screen), and
  derives the violation-clip profile from them. Defaults: camera 1280×720 @ 15 fps ≤ 900 kbps, screen ≤ 1280×720 @ 5 fps
  ≤ 600 kbps, no simulcast.

## Object models

| Model | Family | Licence | Notes |
|---|---|---|---|
| `ssdlite320_mobilenet_v3_large` | torchvision | BSD-3-Clause | default, fastest on CPU, misses small objects |
| `fasterrcnn_mobilenet_v3_large_fpn` | torchvision | BSD-3-Clause | fast, better on small objects |
| `retinanet_resnet50_fpn_v2` | torchvision | BSD-3-Clause | accurate, slow on CPU |
| `fasterrcnn_resnet50_fpn_v2` | torchvision | BSD-3-Clause | most accurate torchvision model, wants a GPU |
| `yolo11n`, `yolo11s` | ultralytics | **AGPL-3.0** | optional, only in an image built with `YOLO=1` |

Models load on first use (weights download to `/models`), at most `OBJECT_MAX_LOADED` (default 1: switching model unloads the previous one) stay in memory and
the least recently used one is unloaded (a GTX 1650 with 4 GB holds two comfortably). Every model's labels are mapped
onto the 80 COCO names torchvision uses (`app/registry.py`), so `PROHIBITED_LABELS` and the exams' lists work with any
of them. `/health` reports the device, the loaded models and the installed ones; the admin page greys out the others.

**YOLO licensing.** Ultralytics YOLO is AGPL-3.0. Running it in a network service that a commercial product depends on
obliges you to publish that product's source under the AGPL, unless you buy an Ultralytics Enterprise licence. It is
therefore not installed by default: `AI_YOLO=1 docker compose up -d --build object-service` (or
`--build-arg YOLO=1`) adds `requirements-yolo.txt`. Keep the BSD torchvision models for a closed-source deployment.

Capacity: at the default rates every watched camera costs about one object call per second (~80 ms CPU with SSDLite)
and, with identity on, one embedding every two seconds (~35 ms). One CPU core therefore follows roughly 10 candidates;
a GPU box or more cores scale it linearly, a heavier object model divides it.

Limits worth knowing: COCO has no "headphones / earpiece" class, so those need a custom-trained model
(`PROHIBITED_LABELS` and `object-service/app/engine.py` are the places to extend).

## Run

```bash
cd ai/face-service   && pip install -r requirements-dev.txt && pytest && uvicorn app.main:app --port 8090
cd ai/object-service && pip install -r requirements-dev.txt && pytest && uvicorn app.main:app --port 8091
cd ai/supervisor-agent && pip install -r requirements-dev.txt && pytest && uvicorn agent.main:create_app --factory --port 8099
# or: docker build -t foxy-face ai/face-service && docker run -p 8090:8090 -e AI_TOKEN=secret -v foxy-models:/models foxy-face
```

The tests use fake engines (no model download). The real engines were exercised on a sample photo: the same person
scores 0.99, a different person -0.01 against the 0.35 threshold.
