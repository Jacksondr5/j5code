/**
 * `J5_EVAL_DNS`: DNS servers for the egress proxy, the only container that resolves outside
 * names. The runner reaches hosts through the proxy, so it never needs them.
 */
export const dnsServers = (value: string | undefined): ReadonlyArray<string> =>
  (value ?? "").split(/[\s,]+/).filter(Boolean);

export const dnsFlags = (servers: ReadonlyArray<string>) =>
  servers.flatMap((server) => ["--dns", server]);

/** Whether a proxy whose `docker inspect` `HostConfig.Dns` is `configured` must be recreated. */
export const dnsDiffers = (configured: string, wanted: ReadonlyArray<string>) => {
  const current: ReadonlyArray<string> = JSON.parse(configured.trim() || "null") ?? [];
  return current.length !== wanted.length || current.some((server, i) => server !== wanted[i]);
};
