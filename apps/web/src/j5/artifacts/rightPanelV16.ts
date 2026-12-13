function holdsSideChatTab(persisted: unknown): boolean {
  const byThreadKey = (persisted as { readonly byThreadKey?: unknown } | null | undefined)
    ?.byThreadKey;
  if (!byThreadKey || typeof byThreadKey !== "object") return false;
  return Object.values(byThreadKey).some(
    (thread: { readonly surfaces?: unknown } | null) =>
      Array.isArray(thread?.surfaces) &&
      thread.surfaces.some(
        (surface: { readonly kind?: unknown } | null) => surface?.kind === "side-chat",
      ),
  );
}

/**
 * J5 Code 0.0.55 and earlier saved the right panel at a storage version 16 of their own. Upstream's
 * version is now 16 too, so such a save loads without upstream's migration and keeps `side-chat`
 * tabs, a kind upstream no longer draws. Upstream's own 16 never saves that kind, so a save that
 * holds one is J5's, and goes through the migration here.
 */
export const mergeJ5V16RightPanel =
  (migrate: (persisted: unknown) => object) =>
  <State extends object>(persisted: unknown, current: State): State => ({
    ...current,
    ...(holdsSideChatTab(persisted) ? migrate(persisted) : (persisted as object | undefined)),
  });
