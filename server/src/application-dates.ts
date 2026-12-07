const businessDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
});

export function applicationDate(timestamp: string | Date | undefined): string | undefined {
  if (!timestamp) return undefined;
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? businessDate.format(date) : undefined;
}

export function financingDays(start: string | undefined, maturity: string | undefined): number | undefined {
  if (!start || !maturity) return undefined;
  const days = (Date.parse(maturity + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86_400_000;
  return Number.isFinite(days) ? days : undefined;
}
