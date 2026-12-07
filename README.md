# 供应链金融贸易背景真实性核验 Demo V2

## 最终验收与交付

V2 包含 13 笔合成样本、六项业务核验和一项企业主体辅助核验，保留固定 FSM 与历史记录。默认使用演示模式，工作台支持配置腾讯云 OCR。

最终实际执行：类型检查与构建通过，主案例要求人工处理，13/13 离线评测无答案差异；25 个引擎用例、13 项 API 回归及构建后服务的 37 项交付检查通过。指标仅为“演示判定，非真实模型指标”。详细结果、文件清单和未执行范围见 [DELIVERY.md](DELIVERY.md)。

```powershell
npm run typecheck
npm run build
npm run verify --workspace server -- APP-2024-001
npm run eval:run --workspace server -- --version prompt_v0.4 --rules rules_v0.3
node --import tsx scripts/validate-v2-engine.mjs
node scripts/validate-v2-delivery.mjs
```

最终交付验收脚本启动构建后的服务，默认使用 8797（可通过 SCF_DELIVERY_PORT 改），完成后自动停止；测试创建/读取/复核、旧请求兼容、服务重启持久化及隔离评测历史。报告保存在 `data/step6-validation/api-*/report.json`。

离线评测干净包：`artifacts/offline-eval-v2-final.zip`。包含 manifest 中的 32 项依赖及 manifest 本身，共 33 个文件，不包含人工覆盖层和历史运行。包内 13 笔评测已实际通过；未在独立机器重装依赖。它是评测包，完整前后端仍位于本项目。

```powershell
npm run eval:bundle --workspace server -- --out artifacts/offline-eval-v2-final
```

`--out` 以项目根目录为基准，限定在 artifacts 下。默认导出目录用于兼容现有下载入口，不自动删除其中原有的历史文件；对外交付优先使用上述干净 ZIP。解压后先在可联网环境安装 package.json 依赖，随后可断网运行 `npm run eval -- --version prompt_v0.4 --rules rules_v0.3`。

### V2 契约摘要

| 对象 | 字段与兼容行为 |
| --- | --- |
| 申请 | applicationId、三方企业、financingAmount、必填 financeMaturityDate、goodsDescription、currency、demoData。submittedAt 由服务端首次提交时写入。financeTermDays 按北京时间的申请日与到期日计算自然日差。creditTermDays 为可选贸易账期 |
| 兼容字段 | 保留 applicantName、trade、metadata。新 V2 请求可省略旧 applicantName/trade 并生成兼容值；完整 V1 请求仍接受，旧记录缺到期日时待人工核验 |
| 附件 | attachmentId、applicationId、documentType、fileName、source、extractedText、extractedFields、extractionStatus、可选 extractionError、demoData；附件须属于申请且编号唯一 |
| 逐项结果 | ID/名称、六种状态、申请值/单据值、比对字段、OCR 引用、工具返回/异常、规则来源/生效日期/版本、Prompt 版本、原因与演示标识 |
| 复核 | itemId 为可选扩展；不传时保留任务级复核兼容；人工决定单独保存，不覆盖自动结论 |

完整契约在 `server/src/contracts.ts`。工作台附件为贸易合同、发票、交货单、债权确认材料。交货单沿用 `logistics_document` 编码，历史采购佐证仍可读取。状态为“吻合、存疑、缺失、待补件、待人工核验、不适用”。

`GET /api/evals` 按当前 DATA_DIR 返回评测历史，目录尚不存在时返回空列表。CLI 与持久化层共用路径解析，输出实际绝对结果路径。DATA_DIR 省略时默认使用项目 data；相对路径按进程工作目录解析，建议设绝对路径。

异步任务仍在本地服务进程内执行，退出后记录可读，但不自动续跑。本 Demo 不包含生产鉴权、多进程数据库事务或真实外部核验，不能将“吻合”当成真实授信决定。

## 页面与演示操作

业务流程为：人工录入融资申请（融资到期日必填）→添加贸易背景附件→Mock OCR/规则结构化抽取→固定 FSM 比对与 Mock 工具核验→生成逐项证据→审核人员采纳或驳回。

