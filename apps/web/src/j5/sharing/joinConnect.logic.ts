/**
 * The J5 Connect a Join reaches: the issuer exactly as a locked policy names it, else the typed
 * address as an issuer (HTTPS unless it says otherwise). It is named by host, as Add sign-in and
 * Add environment name it, so a refusal reads the same in all three (J5 Connect S35).
 */
export function joinConnect(
  typed: string,
  locked: { readonly issuer: string; readonly host: string } | null,
): { readonly issuer: string; readonly host: string } {
  if (locked !== null) return locked;
  const address = typed.trim();
  const issuer = /^https?:\/\//i.test(address) ? address : `https://${address}`;
  try {
    return { issuer, host: new URL(issuer).host };
  } catch {
    return { issuer, host: address };
  }
}
