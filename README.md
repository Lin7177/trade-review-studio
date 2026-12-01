# Trade Review Studio

**面向 AI 辅助量化研究的标准化复盘工作站。** Strategy-aware trade review infrastructure.

Agent 可以很快改写策略、跑出下一轮回测。但如果两轮实验连“一次持仓”如何计数、费用如何扣除、午间成交归属哪个节点都不一致，胜率变化就不能回答原来的研究问题。这个项目把这些口径写成可测试的规则，让研究者区分：**哪些结果变了，哪些只是算法换了把尺子，哪些证据仍然缺失。**

[30 秒合成演示](https://trade-review-studio-recruiter-demo.lc15858748872.chatgpt.site/) · [作品入口与完整工作站](https://trade-review-studio-cb.lc15858748872.chatgpt.site/) · [本地运行](#quickstart) · [开发自己的策略插件](docs/extending.md)

![研究闭环：研究者定义问题和验收标准，研究 Agent 提出假设，开发与回测产生实验记录，经 Studio 标准化复盘与证据核查后，反馈到下一轮假设。仅复盘节点是本仓库的实现。](docs/research-loop.svg)

蓝图展示整个研究循环，**高亮节点才是本仓库实现的部分**。它不是自动交易系统，也不代替研究者做因果判断。研究问题、策略语义、研究规则与验收标准由研究者定义，工程实现采用 AI-assisted development。

<a id="quickstart"></a>
## 第一次运行：只看成交（无需 Python）

安装 Node.js 22.13 或更高的 22.x 版本，在项目根目录运行：

```sh
npm ci
npm run dev
```

打开终端显示的本地地址，选择 **cb_intraday_rank_t0 → 路径实验 → 单次建仓 → T3 → 点样本行**。你会看到从买入到卖出归零的成交链，而不是被强行连成行情的数据点。初始合成数据有 **14 笔成交、6 个完整 Episode、5 种路径**。也可以选普通模式，或导入自己的 CSV。下载依赖需要网络；本地成交复盘不需要账户、云服务或 Python。

部署本地生产版：停止开发服务，运行 `npm run build`，再运行 `npm start`，访问 `http://127.0.0.1:3000`。保留仓库的 `public/`、构建产物与锁定依赖。Python 证据 API 始终只供本机使用。

CSV 示例在 [public/sample](public/sample)。表头为 `datetime,instrument_id,side,quantity,match_price,fee`；复制示例可保留兼容的日期、方向和数值格式。费用为零与有费用都支持。自己的成交通过浏览器本地解析，不要提交到仓库。

<details>
<summary>看一笔合成成交如何对账：100 买入、99 卖出，净亏为何是 102？</summary>

![实际工作站中的 DEMO005 合成 Episode：100 单位的价差亏损 100，双边费用 2，净现金盈亏负 102。](docs/images/synthetic-episode.png)

</details>

## 深度复盘：让成交、CUT 与行情对上

在项目根目录另开一个终端，使用 Python 3.11 创建环境：

```sh
python -m venv .venv
# macOS / Linux（系统命令若为 python3，请用 python3 创建环境）
source .venv/bin/activate
# Windows PowerShell 改用：.\.venv\Scripts\Activate.ps1
python -m pip install -r evidence_service/requirements.txt
python examples/synthetic-report/generate_min01_fixture.py
python -m evidence_service.server
```

生成命令只需运行一次，后续直接启动服务。在策略空间的 **REPORT DIRECTORY** 输入 `examples/synthetic-report/generated/report`（相对于证据服务的启动目录），点 **识别并打开**。回到单次建仓 T3：先看严格样本是否对齐，再看下一决策节点和尾盘的行情变化。[样例与预期结果](examples/synthetic-report/README.md)。不启动服务时，CSV 路径样本仍可用，行情与诊断不应显示为已知。

证据服务只绑定 `127.0.0.1:43121`，在运行它的电脑上读 report，不是远程上传接口。请勿对外转发端口。替换自己的数据时保留 report 的结构，行情路径应对服务所在机器有效。

## 读懂一个结果

| 问题 | 系统用什么回答 | 不能据此推断什么 |
| --- | --- | --- |
| 哪些成交属于同一次持仓？ | 逐笔库存变化、归零边界、现金流与显式费用 | 持仓内没有成交时的最高、最低价 |
| 第一笔成交属于哪个决策节点？ | 插件定义 18 个节点；13:01 买入特例归入 13:00，但仍保留原成交时刻 | 不能把成交时间改写成信号发生时间 |
| 减仓后继续下跌还是反弹？ | 严格对齐的 CUT、成交和后续行情；并列看不同结果及未匹配数 | CUT-only 没有所有 KEEP 决策的分母；组内胜率不是减仓的因果效果 |

## 二次开发与验收

- [新增策略插件](docs/extending.md)：定义时点、分类成交、运行回归。修改 Episode 边界、费用、样本过滤或时间映射都会影响跨轮可比性。
- [验收清单和两组已知答案](docs/validation.md)：无需相信界面数字，可以从样本成交直接算回净额与行情结果。
- `src/analytics/` 和 `src/data-adapters/`：通用分析与成交解析；`src/strategy-review/`：策略语义、路径、证据与界面；`evidence_service/`：本地压实与查询。
- 从干净克隆运行以下命令；Python 命令使用上面创建的环境。跨平台安装、构建与测试配置在 [CI](.github/workflows/verify.yml)。合成案例验收不代表真实规模性能或收益证明。

```sh
npm run test:unit
npm run lint
npx --no-install tsc --noEmit
npm run build
node --test tests/rendered-html.test.mjs
python -m pip install pytest
python -m pytest evidence_service/tests -q
```

有 Chrome 时可再运行 `node scripts/verify-browser.mjs`：它会启动临时本地服务、生成一份 report，从页面导入 CSV、打开 Episode 并核查诊断；运行前请释放端口 3000 和 43121。需要指定 Python 或 Chrome 时分别设置 `SMOKE_PYTHON`、`CHROME_PATH`。

自有代码和合成示例按 [MIT](LICENSE) 发布，允许本地部署、修改和再分发。第三方组件及其许可证见 [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES.md)。
