# 最终交付与验收说明

## V2 第 6 项最终交付（2026-11-20）

本节为最终验收结果；后续第 2–5 项及 V1 内容保留为历史记录，不能用历史指标代替本节。全部企业设定、附件、OCR、MCP、规则、复核和指标均为演示数据；未连接真实外部服务或生产数据库。

### 1. 实际执行命令与结果

| 实际命令 | 结果与证据 |
| --- | --- |
| `npm run typecheck` | web、server 通过；`data/step6-validation/typecheck.log` |
| `npm run build` | web、server 构建通过；`data/step6-validation/build.log` |
| `npm run verify --workspace server -- APP-2024-001` | 退出码 0；任务 `fb337892-88b7-452e-bc9b-7e3d7662fe96`，needs_review / manual_review；`data/step6-validation/verify.log` |
| `npm run eval:run --workspace server -- --version prompt_v0.4 --rules rules_v0.3` | 13/13 完成、执行失败 0、答案差异 0；任务 `7ebee469-3779-4a99-9c07-8e724acaa713`；`data/step6-validation/eval.log` |
| `node --import tsx scripts/validate-v2-engine.mjs` | 25 个引擎用例、13 项 API 检查通过；`data/step6-validation/regression.log`，运行目录 `data/step3-validation-CeqNdG/` |
| `node scripts/validate-v2-delivery.mjs` | 构建后服务 37 项检查通过；`data/step6-validation/api-1FkJEJ/report.json`，服务日志在同目录 |
| `npm run eval:bundle --workspace server` | 默认下载目录已同步；`data/step6-validation/bundle-export.log` |
| `npm run eval:bundle --workspace server -- --out artifacts/offline-eval-v2-final` | 生成干净目录；`data/step6-validation/bundle-final.log` |
| 包内 `scripts/run_eval.ts --version prompt_v0.4 --rules rules_v0.3`（使用项目已有 tsx 执行） | 包内 13/13 完成、无答案差异；任务 `cda99930-9978-4f00-8088-2e40e2aa38d3`；`data/step6-validation/bundle-eval.log` |
| 清单、文件内容校验及 `Compress-Archive` | 干净包恰含 32 项依赖及 manifest，共 33 文件；逐文件 SHA-256 在 `data/step6-validation/bundle-manifest-check.json`；生成 `artifacts/offline-eval-v2-final.zip` |

单笔与全量评测命令设置了绝对 `DATA_DIR=D:\AI_project\codex\供应链金融辅助决策\data\step6-validation`；结果实际分别在该目录的 runs、evals 下。包内运行写入 `data/step6-validation/bundle/`，不向干净交付目录加入运行历史。最终评测指纹为 `bcd56d24856303d0391a257dae0f17249043af0e323a65954f577be478639084`。

本机端口访问仍受沙箱限制，API 验收获准在沙箱外执行，仅使用本机 8793/8797 和独立演示目录；完成后测试服务自动停止，没有停止已有开发服务。未调用互联网业务服务。

### 2. 主案例、API 与 Guardrails

主案例融资企业为华东金属材料有限公司，上一手为演示江南钢材采购企业，核心企业为浩德智链制造集团；融资额 1,280,000 元，账期 90 天，货物冷轧钢板 SPCC 1.2mm，融资到期日 2024-06-15。五个固定阶段全部完成：

| 核验项 | 实际状态 |
| --- | --- |
| 合同主体关系 | 吻合 |
| 合同金额 | 吻合 |
| 发票金额汇总 | 存疑；两张有效票据合计 1,200,000 元 |
| 上一手采购佐证 | 吻合；展示三方主体与采购材料关联 |
| 物流日期 | 存疑；发货早于合同签订 |
| 债权确认 | 缺失；未见确权签章 |
| 融资到期日 | 吻合；展示可比较的付款/债权日期 |
| 企业主体辅助核验 | 吻合；只使用 Mock 返回 |

构建后 API 主案例任务为 `2735b052-8fe8-407a-a4be-479b76ccbd8f`。37 项检查实际包含：

