import * as NodeOS from "node:os";
import type * as Path from "effect/Path";

export const protectedHomes = (path: Path.Path, sharedHome?: string) => {
  const homes = new Set([
    path.resolve(NodeOS.homedir(), ".t3"),
    path.resolve(NodeOS.homedir(), ".j5code"),
  ]);
  if (sharedHome !== undefined) homes.add(path.resolve(sharedHome));
  return [...homes];
};
