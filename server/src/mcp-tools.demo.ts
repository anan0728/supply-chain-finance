import { query_business_registry, query_logistics, verify_invoice } from './mcp-tools.js';
import { retrieve_rules } from './rule-retriever.js';
const results = await Promise.all([
  query_business_registry({ applicationId: 'APP-2024-001', enterpriseName: '华东金属材料有限公司' }),
  verify_invoice({ applicationId: 'APP-2024-001', invoiceNo: 'INV-2024-001-01' }),
  query_logistics({ applicationId: 'APP-2024-001', shipmentNo: 'SHIP-001' }),
  query_business_registry({ applicationId: 'APP-2024-006', enterpriseName: '华东金属材料有限公司' })
]);
const rules = await retrieve_rules({ query: '发票金额差异 合同金额', documentType: 'invoice', verificationItem: 'invoice_amount' });
console.log(JSON.stringify({ tools: results, ruleIds: rules.results.map(x => x.ruleId), fallback: rules.fallback }, null, 2));