- 创建申请、重复编号 409、到期日编辑读取、缺到期日 400、添加/读取本地演示合同并实际抽取金额及期限字段。
- 同步核验与可选异步响应、初始任务读取、阶段数量不回退、主案例八项状态逐项核对标准答案、工具调用数不超过 10。
- 空复核原因 400、非法核验项 400、分别保存采纳和驳回、兼容不传 itemId 的旧请求；3 条记录可读取，自动结论仍要求人工核验。
- 不含 V2 字段的完整 V1 申请创建和核验仍可接受，资料不足要求人工核验。
- 隔离目录无历史时返回空列表，实际创建评测后 GET 单笔与 GET 历史一致；服务重启后申请/附件/任务/复核/评测均可读取。
- 6 项离线下载 HEAD 请求全部为 200。

25 个引擎用例继续验证金额差异不得通过、重复/无关联发票、缺字段/缺引用、采购待补件与不适用、日期依据缺失/冲突/推算、工具抛错、真实 5 秒超时与 10 次调用上限。Mock 的超时样本按预置耗时模拟，不把模拟耗时报告成真实查询等待。

全量评测核对 238 个标准字段和 104 项状态：字段抽取准确率、核验项一致率、异常召回率各 100%；误报率、无证据结论占比各 0%；40 次 Mock 调用中 1 次失败、1 次超时，工具失败率 5%。**这是演示判定，非真实模型指标。**

### 3. V2 修改文件与原因

以下为 V2 增量交付涉及的主要新增/修改文件；历史文件保留供兼容，不将构建产物重复计作独立业务改造。

| 文件 | 原因 |
| --- | --- |
| `server/src/contracts.ts` | V1/V2 兼容申请、必填到期日、五类附件、六种状态、证据/评测与可选逐项复核字段 |
| `server/src/extraction-providers.ts`、`server/src/document-fields.ts` | Mock OCR/规则提取、全文和已成功字段保留、结构化错误、未来 OCR/LLM 替换边界 |
| `server/src/verification-engine.ts` | 固定五阶段、七类业务核验加主体辅助项、逐次持久化、Guardrails 与异步初始落盘回调 |
| `server/src/application-store.ts`、`server/src/index.ts` | 申请覆盖层、创建读取编辑、文本附件追加、逐项人工复核、可选异步 API、隔离评测历史 |
| `server/src/mcp-tools.ts` | 精确逐票 Mock 关联、失败/超时与业务不一致区分，不调用真实工具 |
| `server/src/evaluation-engine.ts` | V2 标准字段/核验项/到期日核对、冻结指纹、基线与复跑、逐样本结果和失败持久化 |
| `server/src/storage.ts`、`server/src/run-verification.ts` | 原子保存与 Windows 占用重试、统一目录及实际 CLI 结果路径、失败退出码 |
| `web/src/main.tsx`、`web/src/shared.tsx` | 路由/导航及共享类型、状态、API 和真实 FSM 组件 |
| `web/src/workbench.tsx` | 三方企业与到期日展示、申请录入编辑、五类文本附件和核验入口 |
| `web/src/case.tsx` | 状态计数筛选、证据下钻、多票合计、默认折叠技术过程、逐项复核 |
| `web/src/admin.tsx`、`web/src/styles.css` | 当前评测版本/样本数、复跑和交付物、指定视觉与状态样式 |
| `web/vite.config.ts`、`web/package.json`、`.env.example` | 显式 TS 配置、可配置本地代理、端口及隔离目录说明 |
| `data/cases/applications.json`、`data/cases/standard_answers.json`、`data/cases/COVERAGE.md` | 13 笔场景、65 份附件、预先编写标准答案及覆盖映射 |
| `data/ocr/ocr_extractions.json`、`data/mcp/simulated_responses.json` | 本地 OCR 原文/引用偏移和精确逐票工具返回 |
| `data/rules/contract_party_relation_v0.3.json`、`contract_amount_v0.3.json`、`invoice_amount_total_v0.3.json`、`procurement_support_v0.3.json` | 主体、合同金额、发票合计、采购佐证规则来源 |
| `data/rules/logistics_date_v0.3.json`、`receivable_confirmation_v0.3.json`、`finance_maturity_date_v0.3.json`、`enterprise_identity_v0.3.json` | 物流、债权、期限及主体辅助规则来源 |
| `configs/prompt_v0.4.yaml`、`configs/rules_v0.3.yaml`、`configs/version_metadata.json` | V2 六状态、当前规则/Prompt、13 样本与 Schema 版本 |
| `scripts/generate-demo-data.mjs`、`scripts/run_eval.ts`、`scripts/run_eval.py` | 可复现合成场景、离线入口默认版本、真实指标与结果路径 |
| `scripts/validate-v2-engine.mjs`、`scripts/validate-v2-ui-api.mjs`、`scripts/validate-v2-delivery.mjs` | 引擎/API、真实异步进度及构建后最终验收 |
| `scripts/export_eval_bundle.mjs` | 完整依赖清单、可选干净目录导出，保留默认下载兼容 |
| `README.md`、`CHANGELOG.md`、`DELIVERY.md` | V2 流程、契约、运行演示、实际结果、变更与边界 |
| `artifacts/offline-eval-v2-final/`、同名 ZIP、`data/step6-validation/` | 干净离线交付、清单哈希、命令日志及真实运行记录 |

