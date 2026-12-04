from __future__ import annotations

import importlib.util
from dataclasses import dataclass

# The 80 COCO classes under the names torchvision uses; every model's labels are mapped onto these.
COCO = (
    "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck", "boat", "traffic light",
    "fire hydrant", "stop sign", "parking meter", "bench", "bird", "cat", "dog", "horse", "sheep", "cow",
    "elephant", "bear", "zebra", "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee",
    "skis", "snowboard", "sports ball", "kite", "baseball bat", "baseball glove", "skateboard", "surfboard", "tennis racket", "bottle",
    "wine glass", "cup", "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange",
    "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch", "potted plant", "bed",
    "dining table", "toilet", "tv", "laptop", "mouse", "remote", "keyboard", "cell phone", "microwave", "oven",
    "toaster", "sink", "refrigerator", "book", "clock", "vase", "scissors", "teddy bear", "hair drier", "toothbrush",
)
ALIASES = {
    "tvmonitor": "tv", "tv monitor": "tv", "monitor": "tv", "motorbike": "motorcycle", "aeroplane": "airplane", "sofa": "couch",
    "diningtable": "dining table", "pottedplant": "potted plant", "mobile phone": "cell phone", "cellphone": "cell phone",
    "hair dryer": "hair drier",
}


def coco_name(raw: str) -> str:
    n = str(raw).strip().lower().replace("_", " ")
    return ALIASES.get(n, n)


@dataclass(frozen=True)
class ModelSpec:
    name: str
    family: str  # "torchvision" | "yolo"
    licence: str
    note: str


MODELS: dict[str, ModelSpec] = {
    s.name: s
    for s in (
        ModelSpec("ssdlite320_mobilenet_v3_large", "torchvision", "BSD-3-Clause", "fastest, least accurate (default)"),
        ModelSpec("fasterrcnn_mobilenet_v3_large_fpn", "torchvision", "BSD-3-Clause", "fast, better on small objects"),
        ModelSpec("retinanet_resnet50_fpn_v2", "torchvision", "BSD-3-Clause", "accurate, slow on CPU"),
        ModelSpec("fasterrcnn_resnet50_fpn_v2", "torchvision", "BSD-3-Clause", "most accurate torchvision model, needs a GPU"),
        ModelSpec("yolov8n", "yolo", "AGPL-3.0", "ultralytics, very fast"),
        ModelSpec("yolov8s", "yolo", "AGPL-3.0", "ultralytics, fast"),
        ModelSpec("yolov8m", "yolo", "AGPL-3.0", "ultralytics, accurate"),
        ModelSpec("yolo11n", "yolo", "AGPL-3.0", "ultralytics, very fast"),
        ModelSpec("yolo11s", "yolo", "AGPL-3.0", "ultralytics, fast"),
        ModelSpec("yolo11m", "yolo", "AGPL-3.0", "ultralytics, accurate"),
    )
}
DEFAULT_MODEL = "ssdlite320_mobilenet_v3_large"


def _installed(module: str) -> bool:
    try:
        return importlib.util.find_spec(module) is not None
    except (ImportError, ValueError):
        return False


def installed_families() -> set[str]:
    out = set()
    if _installed("torchvision"):
        out.add("torchvision")
    if _installed("ultralytics"):
        out.add("yolo")
    return out


def available(families: set[str] | None = None) -> list[str]:
    fams = installed_families() if families is None else families
    return [n for n, s in MODELS.items() if s.family in fams]
