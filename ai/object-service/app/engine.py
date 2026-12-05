from __future__ import annotations

import io
import logging
import os
import threading
from collections import OrderedDict
from dataclasses import dataclass
from typing import Callable, Protocol

from PIL import Image

from .registry import DEFAULT_MODEL, MODELS, available, coco_name

# COCO classes a candidate must not have in view. Headphones / earpieces are not in COCO (see README).
DEFAULT_PROHIBITED = ("cell phone", "laptop", "book", "remote", "tv")
log = logging.getLogger("objects")


@dataclass
class Detection:
    label: str
    score: float
    bbox: tuple[float, float, float, float]


class Detector(Protocol):
    def detect(self, image: Image.Image, min_score: float) -> list[Detection]: ...


class ModelError(ValueError):
    """Unknown model name, or a model whose package is not installed in this image."""


def pick_device() -> str:
    import torch

    want = os.environ.get("AI_DEVICE", "auto").lower()
    if want == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("AI_DEVICE=cuda but torch sees no GPU (install the CUDA build of torch, expose the GPU)")
    device = "cuda" if want != "cpu" and torch.cuda.is_available() else "cpu"
    if device == "cpu":
        torch.set_num_threads(max(1, torch.get_num_threads() // 2))
    return device


# name -> (builder, weights enum, score-threshold kwarg); the model keeps boxes >= 0.2, /v1/detect filters further
TORCHVISION = {
    "ssdlite320_mobilenet_v3_large": ("ssdlite320_mobilenet_v3_large", "SSDLite320_MobileNet_V3_Large_Weights", "score_thresh"),
    "fasterrcnn_mobilenet_v3_large_fpn": ("fasterrcnn_mobilenet_v3_large_fpn", "FasterRCNN_MobileNet_V3_Large_FPN_Weights", "box_score_thresh"),
    "fasterrcnn_resnet50_fpn_v2": ("fasterrcnn_resnet50_fpn_v2", "FasterRCNN_ResNet50_FPN_V2_Weights", "box_score_thresh"),
    "retinanet_resnet50_fpn_v2": ("retinanet_resnet50_fpn_v2", "RetinaNet_ResNet50_FPN_V2_Weights", "score_thresh"),
}


class TorchvisionDetector:
    def __init__(self, name: str, device: str):
        import torchvision.models.detection as det

        builder, weights_name, thresh = TORCHVISION[name]
        weights = getattr(det, weights_name).DEFAULT
        self.device = device
        self.labels = [coco_name(c) for c in weights.meta["categories"]]
        self.model = getattr(det, builder)(weights=weights, **{thresh: 0.2}).eval().to(device)

    def detect(self, image: Image.Image, min_score: float) -> list[Detection]:
        import torch
        from torchvision.transforms.functional import to_tensor

        with torch.no_grad():
            out = self.model([to_tensor(image).to(self.device)])[0]
        return [
            Detection(self.labels[int(label)], float(score), tuple(float(v) for v in box))
            for box, label, score in zip(out["boxes"], out["labels"], out["scores"])
            if float(score) >= min_score
        ]


class YoloDetector:
    """Ultralytics YOLO (AGPL-3.0, optional: installed only with requirements-yolo.txt). Weights go to YOLO_WEIGHTS_DIR."""

    def __init__(self, name: str, device: str):
        from ultralytics import YOLO

        folder = os.environ.get("YOLO_WEIGHTS_DIR") or os.path.join(os.environ.get("TORCH_HOME", os.path.expanduser("~/.cache/torch")), "ultralytics")
        os.makedirs(folder, exist_ok=True)
        self.device = device
        self.model = YOLO(os.path.join(folder, f"{name}.pt"))

    def detect(self, image: Image.Image, min_score: float) -> list[Detection]:
        r = self.model.predict(image, conf=min_score, device=self.device, verbose=False)[0]
        names = r.names
        return [
            Detection(coco_name(names[int(c)]), float(s), tuple(float(v) for v in xyxy))
            for xyxy, s, c in zip(r.boxes.xyxy.tolist(), r.boxes.conf.tolist(), r.boxes.cls.tolist())
        ]


def load_detector(name: str, device: str) -> Detector:
    return YoloDetector(name, device) if MODELS[name].family == "yolo" else TorchvisionDetector(name, device)


def _release(device: str) -> None:
    if device == "cuda":
        try:
            import torch

            torch.cuda.empty_cache()
        except Exception:  # noqa: BLE001
            pass


class ObjectEngine:
    """The registry's models, loaded on first use; at most `max_loaded` stay in memory (least recently used goes first)."""

    def __init__(
        self,
        default: str | None = None,
        max_loaded: int | None = None,
        loader: Callable[[str, str], Detector] = load_detector,
        device: Callable[[], str] = pick_device,
        families: set[str] | None = None,
    ):
        self._loader, self._pick_device, self._families = loader, device, families
        self.default = default or os.environ.get("OBJECT_MODEL", "").strip() or DEFAULT_MODEL
        self.max_loaded = max(1, min(3, max_loaded or int(os.environ.get("OBJECT_MAX_LOADED", "2") or 2)))
        self.device = "cpu"
        self._device_known = False
        self._loaded: OrderedDict[str, Detector] = OrderedDict()
        self._lock = threading.Lock()

    @property
    def ready(self) -> bool:
        return bool(self._loaded)

    def available(self) -> list[str]:
        return available(self._families)

    def check(self, name: str) -> str:
        if name not in MODELS:
            raise ModelError(f"unknown model {name!r}")
        if name not in self.available():
            raise ModelError(f"model {name!r} is not installed in this image ({MODELS[name].family})")
        return name

    def get(self, name: str | None = None) -> Detector:
        name = self.check(name or self.default)
        with self._lock:
            if name in self._loaded:
                self._loaded.move_to_end(name)
                return self._loaded[name]
            if not self._device_known:
                self.device, self._device_known = self._pick_device(), True
            while len(self._loaded) >= self.max_loaded:
                old, _ = self._loaded.popitem(last=False)
                log.info("unloaded %s", old)
                _release(self.device)
            log.info("loading %s on %s", name, self.device)
            model = self._loader(name, self.device)
            self._loaded[name] = model
            return model

    def set_default(self, name: str, preload: bool = True) -> None:
        self.check(name)
        if preload:
            self.get(name)
        self.default = name

    def detect(self, data: bytes, min_score: float, model: str | None = None) -> list[Detection]:
        detector = self.get(model)
        image = Image.open(io.BytesIO(data)).convert("RGB")
        return detector.detect(image, min_score)

    def status(self) -> dict:
        return {
            "default": self.default,
            "loaded": list(self._loaded),
            "available": self.available(),
            "max_loaded": self.max_loaded,
            "all": [{"name": s.name, "family": s.family, "licence": s.licence, "note": s.note} for s in MODELS.values()],
        }