### 4. 数据契约、API 与演示步骤

V2 原生申请的融资到期日必填，旧 V1 请求仍支持；保留 applicantName/trade 兼容值。附件五类型统一、来源为 mock_ocr/future_ocr_api/manual，提取错误可选；旧任务无需迁移即可读取。新增字段按可选扩展或 V2 输入分支校验，不把所有旧请求强制迁移。

申请新增/编辑/读取、附件新增/读取沿用第 3 项接口；`POST /api/verification` 保持同步，可选 `?async=1` 返回已落盘的初始任务编号；GET 接口读取真实进度。复核可选 itemId，旧任务级请求兼容；采纳/驳回及原因独立保存，不覆盖自动结论。`GET /api/evals` 与单笔读取共用 DATA_DIR。

在新的 PowerShell 终端进入本项目，已有依赖时直接 `npm run dev`。若 8787 被旧服务占用，先设置 `$env:PORT='8795'` 和 `$env:SCF_API_TARGET='http://127.0.0.1:8795'`；可设置绝对 DATA_DIR 隔离写入。打开 Vite 实际输出地址的 `/workbench`，按 `001 → 002 → 005 → 007` 演示主案例、正常、待补件和工具异常；在证据页展开依据并填写原因保存复核，再到 `/eval` 运行 13 笔评测。

完整前后端在当前项目，不需新建项目。离线评测包使用 `artifacts/offline-eval-v2-final.zip`；解压后安装包内依赖，再运行 README 所列 npm eval 命令。最终包与主工程结果都不依赖真实 LLM Key。

### 5. 限制、未来接入与未执行项目

- 本轮实际使用等价 npm/TypeScript 评测入口；Python WindowsApps 别名未重测，不宣称 Python 启动器通过。
- 包内运行复用项目已安装依赖；未在独立机器重新 npm install，也未宣称已验证全新依赖安装或完整前后端的独立部署。
- 沿用第 5 项真实浏览器验收与截图；本轮未重新操作浏览器、未补测本地文件选择器及全部窄屏尺寸。页面源码未在本轮改动。
- PDF/图片仍仅用预置 Mock OCR；新增资料只保存文本/元数据。引用为页码、字符偏移和片段，不是图片坐标。
- 异步任务不自动从进程退出续跑；保留中间和失败记录。JSON 持久化适用于单机演示，不提供生产鉴权、多进程事务和任务恢复调度。
- 默认导出目录为兼容下载入口会保留原有历史文件；最终 ZIP 从新的干净目录生成，实际 33 文件校验通过。
- 新增最终验收脚本首次把标准答案附加元数据也纳入比较，触发断言失败；修正为双方明确比较 ID/状态后重跑 37 项通过。首次失败报告保留在 `data/step6-validation/api-WqaOkC/`，未改写或删除。
- 未来接入在 `server/src/extraction-providers.ts` 的 OcrProvider/StructuredExtractionProvider。默认 MockOcrProvider 与 RuleBasedMockExtractionProvider；ApiOcrProvider、LlmStructuredExtractionProvider 目前只返回结构化“未配置”错误。后续可注入真实实现，并在固定阶段内增加受约束语义判断，继续保留全文、字段来源和 Guardrails；当前没有请求真实 OCR、DeepSeek、OpenAI 或其他外部服务。

## V2 第 5 项实际验收（2026-11-20）

### 页面与业务交互

