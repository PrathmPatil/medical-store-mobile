export function money(n: number) {
  return `₹${Number(n || 0).toFixed(2)}`;
}

export function errText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}