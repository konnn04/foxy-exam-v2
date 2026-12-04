import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import app.main as main
from app.engine import Detection, ModelError, ObjectEngine
from app.registry import COCO, DEFAULT_MODEL, MODELS, available, coco_name


class FakeDetector:
    def __init__(self, name):
        self.name = name

    def detect(self, image, min_score):
        found = [Detection("cell phone", 0.9, (0, 0, 4, 4)), Detection("book", 0.4, (1, 1, 2, 2))]
        if self.name.startswith("fasterrcnn"):
            found.append(Detection("laptop", 0.8, (0, 0, 8, 8)))
        return [d for d in found if d.score >= min_score]


def engine(families=frozenset({"torchvision"}), max_loaded=2):
    loads: list[str] = []

    def loader(name, device):
        loads.append(name)
        return FakeDetector(name)

    e = ObjectEngine(loader=loader, device=lambda: "cpu", families=set(families), max_loaded=max_loaded, default=DEFAULT_MODEL)
    return e, loads


def png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (8, 8)).save(buf, "PNG")
    return buf.getvalue()


def post(c, **params):
    return c.post("/v1/detect", params=params, files={"frame": ("f.png", png(), "image/png")})


def test_labels_of_every_model_map_onto_the_coco_names():
    assert len(COCO) == 80 and len(set(COCO)) == 80
    assert coco_name("TV") == "tv" and coco_name("tvmonitor") == "tv" and coco_name("cell_phone") == "cell phone"
    assert coco_name("sofa") == "couch" and coco_name("diningtable") == "dining table"
    assert all(coco_name(n) == n for n in COCO)


def test_yolo_is_listed_only_when_ultralytics_is_installed():
    tv = available({"torchvision"})
    assert DEFAULT_MODEL in tv and "fasterrcnn_resnet50_fpn_v2" in tv and not any(n.startswith("yolo") for n in tv)
    assert "yolov8n" in available({"torchvision", "yolo"})
    assert all(MODELS[n].licence == "AGPL-3.0" for n in MODELS if n.startswith("yolo"))


def test_models_load_lazily_and_at_most_max_loaded_stay_in_memory():
    e, loads = engine(max_loaded=2)
    assert not e.ready and loads == []
    e.detect(png(), 0.5)
    e.detect(png(), 0.5, model="fasterrcnn_mobilenet_v3_large_fpn")
    e.detect(png(), 0.5)  # cached
    assert loads == [DEFAULT_MODEL, "fasterrcnn_mobilenet_v3_large_fpn"]
    e.detect(png(), 0.5, model="retinanet_resnet50_fpn_v2")
    assert e.status()["loaded"] == [DEFAULT_MODEL, "retinanet_resnet50_fpn_v2"], "the least recently used one was unloaded"


def test_unknown_or_uninstalled_models_are_refused():
    e, loads = engine()
    with pytest.raises(ModelError):
        e.get("resnet9000")
    with pytest.raises(ModelError):
        e.get("yolov8n")
    assert loads == []


def test_the_model_parameter_picks_the_model_per_request():
    e, _ = engine()
    c = TestClient(main.create_app(e, ("cell phone", "laptop")))
    assert post(c).json()["prohibited"] == ["cell phone"]
    r = post(c, model="fasterrcnn_mobilenet_v3_large_fpn").json()
    assert r["prohibited"] == ["cell phone", "laptop"] and r["model"] == "fasterrcnn_mobilenet_v3_large_fpn"
    assert post(c, model="yolov8n").status_code == 422
    assert post(c, model="nope").status_code == 422


def test_health_reports_device_and_models():
    e, _ = engine(families={"torchvision", "yolo"})
    c = TestClient(main.create_app(e, ("cell phone",)))
    post(c)
    h = c.get("/health").json()
    assert h["device"] == "cpu" and h["ready"] is True
    assert h["models"]["default"] == DEFAULT_MODEL and h["models"]["loaded"] == [DEFAULT_MODEL]
    assert "yolo11n" in h["models"]["available"]
    assert {m["name"] for m in h["models"]["all"]} == set(MODELS)


def test_switching_the_default_model_needs_the_token(monkeypatch):
    monkeypatch.setattr(main, "TOKEN", "secret")
    e, loads = engine()
    c = TestClient(main.create_app(e, ("cell phone", "laptop")))
    assert c.post("/v1/model", json={"model": "fasterrcnn_mobilenet_v3_large_fpn"}).status_code == 401
    r = c.post("/v1/model", json={"model": "fasterrcnn_mobilenet_v3_large_fpn"}, headers={"X-AI-Token": "secret"})
    assert r.status_code == 200 and r.json()["models"]["default"] == "fasterrcnn_mobilenet_v3_large_fpn"
    assert loads == ["fasterrcnn_mobilenet_v3_large_fpn"], "preloaded"
    assert c.post("/v1/model", json={"model": "yolov8n"}, headers={"X-AI-Token": "secret"}).status_code == 422
    assert e.default == "fasterrcnn_mobilenet_v3_large_fpn"
    r = c.post("/v1/detect", files={"frame": ("f.png", png(), "image/png")}, headers={"X-AI-Token": "secret"}).json()
    assert r["prohibited"] == ["cell phone", "laptop"]
