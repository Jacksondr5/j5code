import { describe, expect, it } from "vite-plus/test";

import { searchSettings } from "../../components/settings/settingsSearch";

describe("J5 settings registry", () => {
  it("finds the skill inventory page by its title and discovery terms", () => {
    for (const query of ["Skill Management", "inventory", "discovery"]) {
      expect(searchSettings(query)).toContainEqual(
        expect.objectContaining({ to: "/settings/skills" }),
      );
    }
  });
});
