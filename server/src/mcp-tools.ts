import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const DATA_LABEL = '演示数据：本工具只读取本地预置 MCP 返回，不访问真实外部服务。';
const TIMEOUT_MS = 5_000;
const mcpFile = fileURLToPath(new URL('../../data/mcp/simulated_responses.json', import.meta.url));

export const businessRegistryInputSchema = z.object({ applicationId: z.string().min(1), enterpriseName: z.string().min(1) });
export const invoiceInputSchema = z.object({ applicationId: z.string().min(1), invoiceNo: z.string().min(1) });
export const logisticsInputSchema = z.object({ applicationId: z.string().min(1), shipmentNo: z.string().min(1).optional() });
export const toolCallRecordSchema = z.object({
  tool: z.enum(['query_business_registry', 'verify_invoice', 'query_logistics']),
  input: z.record(z.unknown()), status: z.enum(['success', 'inconsistent', 'timeout', 'failed', 'not_found']),
  response: z.unknown().nullable(), durationMs: z.number().nonnegative(), configuredLatencyMs: z.number().nonnegative().optional(),
  dataLabel: z.string(), manualReviewRequired: z.boolean(), failureReason: z.string().optional(), error: z.object({ code: z.string(), message: z.string() }).optional()
});
export type ToolCallRecord = z.infer<typeof toolCallRecordSchema>;
type StoredResponse = { tool: string; invoiceNo?: string; status: 'success' | 'inconsistent' | 'timeout' | 'failed'; latencyMs: number; data: unknown; error: { code: string; message: string } | null };
type Dataset = { records: Array<{ applicationId: string; responses: StoredResponse[] }> };

async function dataset(): Promise<Dataset> { return JSON.parse(await readFile(mcpFile, 'utf8')) as Dataset; }
function failure(tool: ToolCallRecord['tool'], input: Record<string, unknown>, status: 'timeout' | 'failed' | 'not_found', reason: string, durationMs: number, code: string): ToolCallRecord {
  return { tool, input, status, response: null, durationMs, dataLabel: DATA_LABEL, manualReviewRequired: true, failureReason: reason, error: { code, message: reason } };
}
async function call(tool: ToolCallRecord['tool'], storedTool: string, input: Record<string, unknown>): Promise<ToolCallRecord> {
  const started = performance.now();
  try {
    const record = (await dataset()).records.find(row => row.applicationId === input.applicationId);
    const candidates = record?.responses.filter(row => row.tool === storedTool) ?? [];
    const result = storedTool !== 'invoice_check' ? candidates[0] : candidates.find(row =>
      (row.invoiceNo ?? (row.data as { invoiceNo?: unknown } | null)?.invoiceNo) === input.invoiceNo) ??
      (candidates.length === 1 && !candidates[0].invoiceNo && !candidates[0].data ? candidates[0] : undefined);
    if (!result) return failure(tool, input, 'not_found', '未找到对应的本地演示工具返回，待人工核验。', Math.round(performance.now() - started), 'DEMO_RESULT_NOT_FOUND');
    if (result.status === 'timeout' || result.latencyMs >= TIMEOUT_MS) return { ...failure(tool, input, 'timeout', `模拟工具超过 ${TIMEOUT_MS}ms 超时阈值，待人工核验。`, TIMEOUT_MS, 'TOOL_TIMEOUT'), configuredLatencyMs: result.latencyMs };
    if (result.status === 'failed') return failure(tool, input, 'failed', result.error?.message ?? '模拟工具失败，待人工核验。', Math.round(performance.now() - started), result.error?.code ?? 'TOOL_FAILED');
    return { tool, input, status: result.status, response: result.data, durationMs: Math.round(performance.now() - started), configuredLatencyMs: result.latencyMs, dataLabel: DATA_LABEL, manualReviewRequired: result.status !== 'success', ...(result.status === 'inconsistent' ? { failureReason: '预置返回与业务单据存在不一致，待人工核验。' } : {}) };
  } catch (error) {
    return failure(tool, input, 'failed', '读取本地演示数据失败，待人工核验。', Math.round(performance.now() - started), 'DEMO_DATA_READ_FAILED');
  }
}
export async function query_business_registry(input: z.input<typeof businessRegistryInputSchema>): Promise<ToolCallRecord> { const parsed = businessRegistryInputSchema.safeParse(input); return parsed.success ? call('query_business_registry', 'enterprise_registry', parsed.data) : failure('query_business_registry', input as Record<string, unknown>, 'failed', '工具输入不合法，待人工核验。', 0, 'INPUT_VALIDATION_ERROR'); }
export async function verify_invoice(input: z.input<typeof invoiceInputSchema>): Promise<ToolCallRecord> { const parsed = invoiceInputSchema.safeParse(input); return parsed.success ? call('verify_invoice', 'invoice_check', parsed.data) : failure('verify_invoice', input as Record<string, unknown>, 'failed', '工具输入不合法，待人工核验。', 0, 'INPUT_VALIDATION_ERROR'); }
export async function query_logistics(input: z.input<typeof logisticsInputSchema>): Promise<ToolCallRecord> { const parsed = logisticsInputSchema.safeParse(input); return parsed.success ? call('query_logistics', 'logistics_trace', parsed.data) : failure('query_logistics', input as Record<string, unknown>, 'failed', '工具输入不合法，待人工核验。', 0, 'INPUT_VALIDATION_ERROR'); }
export { TIMEOUT_MS, DATA_LABEL };
