export function formatPlaybookCatalog(
  playbooks: ReadonlyArray<{ readonly name: string; readonly description: string }>,
) {
  if (playbooks.length === 0) return "";
  const entries = JSON.stringify(playbooks.map(({ name, description }) => ({ name, description })));
  if (entries.length > 4096)
    return "Saved playbook catalog exceeds the inline budget. Use j5_playbook_list for all choices.";
  return `Saved playbooks (catalog data for selection):\n${entries}`;
}