- 浏览器实际打开 `/workbench`：13 笔预置申请、三方企业、金额、融资到期日、会话核验状态和五类附件均可见。使用独立 API 8795 与前端 5173，测试写入 `data/step5-validation/`。
- 主案例页面任务 `0fec616d-a660-46ff-979b-7870d18b7709`：五阶段完成、8 个核验项；5 吻合、2 存疑、1 缺失。融资到期日 2024-06-15，发票逐票展示两张 600,000 元、有效合计 1,200,000 元，主体关系、采购佐证和期限依据可下钻。
- 实际展开主案例发票证据：10 条 OCR 引用和 2 条 Mock 工具记录可读。技术记录默认折叠。空原因时保存按钮禁用；发票项驳回成功，刷新后记录仍在，自动结论未被改写。
- 实际通过页面新增 `DEMO-UI-STEP5` 演示申请，融资到期日由 2024-06-15 编辑为 2024-06-20；使用“填入演示示例”保存贸易合同文本，刷新仍可读取，核验结果包含该文本字段和付款日依据。
- 实际验证 `APP-2024-002` 正常结论、采购“不适用”；`005` 的“待补件”筛选；`007` 工具失败时仅发票项降级“待人工核验”，其他项目正常完成，并展示 Mock 异常原因。
- `/eval` 实际运行 13/13，页面任务 `5e517c2a-ae53-4255-8832-6061a3db073e`，无答案差异；复跑 `4c4604f8-51cc-44f7-b411-7a11ac2a9a78` 实际完成并显示主案例“通过”。
- `/artifacts` 实际展示 6 个下载入口；最终逐一 HEAD 请求全部返回 200。
- 页面截图：`artifacts/step5-ui/main-case.jpg`、`artifacts/step5-ui/eval.jpg`。统一演示标识、指定配色、白色 12px 卡片及 180ms 状态色过渡已落实。

### 实际命令与结果

| 命令 | 实际结果 |
| --- | --- |
| `npm run typecheck` | web、server 均通过 |
| `npm run build` | web、server 均通过；显式使用 `vite.config.ts` |
| `SCF_API_BASE=http://127.0.0.1:8795/api node scripts/validate-v2-ui-api.mjs`（PowerShell 用 `$env:` 设置） | 通过：异步返回 running、初始快照立即可读、五阶段递增持久化、8 项结果、空原因拦截、逐项复核保存读取、同步入口兼容 |
| `node --import tsx scripts/validate-v2-engine.mjs` | 25 个引擎用例、13 项 API 检查通过；独立目录 `data/step3-validation-Vhzrp0/` |
| `npm run eval:run --workspace server -- --version prompt_v0.4 --rules rules_v0.3`（设置隔离 DATA_DIR） | 最终任务 `b0efffbb-8ca3-4b2f-86ec-de0d61598cb6`，13/13 完成、失败 0、答案差异 0 |
| `npm run eval:bundle --workspace server` | 已按最终源码同步导出离线包 |

最终评测文件实际在 `data/step5-validation/evals/b0efffbb-8ca3-4b2f-86ec-de0d61598cb6.json`（CLI 的 runFile 字段仍显示默认相对位置，使用 DATA_DIR 时以本处实际路径为准）。指标为字段准确率、核验项一致率、异常召回率各 100%；误报率、无证据结论占比各 0%；工具失败率 5%。全部为“演示判定，非真实模型指标”。

最终接口报告 `data/step5-validation/api-smoke.json`：异步任务 `2d9a5bc8-ca83-4022-9d01-20e99caa8af7`、同步任务 `00385168-9224-4c31-84f5-304b4904cbdf`，记录实测阶段快照与已保存复核编号。

### 本阶段文件与扩展说明

| 文件 | 改造原因 |
| --- | --- |
| `web/src/main.tsx` | 路由入口、导航及 V2 标识 |
| `web/src/workbench.tsx` | 申请录入编辑、到期日、五类附件文本保存及真实进度轮询 |
| `web/src/case.tsx` | 分组证据、六状态统计筛选、多票明细、默认折叠技术记录及逐项复核 |
| `web/src/shared.tsx` | 共享兼容类型、API 错误处理、金额/状态与固定 FSM 组件 |
| `web/src/admin.tsx` | 当前版本、13 样本评测/复跑及下载清单 |
| `web/src/styles.css` | 指定视觉规范、布局、表单与状态样式 |
| `web/vite.config.ts`、`web/package.json` | 可配置本地代理，显式使用 TS 配置，避免遗留生成 JS 配置遮蔽 |
| `server/src/index.ts` | 可选异步响应、已发送响应错误处理、启动失败如实报告 |
| `server/src/verification-engine.ts` | 初始任务成功落盘后的 onCreated 回调，不改变固定 FSM |
| `server/src/storage.ts` | Windows 原子替换遇短暂占用时最多重试 5 次，保留旧快照 |
| `scripts/validate-v2-ui-api.mjs` | 可复现的本地异步进度、同步兼容和人工复核验收 |
| `README.md`、`CHANGELOG.md`、`DELIVERY.md` | 页面操作、API 扩展、真实验收与边界 |
| `artifacts/offline-eval/`、`artifacts/step5-ui/`、`data/step5-validation/` | 同步交付包、浏览器截图与实际验收记录 |

