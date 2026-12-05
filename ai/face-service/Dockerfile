FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 INSIGHTFACE_HOME=/models
WORKDIR /srv
COPY requirements.txt .
# GPU=1 swaps onnxruntime for onnxruntime-gpu (CUDA 12 wheels bring their own CUDA/cuDNN libraries).
# The compiler is only needed to build insightface: installed and removed in the same layer, so it never ships.
ARG GPU=0
RUN apt-get update && apt-get install -y --no-install-recommends build-essential g++ libgl1 libglib2.0-0 libgomp1 wget \
    && pip install --no-cache-dir -r requirements.txt \
    && if [ "$GPU" = "1" ]; then pip uninstall -y onnxruntime && pip install --no-cache-dir "onnxruntime-gpu[cuda,cudnn]>=1.20"; fi \
    && apt-get purge -y --auto-remove build-essential g++ \
    && rm -rf /var/lib/apt/lists/* /root/.cache
COPY app app
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8090/health || exit 1
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8090", "--workers", "1"]