- `/workbench` 左侧按「待人工核验」「无需核验」「已核验」分为三个标签页，分别显示申请笔数。每页内「录入」排在「MOCK」之前，同一来源按提交时间倒序。融资期限（天）按原申请日和到期日计算，贸易账期（天）独立展示。
- `/case/:taskId` 的各模块和逐项证据卡可独立折叠。「人工核验结果」集中展示保存的决定、审核人、时间和原因。需要人工核验的证据卡在自动结果后展示最新人工决定，只有整笔决定的历史任务会标明「整笔」。待处理项可分别采纳或驳回，必须填写复核原因。
- `/eval` 默认运行全部 13 笔合成案例。选择“部分案例”可按编号、关键词、业务主题、预期核验状态和上次评测结果筛选，跨筛选保留勾选。点击“清空已选”会同时清空勾选、筛选条件和结果列表。可重新筛选或点击“显示全部案例”。结果页显示本次范围、编号及逐笔证据。
- `/artifacts`：下载离线包说明、依赖清单和评测入口，复制当前 V2 命令。

推荐演示顺序：主案例 `APP-2024-001`（发票、交货单日期存疑及确权缺失）→`002`（正常）→`005`（上一手与核心企业不同）→`007`（工具失败、其余核验继续）。也可以新增独立演示申请，填写到期日并上传本地附件，再发起核验。

四类资料均可上传 PDF、PNG、JPG、JPEG 和 Word（.doc、.docx），每份最多 5 MB。上传后点击文件名可下载原件。上传 TXT、MD 时直接使用文件内容作为核验用正文，单份上限为 1 MiB（UTF-8 字节）。

### 启用腾讯云 OCR

1. 在项目根目录从 `.env.example` 创建自己的 `.env`。设置 `OCR_PROVIDER=tencent`，填入开通了腾讯云文字识别服务的 `TENCENTCLOUD_SECRET_ID`、`TENCENTCLOUD_SECRET_KEY`。使用临时凭证时同时填入 `TENCENTCLOUD_SESSION_TOKEN`。如有指定地域，可填 `TENCENTCLOUD_REGION`。
2. 重启后端，在工作台上传 PDF、PNG、JPG 或 JPEG 后点击「核验」。服务端将原件发送至腾讯云。PDF 逐页调用，每张发票单独上传。Word 可转为 PDF 供识别，或通过「查看正文」手工补录。
3. 在核验结果的「核验使用的附件正文」查看识别结果和腾讯云请求编号。发票接口返回票面字段，页面按字段展示。通用抽取同时请求识别全文和结构化字段。经腾讯云 OCR 的交货单与发票使用识别字段做规则比对。预置样本与离线评测继续走 Mock OCR。

| 材料 | 腾讯云接口 | 抽取字段 |
|---|---|---|
| 发票 | `VatInvoiceOCR` | 发票号码、价税合计、销售方、购买方、开票日期 |
| 贸易合同 | `ExtractDocMulti`，`ConfigId=General` | 卖方名称、买方名称、合同编号、含税合同总金额、合同签订日期、合同付款到期日 |
| 交货单 | `ExtractDocMulti`，`ConfigId=General` | 发货日期、收货方名称 |
| 债权确认材料 | `ExtractDocMulti`，`ConfigId=General` | 确认主体名称、确权签章状态、债权到期日 |