本阶段无破坏性数据契约变更。`POST /api/verification?async=1` 是可选扩展；既有不带参数的 POST 保持同步。逐项复核继续使用可选 `itemId`，附件按既有 V2 Schema 记录 `manual` 来源。状态与证据来自后端，不依靠前端计时模拟。

### 联调发现与未执行范围

- 本地端口访问起初被沙箱以 EACCES 阻止，获准在沙箱外启动/联调后可访问。8787 已有旧 V1 服务；未停止它，改用 8795。遗留 `vite.config.js` 曾遮蔽 TS 代理配置，现启动命令显式指定 TS 配置。早期误连旧服务的任务不计入 V2 验收。
- 浏览器实际发现 Windows rename EPERM 短暂占用，失败任务 `ce30b9eb-09dc-447f-a184-2d3d2d1987f9` 及其中间结果仍保留。加入有限重试后重跑成功，接口验收也重新通过；永久存储失败仍会报错，未删除失败记录或改写成成功。
- 测试了演示示例/正文保存路径，未实际操作本地文件选择器读取 `.txt/.md` 分支；未逐一人工验收所有窄屏尺寸，也未把代码支持视为该项实际通过。
- PDF/图片仅可使用预置 Mock OCR；不支持新二进制文件的真实 OCR。异步任务不自动从进程退出中续跑，阶段记录仍可读取。
- 未重新安装依赖、未在独立机器重装离线包；本阶段未重试 Python WindowsApps 别名。未使用真实 OCR、MCP、LLM、企业/发票查询或生产数据库。

运行步骤、可选隔离端口和未来 OCR/LLM 替换位置已在 README 第 5 项说明中列出。整体跨阶段交付汇总留待第 6 项。

## V2 第 4 项实际验收（2026-11-20）

- `node scripts/generate-demo-data.mjs`：成功生成 scf-demo-v2.0 的 13 笔场景申请、65 份附件。数据契约、附件对应关系、OCR 引用偏移和六种状态覆盖检查通过；238 个标准字段含 2 个预期无法抽取字段。
- `npm run eval:run --workspace server -- --version prompt_v0.4 --rules rules_v0.3`：完成 13/13，104 个核验项全部一致，失败样本为空。最终完整任务 `6932994a-6e5e-4c28-83af-eb88d4a629fb`，结果见 `data/evals/`。
- 实测字段抽取准确率 100%、核验项一致率 100%、异常召回率 100%、误报率 0%、无证据结论率 0%；40 次 Mock 工具调用中 1 次失败、1 次超时，工具失败率 5%。业务 inconsistent 单独保留，不计调用失败。这些仅是演示判定，非真实模型指标。
- 主案例单样本复跑任务 `c68eb00f-826b-401a-bccb-64f0d63c0942` 成功，样本状态 passed；已验证同一数据版本修正引擎内容后仍可关联父任务，不误用旧内容基线。旧版本配置、未知样本编号均明确拒绝。
- `npm run eval:bundle --workspace server`：成功导出 32 项文件依赖清单，包含适配层和所有规则。包内完整评测任务 `be5e4074-6344-47b9-acd0-6848b083e697` 完成 13/13、无答案差异；执行时删除子进程中的 LLM Key，并设置不可用 HTTP/HTTPS 代理。随后再次导出以同步最终源码。
- `npm run typecheck` 与 `npm run build`：通过。后续最终编译检查结果以本阶段交付记录为准。
- `python scripts/run_eval.py --version prompt_v0.4 --rules rules_v0.3` 未能启动：本机 WindowsApps 的 python.exe 别名不可访问。已实际执行上面的等价 TypeScript/npm 入口，没有将 Python 入口报告为通过。
- 未在独立环境重新安装依赖，包内执行使用项目已有依赖；未接入外部服务。第 5 项将同步页面中的旧样本数量及版本选择器，本阶段不把页面状态作为验收结果。

