import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const ruleDir = fileURLToPath(new URL('../../data/rules/', import.meta.url));
export const ruleSearchInputSchema = z.object({ query: z.string().min(1), documentType: z.string().optional(), verificationItem: z.string().optional(), limit: z.number().int().min(1).max(5).default(5) });
export const ruleSnippetSchema = z.object({ ruleId: z.string(), documentType: z.string(), verificationItem: z.string(), content: z.string(), source: z.string(), effectiveDate: z.string(), version: z.string(), score: z.number(), dataLabel: z.string() });
export type RuleSnippet = z.infer<typeof ruleSnippetSchema>;
type RuleFile = Omit<RuleSnippet, 'score'>;
function characters(text: string) { return new Set(text.toLowerCase().replace(/\s/g, '').split('')); }
function overlap(query: string, text: string) { const terms = characters(query); const haystack = characters(text); return [...terms].filter(x => haystack.has(x)).length / Math.max(terms.size, 1); }
export async function retrieve_rules(input: z.input<typeof ruleSearchInputSchema>): Promise<{ results: RuleSnippet[]; fallback: 'keyword'; dataLabel: string }> {
  const parsed = ruleSearchInputSchema.parse(input);
  const names = (await readdir(ruleDir)).filter(name => name.endsWith('.json'));
  const rules = await Promise.all(names.map(async name => JSON.parse(await readFile(`${ruleDir}${name}`, 'utf8')) as RuleFile));
  const query = `${parsed.query} ${parsed.documentType ?? ''} ${parsed.verificationItem ?? ''}`;
  const results = rules.map(rule => ({ ...rule, score: Number((overlap(query, `${rule.documentType} ${rule.verificationItem} ${rule.content}`) + (parsed.documentType === rule.documentType ? 2 : 0) + (parsed.verificationItem === rule.verificationItem ? 3 : 0)).toFixed(4)) })).sort((a, b) => b.score - a.score || a.ruleId.localeCompare(b.ruleId)).slice(0, parsed.limit);
  return { results, fallback: 'keyword', dataLabel: '演示数据：使用本地关键词检索；未使用向量服务或外部网络。' };
}
