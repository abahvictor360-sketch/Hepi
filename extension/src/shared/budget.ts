// Spending limits. Each step of a task sends the page to the AI again, so costs add up: Hepi keeps a
// running total per month (only services that report a price: Claude and OpenRouter) and stops at the
// limits the person sets.

export interface Spend {
  month: string; // "2027-01"
  usd: number;
}

export function monthKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Adds to this month's total, starting again when the month changes. */
export function addTo(spend: Spend | undefined, usd: number, now = new Date()): Spend {
  const month = monthKey(now);
  const base = spend && spend.month === month ? spend.usd : 0;
  return { month, usd: base + Math.max(0, usd) };
}

export async function getSpend(): Promise<Spend> {
  const { spend } = await chrome.storage.local.get("spend");
  return addTo(spend as Spend | undefined, 0);
}

export async function addSpend(usd: number): Promise<Spend> {
  if (!(usd > 0)) return getSpend();
  const { spend } = await chrome.storage.local.get("spend");
  const next = addTo(spend as Spend | undefined, usd);
  await chrome.storage.local.set({ spend: next });
  return next;
}

export function money(usd: number): string {
  return `$${usd.toFixed(usd < 0.1 ? 3 : 2)}`;
}