## V2 第 3 项实际验收（2026-11-20）

- `npm run typecheck`：通过（web、server）。
- `npm run build`：通过（web、server）。
- `node --import tsx scripts/validate-v2-engine.mjs`：通过 25 个引擎用例和 13 项 API 检查。
- 验收目录：`data/step3-validation-CHpN2U/`；主案例核验任务：`3b2946c9-866d-4792-b59f-ba5ffa198ed4`，记录在该目录的 `runs/` 下。五阶段完成，合同主体吻合、合同金额吻合、发票汇总存疑、采购佐证吻合、物流日期存疑、债权确认缺失、融资到期日吻合；企业主体辅助核验吻合，整笔要求人工复核。
- API 实际验证：创建申请、重复编号拦截、读取编辑、追加读取附件、融资到期日必填校验、核验创建读取、空驳回原因拦截、非法核验项拦截、按核验项保存读取复核。确认核验使用提交快照而非忽略请求内容重新读取旧目录。
- 引擎实际验证包括多票合计、重复票号、不关联票据、缺失字段、缺引用片段、同附件候选冲突、采购不适用/待补件、物流早发、确权签章与确认主体、到期日依据缺失/冲突/发票账期推算、工具抛错、真实 5 秒超时及单笔 10 次调用上限。
- 首次本机 API 联调被沙箱以 `EACCES` 阻止；获准在沙箱外复跑上述本地脚本后通过。没有调用外部服务。
- 本阶段未重新生成演示数据、更新标准答案或运行全量离线评测；旧指标不适用于 V2，待第 4 项同步。页面改造与整体交付验收留待后续步骤。

以下为 V1 历史交付记录，不能作为 V2 验收或评测指标。

## 已实际执行并确认

- `npm run typecheck` 与 `npm run build` 已通过。
- 主案例 `APP-2024-001` 已通过 API 发起核验，生成任务 `98f612e2-757d-4077-861f-2cb4821662b2`；固定 FSM 有 5 个阶段，结论依次为合同吻合、发票存疑、物流存疑、债权凭证缺失、企业主体吻合。
- 空驳回原因被 API 以 `400 VALIDATION_ERROR` 拦截；含原因的驳回已写入 `data/reviews/98f612e2-757d-4077-861f-2cb4821662b2.json`。
- 完整 40 笔离线评测已执行，最近完整结果为 `data/evals/8b130921-cee3-40f1-bd84-1b2b3eb7b42c.json`：字段抽取准确率 100%、交叉核验召回率 100%、误报率 0%、无证据结论占比 0%、工具失败率 28.33%。
- API 单样本评测和复跑已执行：`52b0e0bf-147e-4be4-9135-2abd05ee0e91` → `3ff20a16-2b00-4ae2-9f83-9e95d2b150d1`，复跑状态为 `completed`，样本状态为 `passed`。
- 本地构建预览和 API 的 HTTP 连通性已确认：`127.0.0.1:4173/workbench`、`127.0.0.1:8787/api/applications` 均返回 200。
- 离线交付包已生成于 `artifacts/offline-eval/`，并含 18 项依赖清单 `manifest.json`。

## 浏览器演示结果

构建预览当前可通过 `http://127.0.0.1:4173/workbench` 访问。聊天内置浏览器与本机预览端口隔离，未将其页面渲染结果作为验收证据；请以本机浏览器操作结果为准。

## 待确认或未执行

- 独立目录中的 `npm install` 未在本次受限环境重新执行；交付包文件、包内路径和包内评测命令已经验证，复制到独立目录后需要由接收方安装其 `package.json` 所列依赖。
- 当前评测为同步离线任务，不提供人工取消按钮；因此没有伪造“取消”成功或失败状态。

## 演示边界

所有企业、申请、OCR、MCP 返回、规则、人工复核和指标均为演示数据。OCR 与 MCP 为本地模拟，核验与评测使用规则模拟判定器；不会调用真实 OCR、真实 MCP、真实工商/发票/物流服务或 LLM。
