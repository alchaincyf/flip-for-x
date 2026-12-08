# 本机模型配置建议 / Local Model Setup

「反转X」支持任何 OpenAI 兼容接口（本机 Ollama、`llama-server`、LM Studio 等），且会自动做以下适配：

- 自动发送 `reasoning_effort: "none"` 关闭思考模式（如 Gemma 4、Qwen 3 等推理模型；若服务端不支持该字段返回 400/422，插件只探测一次后自动记忆降级，不退回 Google 翻译）。
- 检测到回环地址（`127.0.0.1` / `localhost`）时自动将并发收窄到 5（避开 Chrome 对同源 HTTP/1.1 的 6 连接限制），并让当前视口帖子优先抢占、自动取消已滚出屏幕的旧请求。

要让本机模型翻页跟手，建议在服务端做以下基础调优：

## 1. Ollama（开箱即用）

在启动 `ollama serve` 前设置环境变量（macOS / Linux）：

```sh
export OLLAMA_ORIGINS="chrome-extension://*"
export OLLAMA_FLASH_ATTENTION=1
export OLLAMA_KV_CACHE_TYPE=q8_0
export OLLAMA_NUM_PARALLEL=4
export OLLAMA_KEEP_ALIVE=30m
ollama serve
```

扩展设置：
- 接口地址：`http://127.0.0.1:11434/v1`
- 模型：例如 `hf.co/ggml-org/gemma-4-E2B-it-GGUF:Q4_0`（4-bit 权重约为 Q8 的一半，单卡/Apple Silicon 解码快近 2×）
- API key：留空即可

## 2. `llama-server`（推荐：高并发连续批处理，延迟最低）

如果希望在 Apple Silicon 或独立显卡上获得更高吞吐，`llama.cpp` 的 `llama-server` 支持连续批处理（`-cb`）与统一 KV 缓存（`--kv-unified`）+ 系统提示前缀复用（`--cache-reuse`）：

```sh
llama-server \
  -m /path/to/gemma-4-E2B-it-Q4_0.gguf \
  --host 127.0.0.1 --port 8080 \
  -ngl 99 -np 8 -cb -fa on --kv-unified \
  -c 16384 -b 4096 -ub 1024 \
  --cache-reuse 16 -sps 0.1 \
  --reasoning-budget 0
```

扩展设置：
- 接口地址：`http://127.0.0.1:8080/v1`
- 模型：填任意名称或 `--alias` 指定值
- API key：留空即可

---

## English

Flip for X works with any local OpenAI-compatible server (Ollama, `llama-server`, LM Studio). It automatically passes `reasoning_effort: "none"` (memoizing fallback on 400/422), limits localhost HTTP/1.1 concurrency to avoid Chrome's 6-socket pool head-of-line blocking, prioritizes visible posts over background prefetch, and aborts off-screen requests when you scroll past them.

- **Ollama**: set `OLLAMA_ORIGINS="chrome-extension://*"`, `OLLAMA_FLASH_ATTENTION=1`, `OLLAMA_KV_CACHE_TYPE=q8_0`, `OLLAMA_NUM_PARALLEL=4`, and point custom base URL to `http://127.0.0.1:11434/v1` (API key can be blank).
- **`llama-server` (lowest latency)**: run with `-ngl 99 -np 8 -cb -fa on --kv-unified -c 16384 --cache-reuse 16 -sps 0.1 --reasoning-budget 0` and prefer 4-bit quantizations (e.g. `Q4_0` / `Q4_K_M`) for memory-bandwidth-bound local GPUs.
