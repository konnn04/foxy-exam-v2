FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 TORCH_HOME=/models YOLO_WEIGHTS_DIR=/models/ultralytics YOLO_CONFIG_DIR=/models/ultralytics
RUN apt-get update && apt-get install -y --no-install-recommends wget && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY requirements.txt requirements-yolo.txt ./
# GPU=1 installs the CUDA build of torch/torchvision (large image) instead of the CPU one
ARG GPU=0
RUN if [ "$GPU" = "1" ]; then \
      grep -v -e '^--extra-index-url' -e '^torch' requirements.txt > /tmp/req.txt \
      && pip install --no-cache-dir -r /tmp/req.txt \
      && pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cu124 "torch>=2.3" "torchvision>=0.18"; \
    else pip install --no-cache-dir -r requirements.txt; fi
# YOLO=1 adds ultralytics (AGPL-3.0, read ai/README.md before shipping it) and the libraries OpenCV needs
ARG YOLO=0
RUN if [ "$YOLO" = "1" ]; then \
      apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 && rm -rf /var/lib/apt/lists/* \
      && pip install --no-cache-dir -r requirements-yolo.txt; fi
COPY app app
EXPOSE 8091
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8091/health || exit 1
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8091", "--workers", "1"]
