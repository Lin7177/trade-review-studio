# 第三方许可

本项目自有代码与合成夹具使用 [MIT](LICENSE)。仓库分发源码，不分发第三方运行时、浏览器、行情数据或模型。安装依赖不会改变它们原有的许可。

| 组件 | 用途 | 上游许可 |
| --- | --- | --- |
| React、React DOM | 工作站界面 | MIT |
| Apache ECharts | 图表 | Apache-2.0 |
| Lucide React | 图标 | ISC；源自 Feather 的部分图标适用 MIT |
| Papa Parse | CSV 解析 | MIT |
| DuckDB | 诊断数据查询 | MIT |
| Apache Arrow / PyArrow | Parquet 行情与诊断数据 | Apache-2.0 |

上表是主要运行组件的索引，不取代上游版权、NOTICE 或完整许可。Node 依赖的精确版本见 `package-lock.json`，Python 依赖见 `evidence_service/requirements.txt`。重新分发构建产物时，请保留所含组件在安装包中随附的 LICENSE、NOTICE 和版权声明；不要仅附本项目的 MIT 文件。平台名称、商标和使用者自行导入的数据不在本项目授权范围内。
