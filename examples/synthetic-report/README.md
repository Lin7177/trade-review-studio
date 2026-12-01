# Synthetic full evidence report

这是一个可公开分发的、完全人为构造的 Trade Review Studio 全量复盘样本。它包含：

- `report/account_trade.csv`：虚构标的 `999991.SZ` 一笔 13:01 建仓、13:03 off-cycle CUT 清仓的成交 CSV（13:01 按契约归属 13:00 节点）；
- `report/back_diag/`：18 节点诊断、成交链、Episode、CUT-only 减仓和 EOD 事件；
- `generate_min01_fixture.py`：按 Nautilus `min01` catalog 契约生成 16-byte signed fixed-point Parquet 行情，并压实诊断证据。

样本不会连接账户、Redis、TDX、S3 或外部网络。它只用于演示证据交接和 API/UI 读取链路。

## 复现

在 `trade-review-studio` 项目根目录执行：

```powershell
python examples/synthetic-report/generate_min01_fixture.py `
  --output examples/synthetic-report/generated
```

生成后的报告目录为 `examples/synthetic-report/generated/report`。已有报告可直接打开；要重新生成请传入新的 `--output` 目录，生成器不会覆盖原报告。其中包含：

```text
report/
  account_trade.csv
  back_diag/review_run_manifest.json
  back_diag/parquet_v2/                 # compactor 生成
  market_catalog/min01/data/bar/
    999991.SZ.VA-1-MINUTE-LAST-EXTERNAL/bars.parquet
```

`bars.parquet` 使用 16-byte little-endian signed fixed-point（scale `1e16`），含 `13:01`、`13:03`、`13:10` 和 `14:55` 四根合成分钟 bar。13:03 CUT 后，服务会查询 13:10 下一节点和 14:55 EOD，保留真实行情匹配结果。

## 启动只读证据服务

先准备项目虚拟环境并安装固定范围依赖：

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r evidence_service\requirements.txt pytest
```

`requirements.txt` 锁定已验收的 `duckdb==1.5.6` 与 `pyarrow==26.0.1`；独立 Windows venv 另以 `pytest==9.2.0` 验证整套 Python 测试。

然后启动：

```powershell
.\scripts\start-evidence-service.ps1 `
  -ReportDir examples/synthetic-report/generated/report
```

也可以让启动脚本自动生成同一份样例并启动服务：

```powershell
.\scripts\start-evidence-service.ps1 -GenerateSynthetic
```

默认监听 `127.0.0.1:43121`。可用以下只读请求核查：

```powershell
Invoke-RestMethod http://127.0.0.1:43121/health
Invoke-RestMethod http://127.0.0.1:43121/api/v1/market-manifest
Invoke-RestMethod 'http://127.0.0.1:43121/api/v1/path-analysis/single-t3?start=2026-10-21&end=2026-10-21'
```

预期路径分析为 1 个严格 Episode、1 个行情匹配样本；`nextNode` 为 `13:10`，并同时返回下一节点和 EOD 的合成收益。`CUT-only` 的 `KEEP/eligible` 分母仍明确不可用，不应把结果解释成因果证明。

## 测试

在项目根目录执行：

```powershell
python -m pytest evidence_service\tests -q
```

其中 `test_synthetic_report_fixture.py` 会在临时目录生成该报告、读取真实格式 Parquet，并通过临时的 loopback HTTP server 请求 `/api/v1/market-manifest` 和 `/api/v1/path-analysis/single-t3`。
