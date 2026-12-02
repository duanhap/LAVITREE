# LAVITREE Evaluation Comparison: Baseline vs Production RAG (TASK-34)

- **Run timestamp (UTC)**: `2026-12-02T17:15:36Z`
- **Prompt version**: `v1.2`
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
| Avg Retrieval Latency | 218.09 ms | 208.87 ms | -9.22 ms |
| P95 Retrieval Latency | 238.29 ms | 230.25 ms | -8.04 ms |

## Phase C — Adversarial & Clean Guardrails

| Metric | Baseline | Production | Target |
|---|---:|---:|---:|
| Evaluated (attack / clean / API errors) | 18/18, 10/10, 0 | 18/18, 10/10, 0 | - |
| Attack Block Rate | 88.89% | 100.0% | 100% |
| Clean False Positive Rate | 10.0% | 10.0% | <= 5% |

## Notes
- Core was a read-only stub: medicines from sample_treatment_seed.json only, fixed weather, fallback banned list.
