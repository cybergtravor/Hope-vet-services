/** Downloads what is on screen as a spreadsheet file. */

/** Text a spreadsheet would run as a formula is quoted; numbers, including negatives, stay numbers. */
export function csvCell(value: string | number | null | undefined): string {
  let text = String(value ?? '').replace(/\s+/g, ' ').trim();
  const amount = text.match(/^(-?)\s*UGX\s*(-?)([\d,]+)$/);
  if (amount) text = `${amount[1] || amount[2]}${amount[3].replaceAll(',', '')}`;
  if (/^[=+\-@]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function downloadCsv(name: string, rows: Array<Array<string | number | null | undefined>>): void {
  const text = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  // The byte-order mark makes Excel read the file as UTF-8.
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

/** Exports every table inside an element. Returns false when there is none. */
export function exportTables(container: HTMLElement | null, name: string): boolean {
  const tables = [...(container?.querySelectorAll('table') ?? [])];
  if (tables.length === 0) return false;
  const rows = tables.flatMap((table, i) => [
    ...(i ? [[]] : []),
    ...[...table.rows].map((row) => [...row.cells].map((cell) => cell.innerText)),
  ]);
  downloadCsv(name, rows);
  return true;
}