三类通用文档各自通过 `NewItemNames` 发送字段定义。代码位于 `server/src/tencent-ocr-provider.ts`。[增值税发票识别](https://cloud.tencent.com/document/product/866/36210) · [文档抽取（多模态版）](https://cloud.tencent.com/document/product/866/119451)

### 启用 DeepSeek 字段补充

在项目根目录的 `.env` 中设置 `LLM_PROVIDER=deepseek` 并填写 `DEEPSEEK_API_KEY`，然后重启后端。核验时，腾讯云 OCR 或人工正文的关键字段缺失、存在冲突时，服务端向 DeepSeek 发送该附件正文和待处理字段，使用 `deepseek-flash` 的 JSON 输出与非思考模式。服务端验证字段类型、原文引用和内容；无法确认的字段保留待人工核验。模型返回的字段在证据中标记来源，结果页显示调用状态。

演示样本和离线评测继续使用本地模拟抽取。调用失败保留已有字段与错误信息，可在工作台重新核验。DeepSeek 接收的文本包含相关单据正文。[DeepSeek JSON 输出文档](https://api-docs.deepseek.com/zh-cn/guides/json_mode/)

在工作台点击附件旁的「查看正文」，可切换只读识别原文与核验用正文、最大化阅读并查找关键词。可在查看器内编辑正文。校对保存会递增正文版本，记录时间与填写的校对人。下次核验从该版正文重新抽取字段与引用。结果页「核验使用的附件正文」及各项证据引用均可打开当时的只读快照。历史记录缺少版本信息时按原快照展示。

页面使用 `POST /api/verification?async=1`，初始快照落盘后返回任务编号，再轮询既有 GET 接口的真实阶段结果。原 `POST /api/verification` 保留同步返回行为。异步任务在本地进程执行，进程退出后可读取已有阶段记录。

工作台用 `GET /api/applications?include=verification` 读取当前申请的处理状态。未核验、待处理或资料发生变更时显示「待人工核验」，点击「核验」会复用当前任务或核验新资料。所有适用项自动吻合时显示「无需核验」。异常项全部采纳或驳回后显示「已核验」。后两种状态直接查看结果，处理记录可回看。固定 FSM 各阶段显示实际结束时间（北京时间）。

结果页内的《贸易背景核验规则集》是本项目为演示编写的规则片段。检索器从 `data/rules/` 读取 JSON，按关键词、文档类型和核验项排序，固定 FSM 执行对应判定。技术过程可展开查看该版本的本地 Prompt 配置、比对字段、证据和 Mock 工具返回。当前执行方式是规则模拟，模板用于说明约束和排查版本问题。

若默认 8787 端口已被旧服务占用，可在 PowerShell 中指定独立端口及代理：

```powershell
$env:PORT='8795'
$env:SCF_API_TARGET='http://127.0.0.1:8795'
# 可选：将测试写入隔离目录，预置 13 笔样本仍照常读取
$env:DATA_DIR='D:\AI_project\codex\供应链金融辅助决策\data\step5-validation'
npm run dev
```

前端默认 5173，若已被占用，以 Vite 实际输出为准。开发、构建和预览显式使用 `web/vite.config.ts`，避免遗留生成的 `.js` 配置覆盖代理设置。保持上述服务运行时，可执行异步接口验收：

```powershell
$env:SCF_API_BASE='http://127.0.0.1:8795/api'
node scripts/validate-v2-ui-api.mjs
```

实际验收记录与未执行范围见 [DELIVERY.md](DELIVERY.md)，页面截图见 `artifacts/step5-ui/`。

## 后端核验与 API

V2 保持“字段抽取 → 字段对齐 → 交叉比对 → 工具核验 → 结论汇总”五阶段，使用本地 Mock OCR、Mock MCP 和规则模拟判定器。结果包含合同主体、合同金额、多发票有效金额合计、交货单日期、债权确认、融资到期日六项业务检查，并保留 V1 的企业主体辅助检查。

合同金额存在任何差异均要求人工确认；发票按号码去重，只有金额、日期、买卖主体可读且可关联的发票计入汇总。融资到期日逐项比较合同付款日、债权到期日和发票开票日期加账期，不同来源冲突或依据不足时要求人工核验。缺失或待补件结论引用实际附件清单；规则来源本身不能作为业务事实证据。

既有核验、任务读取、人工复核接口继续可用。新增或扩展：

- `POST /api/applications`：新增本地演示申请；原生 V2 申请的融资到期日必填。
- `GET /api/applications/:applicationId`、`PUT /api/applications/:applicationId`：读取、编辑申请。编辑预置案例保存在本地覆盖层，保留原合成样本。
- `GET /api/applications/:applicationId/attachments`、`POST /api/applications/:applicationId/attachments` 读取或追加附件。上传原件时附加 `fileBase64`，服务返回文件摘要和长度。`GET /api/applications/:applicationId/attachments/:attachmentId/file` 下载原件。
- `PUT /api/applications/:applicationId/attachments/:attachmentId/text` 提交 `text`、`expectedVersion` 和可选的 `operator`。相同正文保持原版本，冲突返回 409，超限返回 413。附件的 `extractedText` 保留为有效核验正文，可选 `ocrText` 保存识别原文，`textRevision` 记录版本及来源。工作台按申请编号发起核验，服务端读取已保存的正文。
- `POST /api/verification`：使用本次提交的申请快照；单笔调用至多 10 次，逐次保存工具结果，异常不阻断其他项目。
- `POST /api/review/:taskId`：可选 `itemId` 关联具体核验项；旧请求仍兼容，驳回原因不可为空。人工决定不覆盖自动核验结论。

异常、超时与中间记录保存在 `data/runs/`。设置 `DATA_DIR` 可将本地写入隔离到指定目录；演示申请覆盖层保存在该目录的 `cases/user_applications.json`。

运行本阶段验收：

```bash
npm run typecheck
npm run build
node --import tsx scripts/validate-v2-engine.mjs
```

验收脚本在 `data/step3-validation-*` 中保存独立记录，临时使用本机 8793 端口。第 4 项已将样本、标准答案和离线评测同步为 V2。旧交付记录仅供历史参考。

本项目是“贸易背景真实性交叉核验”B 端 SaaS 本地 Demo，包含固定 FSM 核验、人工复核、离线评测和交付物导出。所有内容均为演示数据；不包含真实 OCR、真实 MCP 或真实外部查询。

## 启动

```bash
npm install
npm run dev
```

前端地址为 `http://localhost:5173`，API 地址为 `http://localhost:8787`。可复制 `.env.example` 为 `.env` 后调整端口；服务端从 `server/` 目录加载环境变量时建议直接设置系统环境变量。

可访问页面：`/workbench`、`/case/:taskId`、`/eval`、`/artifacts`。

## API 与数据契约

契约定义位于 `server/src/contracts.ts`（Zod Schema 同时生成 TypeScript 类型）。持久化任务会以格式化 JSON 写入 `data/runs/` 和 `data/evals/`，使用同目录临时文件后原子改名，避免半写入数据。

| 接口 | 当前行为 |
| --- | --- |
| `GET /api/applications` | 返回本地合成融资申请目录（演示数据） |
| `POST /api/verification` | 校验申请并运行本地固定 FSM，返回稳定任务 UUID |
| `GET /api/verification/:taskId` | 返回保存任务；不存在时为 `404 TASK_NOT_FOUND` |
| `GET /api/review/:taskId` | 返回该任务已保存的人工复核记录 |
| `POST /api/review/:taskId` | 校验并保存人工采纳/驳回复核记录 |
| `GET /api/eval/cases` | 获取可运行案例、各主题的预期状态和该案例在当前数据集的上次评测结果 |
| `POST /api/eval` | `configuration.sampleScope` 可为 `all` 或 `selected`，后者须附非空 `sampleIds`。兼容旧请求单独传入非空 `sampleIds` 运行子集。两项均省略时运行全部。继续支持 `promptVersion`、`rulesVersion`、`rerunOf` |
| `GET /api/eval/:evalTaskId` | 返回保存任务；不存在时为 `404 EVAL_TASK_NOT_FOUND` |

统一错误体为 `{ "error": { "code", "message", "details?" } }`。输入 payload 的完整字段见上述 Schema；未来模块应保留其中核心字段，而非另建不兼容格式。

## 演示边界与验收

固定 FSM、人工复核、离线评测均已实现，但均使用本地合成数据和规则模拟判定器。实际执行记录、浏览器验证边界和独立交付物注意事项见 [DELIVERY.md](DELIVERY.md)。

## 本地 MCP 模拟与规则检索

`server/src/mcp-tools.ts` 导出 `query_business_registry`、`verify_invoice`、`query_logistics`。三者均接收带 `applicationId` 的对象，返回统一 `ToolCallRecord`：包含输入、预置响应、状态、耗时、失败原因与 `manualReviewRequired`，供证据链直接写入。工具只读取 `data/mcp/simulated_responses.json`，5 秒以上的预置耗时会返回 `timeout` 和“待人工核验”。

`server/src/rule-retriever.ts` 导出 `retrieve_rules`；传入 `query`、可选 `documentType`、`verificationItem` 和不超过 5 的 `limit`，返回稳定排序的本地关键词 Top-N 规则片段及来源、生效日期和版本。当前没有本地向量依赖，因此显式使用 `fallback: "keyword"`。

```bash
npm run demo:mcp --workspace server
```

## 固定 FSM 核验引擎

运行单笔离线核验：

```bash
npm run verify --workspace server -- APP-2024-001
```

`server/src/verification-engine.ts` 导出 `runVerification(applicationId)`，按“字段抽取 → 字段对齐 → 交叉比对 → 工具核验 → 结论汇总”固定流程运行。每一阶段都会将可恢复的中间结果原子写入 `data/runs/<taskId>.json`。任务文件中的 `execution` 包含阶段结果、逐项核验、证据项和证据链，可由 API 的既有 `GET /api/verification/:taskId` 直接读取。

## 离线评测

```bash
npm run eval:run --workspace server -- --version prompt_v0.4 --rules rules_v0.3
# 等价入口：python scripts/run_eval.py --version prompt_v0.4 --rules rules_v0.3
```

评测默认逐笔运行 13 个本地样本。命令行可用 `--samples APP-2024-001,APP-2024-002,APP-2024-013` 只运行三笔，显式空选会报错。任务将运行范围、案例编号、逐样本的期望与实际结果、关联核验任务、工具状态和指标写入 `data/evals/<evalTaskId>.json`。复跑可用 `--rerun-of <evalTaskId>`，结果记录原任务编号和本次通过的样本。

可通过 `/eval` 发起并查看当前浏览器会话的评测，或在 `/artifacts` 下载交付物清单。生成独立交付包：

```bash
npm run eval:bundle --workspace server
```

将 `artifacts/offline-eval` 复制到独立目录后，执行其中 README 所列的 `npm install` 和评测命令。

## 最小数据集与评测口径

当前为 `scf-demo-v2.0`，保留 13 笔场景样本；覆盖正常、多票汇总、金额不足、缺资料、待补件、OCR 缺字段、工具失败/超时、主体不符、发票关联不明、到期日异常/依据不足及重复发票。具体映射见 [COVERAGE.md](data/cases/COVERAGE.md)。

`node scripts/generate-demo-data.mjs` 从本地场景定义重新生成申请、OCR、MCP 和预先编写的标准答案。它覆盖上述四个合成数据文件，保留人工申请覆盖层与历史运行记录。OCR 包含可核对的字符偏移和页码，每张发票的 Mock 查询按票号关联。

评测逐一核对 238 个标准字段（含 2 个预期无法抽取的字段）和 104 个核验项，同时检查融资到期日、总体状态和决定。字段抽取准确率与核验项一致率分别计算；“不适用”不算异常，Mock 的业务不一致 `inconsistent` 不计为调用失败。失败、超时、阶段结果及每个样本的评测进度落盘。

评测记录冻结样本编号集合和数据、规则、配置、引擎源码的 SHA-256 指纹。只有内容相同且没有差异的成功任务能作为比较基线；修正后复跑保留父任务关系，但新内容不会误用旧基线。当前模拟引擎只支持 `prompt_v0.4 / rules_v0.3`；旧版本文件和任务仍可读取，不宣称执行旧引擎。

```bash
npm run eval:run --workspace server -- --version prompt_v0.4 --rules rules_v0.3
npm run eval:run --workspace server -- --version prompt_v0.4 --rules rules_v0.3 --samples APP-2024-001 --rerun-of <evalTaskId>
npm run eval:bundle --workspace server
```

当前评测页已同步以上 V2 版本与样本口径。离线包复用项目依赖验证已通过，尚未在完全独立环境重新安装依赖。所有指标均为“演示判定，非真实模型指标”。

