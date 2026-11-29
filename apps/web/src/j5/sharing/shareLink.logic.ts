import type { AdvertisedEndpoint } from "@t3tools/contracts";
import { markedAsShareLink, type SharingLinkLifetime } from "@t3tools/contracts/j5";
import { msg } from "gt-react";

import {
  isQrShareableEndpoint,
  type QrEndpointOption,
} from "../../components/settings/ConnectionsSettings.logic";
import { isLoopbackHostname } from "../../environments/primary/target";
import { resolveDesktopPairingUrl } from "../../components/settings/pairingUrls";
import { m, type MessageResolver } from "../../i18n/messages";

/** How long a link stays usable, as the Share dialog offers it (AC31). */
export const LINK_LIFETIMES: ReadonlyArray<{
  readonly id: SharingLinkLifetime;
  readonly label: string;
}> = [
  { id: "1h", label: msg("1 hour", { $context: "how long a share link stays usable" }) },
  { id: "24h", label: msg("24 hours", { $context: "how long a share link stays usable" }) },
  { id: "7d", label: msg("7 days", { $context: "how long a share link stays usable" }) },
  { id: "30d", label: msg("30 days", { $context: "how long a share link stays usable" }) },
];
export type LinkLifetime = SharingLinkLifetime;
export const DEFAULT_LINK_LIFETIME: LinkLifetime = "7d";

export { NAME_NOT_USABLE } from "@t3tools/client-runtime/j5/sharing";

/**
 * One way a link can reach the server: an address the server is already reachable at (AC38).
 * A link always opens on the server itself, never in the hosted app, whose pairing form takes an
 * upstream pairing credential and cannot ask what a J5 link opens or who is joining.
 */
export interface LinkRoute extends QrEndpointOption {
  readonly label: string;
  readonly detail: string;
  /** Only this machine can open a link over this route. */
  readonly loopback: boolean;
  /** The address of the join page for a link's token. */
  readonly urlFor: (token: string) => string;
}

const hostnameOf = (baseUrl: string) => {
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return "";
  }
};

const reachabilityHint = (
  reachability: AdvertisedEndpoint["reachability"],
  resolve: MessageResolver,
) => {
  switch (reachability) {
    case "lan":
      return resolve(msg("Devices on the same network"));
    case "private-network":
      return resolve(msg("Devices on your private network"));
    case "public":
      return resolve(msg("Reachable from anywhere"));
    case "loopback":
      return resolve(msg("Clients on this machine"));
  }
};

const endpointPreferenceKey = (endpoint: AdvertisedEndpoint) => {
  if (endpoint.id.startsWith("desktop-loopback:")) return "desktop-core:loopback:http";
  if (endpoint.id.startsWith("desktop-lan:")) return "desktop-core:lan:http";
  if (endpoint.id.startsWith("tailscale-ip:")) return "tailscale:ip:http";
  if (endpoint.id.startsWith("tailscale-magicdns:")) return "tailscale:magicdns:https";
  let scheme = "unknown";
  try {
    scheme = new URL(endpoint.httpBaseUrl).protocol.replace(/:$/u, "");
  } catch {
    // A malformed custom endpoint still gets a stable key.
  }
  return `${endpoint.provider.id}:${endpoint.reachability}:${scheme}:${endpoint.label}`;
};

/** The routes the desktop app advertises for its own server, as upstream's share panel lists them. */
export function linkRoutesFromEndpoints(
  endpoints: ReadonlyArray<AdvertisedEndpoint>,
  resolve: MessageResolver = m,
): ReadonlyArray<LinkRoute> {
  return endpoints
    .filter((endpoint) => endpoint.status !== "unavailable")
    .map((endpoint) => ({
      id: endpoint.id,
      preferenceKey: endpointPreferenceKey(endpoint),
      qrShareable: isQrShareableEndpoint(endpoint),
      label: endpoint.label,
      detail: reachabilityHint(endpoint.reachability, resolve),
      loopback: endpoint.reachability === "loopback",
      urlFor: (token) => markedAsShareLink(resolveDesktopPairingUrl(endpoint.httpBaseUrl, token)),
    }));
}

/** The one route a client knows when nothing advertises others: the address it reached the server at. */
export function linkRouteFromBaseUrl(baseUrl: string, resolve: MessageResolver = m): LinkRoute {
  const hostname = hostnameOf(baseUrl);
  const loopback = isLoopbackHostname(hostname);
  return {
    id: `base:${baseUrl}`,
    preferenceKey: `base:${baseUrl}`,
    qrShareable: !loopback,
    label: hostname === "" ? baseUrl : hostname,
    detail: loopback
      ? resolve(msg("Clients on this machine"))
      : resolve(msg("The address this client uses")),
    loopback,
    urlFor: (token) => markedAsShareLink(resolveDesktopPairingUrl(baseUrl, token)),
  };
}

/** No route leaves this machine, so a link made now cannot be opened from another computer. */
export const onlyThisMachineCanReach = (routes: ReadonlyArray<LinkRoute>) =>
  routes.length > 0 && routes.every((route) => route.loopback);

/** "7 days", "23 hours", "40 minutes": how long until a link stops working, in whole units. */
export function lifetimeLeft(
  expiresAtMs: number,
  nowMs: number,
  resolve: MessageResolver = m,
): string | null {
  // Rounded up, so a link made for an hour reads "1 hour" and not "59 minutes" a moment later.
  const minutes = Math.ceil((expiresAtMs - nowMs) / 60_000);
  if (minutes < 1) return null;
  if (minutes < 60) {
    return resolve(
      msg("{minutes, plural, one {{minutes} minute} other {{minutes} minutes}}", { minutes }),
    );
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return resolve(msg("{hours, plural, one {{hours} hour} other {{hours} hours}}", { hours }));
  }
  // A link made for seven days reads "7 days" for the first hour of its life, not "6 days".
  const days = Math.round(hours / 24);
  return resolve(msg("{days, plural, one {{days} day} other {{days} days}}", { days }));
}
