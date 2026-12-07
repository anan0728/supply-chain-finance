import { runEvaluation } from '../server/src/evaluation-engine.js';
import { storageFilePath } from '../server/src/storage.js';
const args = process.argv.slice(2);
const value = (flag: string, fallback?: string) => args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback;
const csv = args.includes('--samples') ? (value('--samples') ?? '') : undefined;
(async()=>{try{const task=await runEvaluation({promptVersion:value('--version','prompt_v0.4')!,rulesVersion:value('--rules','rules_v0.3')!,rerunOf:value('--rerun-of'),sampleIds:csv?.split(',').filter(Boolean)});console.log(JSON.stringify({evalTaskId:task.evalTaskId,status:task.status,runFile:storageFilePath('evals',task.evalTaskId),metrics:task.summary?.metrics,failures:task.evaluation?.failureSampleIds,baseline:task.evaluation?.baselineDecision,dataLabel:task.evaluation?.dataLabel},null,2));if(task.status!=='completed'||task.evaluation?.failureSampleIds.length)process.exitCode=1;}catch(e){console.error(e instanceof Error?e.message:e);process.exitCode=1}})();
