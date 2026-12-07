type Item = { itemId: string; status: string; requiresManualReview?: boolean };
type Decision = { itemId?: string; action: string };
type Task = { status: string; result?: { decision?: string }; execution?: { verificationItems: Item[] } };

export function needsReview(item: Item) {
  return !!item.requiresManualReview || !['吻合', '不适用'].includes(item.status);
}

export function reviewWorkflow(task: Task, records: Decision[]) {
  const items = (task.execution?.verificationItems ?? []).filter(needsReview);
  const decisions = records.filter(record => record.action === 'approve' || record.action === 'reject');
  const taskReviewed = decisions.some(record => !record.itemId);
  const reviewedIds = new Set(decisions.map(record => record.itemId));
  const pendingIds = items.filter(item => !taskReviewed && !reviewedIds.has(item.itemId)).map(item => item.itemId);
  const ready = task.status === 'completed' || task.status === 'needs_review';
  const noReview = task.status === 'completed' && task.result?.decision === 'pass' && !items.length;
  const finished = ready && !pendingIds.length && (taskReviewed || items.length > 0);
  const status = noReview ? '无需核验' : finished ? '已核验' : '待人工核验';
  return { status, pendingIds, ready, reviewedIds } as const;
}
