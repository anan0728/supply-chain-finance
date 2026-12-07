import { createHash, createHmac } from 'node:crypto';
import { z } from 'zod';

const host = 'ocr.tencentcloudapi.com';
const contentType = 'application/json; charset=utf-8';
type Action = 'VatInvoiceOCR' | 'ExtractDocMulti';
export type TencentCredentials = { secretId: string; secretKey: string; region?: string; token?: string };
const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const hmac = (key: string | Buffer, message: string) => createHmac('sha256', key).update(message, 'utf8').digest();

export function tencentOcrHeaders(action: Action, payload: string, credentials: TencentCredentials, time: number) {
  const date = new Date(time * 1000).toISOString().slice(0, 10);
  const scope = date + '/ocr/tc3_request';
  const signedHeaders = 'content-type;host;x-tc-action';
  const canonicalHeaders = 'content-type:' + contentType + '\nhost:' + host + '\nx-tc-action:' + action.toLowerCase() + '\n';
  const canonicalRequest = ['POST', '/', '', canonicalHeaders, signedHeaders, sha256(payload)].join('\n');
  const algorithm = 'TC3-HMAC-SHA256';
  const signingKey = hmac(hmac(hmac('TC3' + credentials.secretKey, date), 'ocr'), 'tc3_request');
  const signature = hmac(signingKey, [algorithm, time, scope, sha256(canonicalRequest)].join('\n')).toString('hex');
  return {
    'Content-Type': contentType, Host: host, 'X-TC-Action': action, 'X-TC-Version': '2018-11-19',
    'X-TC-Timestamp': String(time),
    Authorization: `${algorithm} Credential=${credentials.secretId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    ...(credentials.region && { 'X-TC-Region': credentials.region }),
    ...(credentials.token && { 'X-TC-Token': credentials.token })
  };
}

export class TencentOcrError extends Error {
  constructor(readonly code: string, message: string, readonly requestId?: string) { super(message); }
}

const envelope = z.object({ Response: z.object({
  RequestId: z.string().optional(), Error: z.object({ Code: z.string() }).optional()
}).passthrough() });

export class TencentOcrClient {
  private nextDispatch = 0;
  constructor(private readonly credentials: TencentCredentials, private readonly transport: typeof fetch = fetch) {}

  async request(action: Action, body: Record<string, unknown>) {
    // Both actions share this client. Space starts to stay below ExtractDocMulti's 5 requests/second.
    const dispatch = Math.max(Date.now(), this.nextDispatch);
    this.nextDispatch = dispatch + 250;
    if (dispatch > Date.now()) await new Promise(resolve => setTimeout(resolve, dispatch - Date.now()));
    const payload = JSON.stringify(body);
    const signal = AbortSignal.timeout(45_000);
    try {
      const response = await this.transport('https://' + host + '/', {
        method: 'POST', body: payload, signal, redirect: 'error',
        headers: tencentOcrHeaders(action, payload, this.credentials, Math.floor(Date.now() / 1000))
      });
      const parsed = envelope.safeParse(await response.json().catch(() => undefined));
      if (parsed.success && parsed.data.Response.Error) {
        const { Error: failure, RequestId } = parsed.data.Response;
        throw new TencentOcrError(failure.Code, '腾讯云 OCR 返回错误 ' + failure.Code + '。', RequestId);
      }
      if (!response.ok) throw new TencentOcrError('OCR_HTTP_ERROR', '腾讯云 OCR 请求失败（HTTP ' + response.status + '）。');
      if (!parsed.success) throw new TencentOcrError('OCR_INVALID_RESPONSE', '腾讯云 OCR 返回的格式无法读取。');
      return parsed.data.Response;
    } catch (cause) {
      if (cause instanceof TencentOcrError) throw cause;
      if (signal.aborted) throw new TencentOcrError('OCR_TIMEOUT', '腾讯云 OCR 调用超时。');
      throw new TencentOcrError('OCR_CONNECTION_FAILED', '无法连接腾讯云 OCR。');
    }
  }
}
