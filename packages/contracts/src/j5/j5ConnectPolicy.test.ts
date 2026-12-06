import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { allowsJ5Connect, j5ConnectVerdict, ManagedJ5Connect } from "./j5ConnectPolicy.ts";

const policy = (j5Connect: ManagedJ5Connect) => ({ limits: { j5Connect } });

describe("limits.j5Connect", () => {
  it("decodes an issuer J5 can sign in through, or disabled, and nothing else", () => {
    const decodes = Schema.is(ManagedJ5Connect);
    expect(
      [
        "disabled",
        "https://connect.example.test/company",
        "http://127.0.0.1:5556/dex",
        // Joining refuses plain HTTP off this machine, so a policy naming it could never be met.
        "http://connect.example.test",
        "connect.example.test",
        "https://connect.example.test/company#signin",
        "https://connect.example.test/company?tenant=a",
        "https://connect.example.test/company?",
        "https://connect.example.test/company#",
        "https://connect.example.test/company ",
      ].map(decodes),
    ).toEqual([true, true, true, false, false, false, false, false, false, false]);
  });

  it("matches the issuer exactly, as discovery holds it to the one asked for", () => {
    const company = policy("https://connect.example.test/company");
    expect(
      [
        "https://connect.example.test/company",
        "https://connect.example.test/company/",
        "https://connect.example.test/company//",
        "https://connect.example.test/company ",
        "https://connect.example.test/other",
      ].map((issuer) => allowsJ5Connect(company, issuer)),
    ).toEqual([true, false, false, false, false]);
    expect(allowsJ5Connect(policy("disabled"), "https://connect.example.test")).toBe(false);
    expect(allowsJ5Connect(undefined, "https://anything.example.test")).toBe(true);
  });

  // J5 Connect AC163, S35: a refusal says whether the policy names another J5 Connect or none.
  it("tells a policy naming another J5 Connect from one that turns them off", () => {
    const issuer = "https://connect.example.test/public";
    expect(
      [
        policy("https://connect.example.test/company"),
        policy("disabled"),
        policy(issuer),
        undefined,
      ].map((document) => j5ConnectVerdict(document, issuer)),
    ).toEqual(["locked", "disabled", "allowed", "allowed"]);
  });
});
