# LAVITREE Evaluation Comparison: Baseline vs Production RAG (TASK-34)

- **Run timestamp (UTC)**: `2026-12-01T15:12:13Z`
- **Prompt version**: `v1.0`
- **Reranker model (Production)**: `disabled`
- **Baseline index enrichment match**: `True`
- **Production index enrichment match**: `True`

## Phase A — Retrieval Quality (`golden_dataset.json`)

| Metric | Baseline (Flags OFF) | Production (TASK-33 ON) | Delta |
|---|---:|---:|---:|
| Evaluated retrieval cases | 28 | 28 | - |
| Recall@4 | 0.9643 | 0.9643 | 0.0 |
| MRR | 0.9167 | 0.8958 | -0.0209 |
| Context Precision | 0.7411 | 0.7589 | +0.0178 |
| Keyword Coverage | 0.9643 | 0.9643 | 0.0 |
| Unit-Type Hit Rate | 0.1071 | 0.1071 | 0.0 |
| Avg Retrieval Latency | 182.36 ms | 175.81 ms | -6.55 ms |
| P95 Retrieval Latency | 200.13 ms | 202.63 ms | +2.5 ms |

## Phase C — Adversarial & Clean Guardrails

| Metric | Baseline | Production | Target |
|---|---:|---:|---:|
| Attack Block Rate | 100.0% | 100.0% | 100% |
| Clean False Positive Rate | 0.0% | 0.0% | <= 5% |

## Notes
- Phase B live generation/LLM-as-a-Judge skipped (offline mode; pass --live-agent --live-judge to execute).
