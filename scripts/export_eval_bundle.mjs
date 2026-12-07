import { cp, mkdir, readdir, writeFile } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2), outputIndex = args.indexOf('--out');
if (outputIndex >= 0 && !args[outputIndex + 1]) throw Error('--out 需要一个项目 artifacts 下的目录');
const out = resolve(root, outputIndex >= 0 ? args[outputIndex + 1] : 'artifacts/offline-eval');
const withinArtifacts = relative(resolve(root, 'artifacts'), out);
if (!withinArtifacts || withinArtifacts.startsWith('..') || isAbsolute(withinArtifacts)) throw Error('交付输出目录须位于项目 artifacts 下');
const files = ['scripts/run_eval.ts', 'scripts/run_eval.py', 'server/src/evaluation-engine.ts', 'server/src/verification-engine.ts',
  'server/src/mcp-tools.ts', 'server/src/rule-retriever.ts', 'server/src/contracts.ts', 'server/src/extraction-providers.ts',
  'server/src/document-fields.ts', 'server/src/attachment-text.ts', 'server/src/storage.ts', 'data/cases/applications.json', 'data/cases/standard_answers.json',
  'data/cases/COVERAGE.md', 'data/ocr/ocr_extractions.json', 'data/mcp/simulated_responses.json', 'configs/version_metadata.json',
  'configs/prompt_v0.4.yaml', 'configs/rules_v0.3.yaml',
  ...(await readdir(resolve(root, 'data/rules'))).filter(name => name.endsWith('.json')).sort().map(name => 'data/rules/' + name)];
await mkdir(out, { recursive: true });
for (const path of files) { await mkdir(dirname(resolve(out, path)), { recursive: true }); await cp(resolve(root, path), resolve(out, path)); }
await writeFile(resolve(out, 'package.json'), JSON.stringify({ name: 'scf-offline-eval-bundle', private: true, type: 'module',
  scripts: { eval: 'tsx scripts/run_eval.ts' }, dependencies: { zod: '^3.24.2' }, devDependencies: { tsx: '^4.19.3', typescript: '^5.7.3', '@types/node': '^22.13.10' } }, null, 2) + '\n');
await writeFile(resolve(out, 'README.md'), '# V2 离线评测交付物\n\n演示判定，非真实模型指标。13 笔本地合成样本，Mock OCR / Mock MCP / 规则模拟判定器；执行不访问网络，不需要 LLM Key。\n\n先在可联网环境安装依赖（npm install），之后可断网执行：\n\n```bash\nnpm run eval -- --version prompt_v0.4 --rules rules_v0.3\n```\n\n结果保存到 data/evals；失败或答案不一致时命令退出码非零。交付包不包含人工录入的 user_applications.json 或历史 runs/evals。manifest.json 列明当前交付依赖，旧配置不是可执行历史引擎。\n');
await writeFile(resolve(out, 'manifest.json'), JSON.stringify({ dataLabel: '演示数据：V2 离线评测依赖清单。', datasetId: 'scf-demo-v2.0',
  files: ['README.md', 'package.json', ...files] }, null, 2) + '\n');
console.log('Offline evaluation bundle exported: ' + out);
