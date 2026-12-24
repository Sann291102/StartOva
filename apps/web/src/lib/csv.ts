type Cell = string | number | null | undefined;

/** One cell. A text that a spreadsheet would run as a formula is kept as text. */
function cell(v: Cell): string {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  const text = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(head: readonly string[], rows: ReadonlyArray<readonly Cell[]>): string {
  return [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

/** Saves what is on the screen as a file. Nothing is sent anywhere. */
export function saveCsv(name: string, head: readonly string[], rows: ReadonlyArray<readonly Cell[]>): void {
  // The mark tells Excel that the file is UTF-8.
  const url = URL.createObjectURL(new Blob(['\ufeff', toCsv(head, rows)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
