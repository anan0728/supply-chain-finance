import { runVerification } from './verification-engine.js';
import { storageFilePath } from './storage.js';
const applicationId = process.argv[2] ?? 'APP-2024-001';
try {
  const task = await runVerification(applicationId);
  console.log(JSON.stringify({ taskId: task.taskId, status: task.status, stage: task.stage, decision: task.result?.decision, runFile: storageFilePath('runs', task.taskId) }, null, 2));
  if (task.status === 'failed' || task.result?.decision === 'unavailable') process.exitCode = 1;
} catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
