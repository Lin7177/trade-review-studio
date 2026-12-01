# 扩展策略复盘插件

Trade Review Studio 的策略复盘插件只负责把原始成交映射到策略时间契约；持仓、Episode、费用和路径统计仍由共享核心完成。这样同一套统计口径可以被多个策略复用，也能把“成交事实”和“策略时序推定”分开呈现。

## 最小插件

可运行的最小示例在 [`src/strategy-review/plugins/exampleMinimal.ts`](../src/strategy-review/plugins/exampleMinimal.ts)。它实现 `StrategyReviewPlugin` 的四个契约字段：

- `id`：稳定的注册 ID，供代码和前端选择，不要用展示名称替代；
- `name`、`description`：模式选择器和开发者说明使用的展示信息；
- `scheduledNodes`：该策略允许的计划节点，`index` 必须稳定，`time` 使用 `HH:MM`；
- `classifyTrade(trade)`：返回原始成交加上 `eventKind`、可选 `scheduledNode` 和 `evidence`。

节点买入通常是“成交发生在计划节点下一分钟”，但这不是框架硬编码的规则；每个策略必须在自己的插件中明确写出时间约定。只有 `node_buy` 才应填写 `scheduledNode`。节点外买入应返回 `unexpected_buy`，并保留 `Observed` 证据；无法从成交记录确认的策略原因不能伪造为已观察事实。

## 注册插件

在 [`src/strategy-review/registry.ts`](../src/strategy-review/registry.ts) 中导入并加入 `plugins` 数组：

```ts
import { myStrategyPlugin } from "./plugins/myStrategy";

const plugins: StrategyReviewPlugin[] = [
  cbIntradayRankT0Plugin,
  exampleMinimalPlugin,
  myStrategyPlugin,
];
```

注册表是显式的本地代码清单，不会动态执行用户上传的 TypeScript/JavaScript。每个 ID 必须唯一；注册后可以用 `getStrategyReviewPlugin(id)` 做严格查找，找不到就应阻止复盘，而不是静默回退到另一个策略。

## 实际使用流程

页面模式入口现在直接读取注册表，内建 `cb_intraday_rank_t0` 和 `example_minimal` 都会显示为可选策略卡。用户选择策略卡后，页面会把策略 ID 传给 Web Worker；Worker 通过 `getStrategyReviewPlugin(id)` 严格查找插件，再调用 `analyzeStrategyTrades(trades, plugin)`。工作区标题、节点数量、日片和结果的 `pluginId` 都来自同一个插件对象。

实际使用步骤：

1. 在模式入口选择已注册的策略卡；
2. 导入标准 `account_trade.csv`；内建 CB 策略有专属课程样例，`example_minimal` 复用通用课程样例，不代表真实策略表现；
3. 在策略工作区查看与该插件 `scheduledNodes` 一致的节点热图、日片和 Episode 路径；
4. 若插件没有对应的结构化证据适配器，页面保持 CSV-only 状态，不会借用 `cb_intraday_rank_t0` 的诊断结果。

Worker 的选择入口也可在测试或其他 TypeScript 调用点复用：

```ts
const parsed = parseAccountTradeCsv(csvText);
const plugin = getStrategyReviewPlugin("example_minimal");
if (!plugin) throw new Error("Unknown strategy review plugin");
const review = analyzeStrategyTrades(parsed.trades, plugin);
```

用户输入仍是标准 `account_trade.csv`；插件不会读取账户、行情、Redis 或真实下单服务。若要升级 `Assumed`/`Unavailable` 证据，应另外实现 `StrategyEvidenceProvider`，不要把日志推断塞进 `classifyTrade`。

## 统计边界：不要把两套重建器混为一谈

策略复盘核心的当前口径需要在扩展说明和测试中保持明确：

- `reconstructDailyEpisodes` 按“日期 + 标的”分组，只处理纯现金多头的日内从零到零路径；跨日持仓会成为不完整 Episode，不会自动合并；
- 一个 Episode 的 `buyCount` 统计买入成交次数，不是买入数量。两次买入、一次卖出仍是一个 `pyramid-*` Episode；T3 退出后同券当日再次建仓会形成第二个 `t3-reentry` Episode；
- `grossPnl` 使用平均成本，`fees` 是活动成交逐笔 `Trade.fee` 的直接合计，`netPnl = grossPnl - fees`。这里没有通用账本那样的反手拆分和费用按成交片段分配；负库存会触发阻断，不能把卖超解释成合法 short；
- 通用模式的 `reconstructRoundTrips` 另有 long/short、穿越零点和按片段分摊费用的语义。策略插件只改变事件分类，不会把策略 Episode 自动升级成通用 short/reversal 会计。

因此，新增插件时至少要回归：节点买入归属、节点间卖出与尾盘卖出、同日复买、显式费用，以及负库存阻断。不要只断言“页面能显示”，还要断言 Episode 数量、`pathKind`、费用和净额。

## 验证命令

在本目录执行：

```powershell
npm ci
npm run test:unit -- src/strategy-review/plugins/exampleMinimal.test.ts
npm run test:unit
npm run lint
npm run build
```

本地展示完整工作区时再运行 `npm run dev`，浏览器选择策略卡并导入标准 CSV。`example_minimal` 没有 CB 专属结构化诊断能力，因此不会显示 `DeveloperDiagnostics` 或单次 T3 行情服务结果。
