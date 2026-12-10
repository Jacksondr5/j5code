/**
 * Whether an existing unit or plist at J5's own service path was rendered by a
 * J5 CLI (it carries the `T3_BOOT_SERVICE_UNIT` marker the renderer writes).
 * Anything else there, such as a hand-written checkout unit, belongs to the
 * owner: `j5 service install` refuses rather than stopping or overwriting it.
 */
export function isRenderedJ5BootServiceUnit(contents: string): boolean {
  return (
    /^Environment=T3_BOOT_SERVICE_UNIT=/m.test(contents) ||
    /<key>T3_BOOT_SERVICE_UNIT<\/key>/.test(contents)
  );
}
