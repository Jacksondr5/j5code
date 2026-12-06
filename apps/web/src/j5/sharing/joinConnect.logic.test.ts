import { describe, expect, it } from "vite-plus/test";

import { joinConnect } from "./joinConnect.logic";

describe("joinConnect", () => {
  // J5 Connect S35: Join names the J5 Connect by host, as Add sign-in and Add environment do,
  // while the policy check gets the issuer as typed.
  it("checks the issuer as typed and names it by host", () => {
    expect(
      [
        "connect.j5.codes",
        " https://connect.j5.codes ",
        "https://connect.example.test/company",
        "http://127.0.0.1:5556/dex",
        "not an address",
      ].map((typed) => joinConnect(typed, null)),
    ).toEqual([
      { issuer: "https://connect.j5.codes", host: "connect.j5.codes" },
      { issuer: "https://connect.j5.codes", host: "connect.j5.codes" },
      { issuer: "https://connect.example.test/company", host: "connect.example.test" },
      { issuer: "http://127.0.0.1:5556/dex", host: "127.0.0.1:5556" },
      { issuer: "https://not an address", host: "not an address" },
    ]);
    const locked = { issuer: "https://connect.example.test/company", host: "connect.example.test" };
    expect(joinConnect("anything", locked)).toBe(locked);
  });
});
