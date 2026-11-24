#!/usr/bin/env bash
# MineralFlow self-hosted reasoning model: gpt-oss-120b (Apache-2.0) served by vLLM
# as an OpenAI-compatible API on :8000, for lib/brain/inference/openai-compatible.ts.
#
# Provider-neutral: runs inside vllm/vllm-openai on any host with one 80 GB GPU
# (H100, H200, A100 80GB) or larger — a rented pod, another GPU cloud, or our own
# hardware. Model weights download once from Hugging Face; inference requests
# never leave this container.
#
# Environment:
#   MF_VLLM_API_KEY   required: bearer token MineralFlow sends (generate per deployment)
#   MF_MODEL          default openai/gpt-oss-120b
#   MF_MAX_MODEL_LEN  default 131072 (the model's full context)
#   MF_MAX_SECONDS    >0 sets a hard lifetime: the server stops and, on RunPod, the
#                     pod deletes itself (cost guard that works even if the operator
#                     loses contact)
set -euo pipefail
: "${MF_VLLM_API_KEY:?set MF_VLLM_API_KEY}"
MF_MODEL="${MF_MODEL:-openai/gpt-oss-120b}"
MF_MAX_MODEL_LEN="${MF_MAX_MODEL_LEN:-131072}"
MF_MAX_SECONDS="${MF_MAX_SECONDS:-0}"

# No usage telemetry from vLLM or the Hugging Face client.
export VLLM_NO_USAGE_STATS=1 DO_NOT_TRACK=1 HF_HUB_DISABLE_TELEMETRY=1

# GPU utilization every 10 s, published read-only on :8001 (GPU metrics only).
mkdir -p /mf-metrics
nvidia-smi --query-gpu=timestamp,utilization.gpu,utilization.memory,memory.used,memory.total,power.draw,temperature.gpu \
  --format=csv -l 10 > /mf-metrics/gpu.csv 2>&1 &
( cd /mf-metrics && exec python3 -m http.server 8001 --bind 0.0.0.0 > /dev/null 2>&1 ) &

if [ "$MF_MAX_SECONDS" -gt 0 ]; then
  (
    sleep "$MF_MAX_SECONDS"
    echo "MineralFlow: lifetime limit of ${MF_MAX_SECONDS}s reached; shutting down."
    if [ -n "${RUNPOD_POD_ID:-}" ] && [ -n "${RUNPOD_API_KEY:-}" ]; then
      curl -sS -X DELETE "https://api.runpod.io/v2/pods/${RUNPOD_POD_ID}" -H "Authorization: Bearer ${RUNPOD_API_KEY}" || true
    fi
    kill 1
  ) &
fi

exec vllm serve "$MF_MODEL" \
  --host 0.0.0.0 --port 8000 \
  --api-key "$MF_VLLM_API_KEY" \
  --served-model-name "$MF_MODEL" \
  --max-model-len "$MF_MAX_MODEL_LEN" \
  --tool-call-parser openai --enable-auto-tool-choice
