import { describe, expect, it } from "vitest";
import { equipmentOf, tally, tallyWords, typeName } from "@/lib/scopeTally";
import { NONE } from "@/lib/woClass";
import type { Codebook } from "@/lib/codebook";

const book = { equipmentTypes: [{ code: "30", label: "Exchangers" }], units: [] } as unknown as Codebook;
const wos = [
  { wo: "1", equipment: "2030.01", category: "Exchanger" },
  { wo: "2", equipment: "2030.01", category: "Exchanger" },
  { wo: "3", equipment: "2030.02", category: "Exchanger" },
  { wo: "4", tag: "", category: "Maint" },
];

describe("scope numbers say what they count", () => {
  it("counts work orders, pieces of equipment and packages apart", () => {
    const pkg: Record<string, string> = { "1": "1", "2": "1", "3": "3", "4": "4" };
    expect(tally(wos, (wo) => pkg[wo])).toEqual({ wos: 4, equipment: 3, packages: 3 });
    expect(equipmentOf(wos[3])).toBe("wo:4");
  });

  it("says each number with its unit", () => {
    expect(tallyWords({ wos: 34, equipment: 21, packages: 21 })).toBe("34 work orders on 21 pieces of equipment, 21 packages");
    expect(tallyWords({ wos: 34, equipment: 21, packages: 21 }, { of: 69 })).toBe("34 of 69 work orders on 21 pieces of equipment, 21 packages");
    expect(tallyWords({ wos: 1, equipment: 1, packages: 1 }, { packages: false })).toBe("1 work order on 1 piece of equipment");
    expect(tallyWords({ wos: 2, equipment: 1, packages: 1 }, { short: true, packages: false })).toBe("2 WOs on 1 piece of equipment");
  });

  it("names a type the codebook knows, else by what the list calls that work", () => {
    expect(typeName("30", book, wos)).toBe("Exchangers");
    expect(typeName("46", book, [wos[3], { wo: "5", category: "Maint" }, { wo: "6", category: "I/E" }])).toBe("Type 46 (Maint)");
    expect(typeName("46", book, [])).toBe("Type 46");
    expect(typeName(NONE, book, wos)).toBe("No type set");
  });
});
