# Self-hosted reasoning model: gpt-oss-120b on vLLM

MineralFlow's reasoning engine (`frontend/lib/brain`) talks to any OpenAI-compatible
server through `lib/brain/inference/openai-compatible.ts`. This directory reproduces
the first self-hosted deployment on any GPU provider or on owned hardware.

| Item | Value |
|---|---|
| Model | `openai/gpt-oss-120b`, Apache-2.0, 117B parameters (5.1B active), MXFP4 |
| Server | `vllm/vllm-openai:v0.33.0`, tool calling via `--tool-call-parser openai --enable-auto-tool-choice` |
| GPU | one 80 GB GPU (H100 / H200 / A100 80GB), CUDA ≥ 12.8 host |
| Disk | ~120 GB (image ~11 GB, weights ~65 GB) |
| Ports | 8000 inference API (bearer token), 8001 GPU utilization CSV (no investigation data) |
| Telemetry | vLLM usage stats and Hugging Face telemetry disabled in `serve.sh` |

## Run it anywhere

```bash
MF_VLLM_API_KEY=$(openssl rand -hex 32) docker compose up -d   # owned hardware or any GPU VM
```

## Run it on RunPod

```bash
./runpod.sh gpus                                   # pick the GPU type id
./runpod.sh create <run-dir> "<gpu-id>" 16200      # 4.5 h hard lifetime; prints the pod id
./runpod.sh get <pod-id>                           # status, $/hr, live GPU utilization
./runpod.sh delete <pod-id>
```

`create` writes `<run-dir>/endpoint.env` and the generated bearer token to
`<run-dir>/.vllm-api-key` (mode 600, never committed).

## Point MineralFlow at it

```bash
set -a; source <run-dir>/endpoint.env; set +a
export MINERALFLOW_MODEL_API_KEY=$(cat <run-dir>/.vllm-api-key)
npx tsx scripts/investigate.ts <out-dir> "<question>"      # from frontend/
```
