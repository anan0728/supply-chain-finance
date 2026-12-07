import type { Attachment, Item } from './shared';

// Relevant materials are determined by the check, including files with missing fields.
export function relevantAttachments(item: Pick<Item, 'itemId' | 'documentType'>, attachments: Attachment[] = []) {
  const types = item.itemId === 'finance_maturity_date' ? ['trade_contract', 'invoice', 'receivable_confirmation']
    : item.itemId === 'logistics_date' ? ['trade_contract', 'logistics_document']
    : [item.documentType];
  const byId = new Map<string, Attachment>();
  for (const file of attachments) {
    if (types.includes(file.documentType) && !byId.has(file.attachmentId)) byId.set(file.attachmentId, file);
  }
  return [...byId.values()];
}
