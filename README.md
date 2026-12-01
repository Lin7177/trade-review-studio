# Trade Review Studio

**面向 Agent 自主量化研究的标准化复盘工作站。** 它把成交流水重建为一次次持仓，并在有相应数据时核对行情与策略诊断。

**当前交付的是标准化复盘与本地证据查询。** 自主研究闭环是设计蓝图；本仓库没有接入或编排研究 Agent，也不会自动执行下一轮实验。

[**打开在线工作站**](https://trade-review-studio-cb.lc15858748872.chatgpt.site/workspace) · [本地运行](#quickstart) · [验收与已知答案](docs/validation.md)

**我的贡献**：我定义研究问题、策略语义、复盘口径与验收标准，借助 AI 完成工程实现。

Agent 可以很快提出假设、改策略、跑回测。但如果每轮都重写分析脚本，持仓怎么数、费用怎么扣、缺失数据怎么处理，都可能跟着变。Studio 把这些规则写进程序和测试，让统计可以复跑、数字可以查回证据，缺失也会被明确标出。在研究蓝图中，Agent 可基于这些复盘结果自主提出下一轮假设。

![自主量化研究蓝图：研究者设定初始目标与约束；Agent 提出假设、实现并回测。标准化复盘后，审查 Agent 核查证据，研究 Agent 形成下一轮假设。仅标准化复盘节点已实现。](docs/research-loop.svg)

## 三条成交，为什么只算一次持仓？

同一只券先买 600 张，再买 400 张，最后卖出 1,000 张。成交有三条，但在这个日内策略的口径里，库存只经历了一次从零到有、再回到零，所以算一次完整持仓（Episode）。如果下一轮只是把这次建仓拆成更多笔成交，按完整持仓算的胜率分母不会因此变大。

这只是说明口径的例子。实际复盘还能回答「这笔成交归哪个决策节点」「减仓后，下一节点和尾盘分别发生了什么」。成交证明卖出了；缺了诊断就不能确认为什么卖，减仓后的涨跌也不能单独证明减仓有没有用。

<a id="quickstart"></a>

## 本地运行

### 只看成交：无需 Python

安装 Node.js 22.13 或更新的 22.x 版本，在仓库根目录运行：

```sh
npm ci
npm run dev
```

打开终端显示的地址，选择 **cb_intraday_rank_t0 → 路径实验 →「单次建仓 → T3」→ 点开样本行**。默认合成 CSV 有 14 笔成交、6 个完整 Episode、5 种路径。也可以用普通模式或导入自己的 CSV；成交在浏览器本地解析，不需要交易账户。样本和表头见 [CSV 文件](public/sample)。

需要运行本地生产版时，停止开发服务，执行 `npm run build` 和 `npm start`，访问 `http://127.0.0.1:3000`。

### 深度复盘：在本地对齐成交、CUT 诊断与分钟行情

保持前端在 `http://localhost:3000` 或 `http://127.0.0.1:3000`。证据服务只接受这两个浏览器来源；如果 3000 已被占用，先释放并重启前端。公开站不能替代这一套本地流程。

另开一个终端，在仓库根目录用 Python 3.11 创建虚拟环境：

```sh
python -m venv .venv
```

Windows PowerShell 运行 `.\.venv\Scripts\Activate.ps1`；macOS 或 Linux 运行 `source .venv/bin/activate`（若系统使用 `python3`，用它创建环境）。激活后运行：

```sh
python -m pip install -r evidence_service/requirements.txt
python examples/synthetic-report/generate_min01_fixture.py
python -m evidence_service.server
```

生成只需运行一次。在策略空间的 **REPORT DIRECTORY** 填入 `examples/synthetic-report/generated/report`，点「识别并打开」。打开「单次建仓 → T3」查看对齐后的诊断和行情。服务只监听本机 `127.0.0.1:43121`，不把报告上传到云端。[查看样本结构与预期结果](examples/synthetic-report)。

## 怎么验证，怎么扩展

- [可手算的验收清单](docs/validation.md)：对账 Episode 数、费用与净额，分清分钟行情的观察结果和策略的因果结论。
- [v0.1.0 验收记录](https://github.com/Lin7177/trade-review-studio/actions/runs/46604412710)：Windows、macOS、Linux 跑过前端与 Python 测试及构建；开发版和生产版的 Chrome 端到端测试在 Linux CI 执行。这些是工程验收，不是收益证明。
- [新增策略插件](docs/extending.md)：注册插件、定义决策时点、分类成交并运行回归测试。

<details>
<summary>复跑测试与构建</summary>

```sh
npm run test:unit
npm run lint
npx --no-install tsc --noEmit
npm run build
node --test tests/rendered-html.test.mjs
python -m pip install pytest
python -m pytest evidence_service/tests -q
```

Python 命令使用上述虚拟环境。如已安装 Chrome，释放 3000 和 43121 端口后，可运行 `node scripts/verify-browser.mjs` 复跑浏览器验收。

</details>

自有代码和合成示例采用 [MIT](LICENSE) 许可；第三方组件许可见 [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES.md)。
