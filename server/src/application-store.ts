import { applicationSchema, type Attachment, type FinancingApplication } from './contracts.js';
import { applicationDate, financingDays } from './application-dates.js';
import { loadApplications } from './verification-engine.js';
import { readJson, writeJson } from './storage.js';
import { discardOriginal, saveOriginal } from './attachment-files.js';
import { maxTextBytes, recognizedText, textRevision } from './attachment-text.js';

let mutations: Promise<unknown> = Promise.resolve();
function mutate<T>(update: () => Promise<T>) {
  const operation = mutations.then(update);
  mutations = operation.catch(() => undefined);
  return operation;
}

async function persistApplication(application: FinancingApplication) {
  const local = await readJson<{ samples: FinancingApplication[] }>('cases', 'user_applications') ?? { samples: [] };
  const samples = [...local.samples.filter(app => app.applicationId !== application.applicationId), application];
  await writeJson('cases', 'user_applications', { ...local, dataLabel: '演示数据：本地申请覆盖层', samples });
  return application;
}

function checkTextSize(text: string) {
  if (Buffer.byteLength(text, 'utf8') > maxTextBytes) throw Error('TEXT_TOO_LARGE');
}

function initialAttachment(file: Attachment): Attachment {
  checkTextSize(file.extractedText);
  return { ...file, ocrText: undefined, textRevision: { version: 1, source: file.source, updatedAt: new Date().toISOString() } };
}

function reviseText(file: Attachment, text: string, expectedVersion: number, operator?: string): Attachment {
  if (file.extractedText === text) return file;
  checkTextSize(text);
  const revision = textRevision(file);
  if (revision.version !== expectedVersion) throw Error('TEXT_VERSION_CONFLICT');
  return { ...file, ocrText: recognizedText(file), extractedText: text, extractedFields: [], extractionStatus: 'pending', extractionError: undefined,
    textRevision: { version: revision.version + 1, source: 'manual_correction', updatedAt: new Date().toISOString(), updatedBy: operator?.trim() || undefined } };
}

export function saveApplication(input: unknown, create: boolean, keepAttachments = false): Promise<FinancingApplication> {
  return mutate(async () => {
    const application = applicationSchema.parse(input);
    const existing = (await loadApplications()).find(app => app.applicationId === application.applicationId);
    if (create && existing) throw Error('APPLICATION_EXISTS');
    if (!create && !existing) throw Error('APPLICATION_NOT_FOUND');

    const submittedAt = create ? new Date().toISOString() : existing?.submittedAt;
    const term = financingDays(applicationDate(submittedAt), application.financeMaturityDate);
    if (term !== undefined && term <= 0 && (create || application.financeMaturityDate !== existing?.financeMaturityDate))
      throw Error('MATURITY_NOT_AFTER_APPLICATION');

    const attachments = keepAttachments && existing ? existing.attachments : application.attachments?.map(file => {
      const saved = existing?.attachments?.find(doc => doc.attachmentId === file.attachmentId);
      if (!saved) return initialAttachment(file);
      if (file.extractedText !== saved.extractedText) return reviseText(saved, file.extractedText, textRevision(file).version);
      // A full-application update must not replace a corrected text's provenance or resurrect old fields.
      return textRevision(saved).version > 1 ? saved : {
        ...file, source: saved.source, originalFile: saved.originalFile, ocrText: saved.ocrText, textRevision: saved.textRevision
      };
    });
    return persistApplication({
      ...application, attachments, submittedAt, financeTermDays: term !== undefined && term > 0 ? term : undefined,
      applicationSource: create ? 'manual' : existing?.applicationSource
    });
  });
}

export function appendApplicationAttachment(input: Attachment, bytes?: Buffer) {
  return mutate(async () => {
    const attachment = initialAttachment(input);
    const application = (await loadApplications()).find(app => app.applicationId === attachment.applicationId);
    if (!application) throw Error('APPLICATION_NOT_FOUND');
    const attachments = application.attachments ?? [];
    if (attachments.some(saved => saved.attachmentId === attachment.attachmentId)) throw Error('ATTACHMENT_EXISTS');
    if (bytes) await saveOriginal(attachment, bytes);
    try { return await persistApplication({ ...application, attachments: [...attachments, attachment] }); }
    catch (cause) { if (bytes) await discardOriginal(attachment); throw cause; }
  });
}

export function updateAttachmentText(applicationId: string, attachmentId: string, text: string, expectedVersion: number, operator?: string) {
  return mutate(async () => {
    const application = (await loadApplications()).find(app => app.applicationId === applicationId);
    if (!application) throw Error('APPLICATION_NOT_FOUND');
    const attachments = application.attachments ?? [];
    const index = attachments.findIndex(file => file.attachmentId === attachmentId);
    if (index < 0) throw Error('ATTACHMENT_NOT_FOUND');
    const attachment = reviseText(attachments[index], text, expectedVersion, operator);
    const changed = attachment !== attachments[index];
    if (changed) await persistApplication({ ...application, attachments: attachments.map((file, i) => i === index ? attachment : file) });
    return { attachment, changed };
  });
}
