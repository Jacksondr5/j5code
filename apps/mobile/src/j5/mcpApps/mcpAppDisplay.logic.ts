/**
 * Off drops each app's entry, and the feed row it came from, before tool rows group,
 * so the rows around it group as if it never came.
 */
export function dropMcpAppEntries(
  entries: Array<{ readonly type: string }>,
  entryRows: Array<number>,
): void {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index]!.type !== "mcp-app") continue;
    entries.splice(index, 1);
    entryRows.splice(index, 1);
  }
}
