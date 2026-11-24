#!/usr/bin/env bash
# Deploy serve.sh on a RunPod GPU pod through the RunPod v2 REST API.
# RunPod is only the GPU host here: the model, the server and the API key are ours,
# and the same serve.sh runs unchanged elsewhere (see docker-compose.yml).
#
#   runpod.sh gpus                                   H100-class GPU types, prices, stock
#   runpod.sh create <run-dir> <gpu-id> <max-sec>    create the pod; writes <run-dir>/pod.json and endpoint.env
#   runpod.sh get <pod-id>                           status, hourly cost, live GPU utilization
#   runpod.sh delete <pod-id>                        terminate (stops all billing for a pod without a volume)
#
# Credentials: RUNPOD_API_KEY, or the key `runpodctl doctor` stores in ~/.runpod/config.toml.
set -euo pipefail
API=https://api.runpod.io/v2
IMAGE=vllm/vllm-openai:v0.33.0
HERE="$(cd "$(dirname "$0")" && pwd)"

key() {
  if [ -n "${RUNPOD_API_KEY:-}" ]; then printf %s "$RUNPOD_API_KEY"; return; fi
  python3 -I -c 'import re,os,sys; t=open(os.path.expanduser("~/.runpod/config.toml")).read(); m=re.search(r"apikey\s*=\s*\"?([^\"\n]*)", t); v=(m.group(1) if m else "").strip().strip("\x27"); sys.exit("no RunPod API key: run runpodctl doctor") if len(v) < 10 else print(v, end="")'
}
call() { curl -sS --fail-with-body -H "Authorization: Bearer $(key)" -H "Content-Type: application/json" "$@"; }

case "${1:-}" in
  gpus)
    call "$API/catalog/gpus" | python3 -I -c 'import json,sys; d=json.load(sys.stdin); d=d if isinstance(d,list) else (d.get("data") or d.get("gpus") or []); [print(json.dumps(g)) for g in d if "H100" in json.dumps(g) or "H200" in json.dumps(g)]' ;;
  create)
    RUN_DIR="$2"; GPU_ID="$3"; MAX_SECONDS="$4"
    mkdir -p "$RUN_DIR"; umask 077
    [ -s "$RUN_DIR/.vllm-api-key" ] || openssl rand -hex 32 > "$RUN_DIR/.vllm-api-key"
    B64=$(base64 < "$HERE/serve.sh" | tr -d '\n')
    BODY=$(python3 -I - "$GPU_ID" "$MAX_SECONDS" "$B64" "$(cat "$RUN_DIR/.vllm-api-key")" "$IMAGE" <<'PY'
import json,sys
gpu,max_s,b64,vkey,image=sys.argv[1:6]
print(json.dumps({
  "name": "mineralflow-gpt-oss-120b", "image": image, "cloud": "SECURE",
  "gpu": {"id": gpu, "count": 1, "minCudaVersion": "12.8"},
  "disk": 120, "ports": ["8000/http", "8001/http"], "startSsh": False,
  "entrypoint": ["/bin/bash", "-c", f"echo {b64} | base64 -d > /opt/serve.sh && exec bash /opt/serve.sh"],
  "env": {"MF_VLLM_API_KEY": vkey, "MF_MAX_SECONDS": str(max_s), "MF_MAX_MODEL_LEN": "131072"},
}))
PY
)
    call -X POST "$API/pods" -d "$BODY" > "$RUN_DIR/pod-create.json"
    POD=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$RUN_DIR/pod-create.json")
    python3 -I - "$RUN_DIR/pod-create.json" "$RUN_DIR/pod.json" <<'PY'
import json,sys
p=json.load(open(sys.argv[1])); p.get("env",{}).pop("MF_VLLM_API_KEY",None)
json.dump(p,open(sys.argv[2],"w"),indent=2)
PY
    rm -f "$RUN_DIR/pod-create.json"
    cat > "$RUN_DIR/endpoint.env" <<EOF
MINERALFLOW_MODEL_PROVIDER=self-hosted
MINERALFLOW_MODEL=openai/gpt-oss-120b
MINERALFLOW_MODEL_BASE_URL=https://${POD}-8000.proxy.runpod.net/v1
EOF
    echo "$POD" ;;
  get)
    call "$API/pods/$2" | python3 -I -c 'import json,sys; p=json.load(sys.stdin); p.get("env",{}).pop("MF_VLLM_API_KEY",None); print(json.dumps({k:p.get(k) for k in ("id","status","cost","dataCenterId","cudaVersion","gpu","runtime","createdAt","startedAt")}))' ;;
  delete)
    call -X DELETE "$API/pods/$2" -o /dev/null -w "deleted %{http_code}\n" ;;
  *) sed -n 2,12p "$0"; exit 2 ;;
esac
