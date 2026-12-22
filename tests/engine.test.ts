import { describe, expect, it } from "vitest";
import { loadCatalog } from "@/lib/catalog/load";
import { evaluateCatalog } from "@/lib/engine";
import type { Constraints, InventoryItem, ParticipantPreference } from "@/lib/engine/types";

const catalog = loadCatalog();

const baseConstraints: Constraints = {
  servings: 2,
  timeLimitMinutes: 60,
  budgetLimit: 30,
  preferences: [],
};

function person(partial: Partial<ParticipantPreference> & { participantId: string }): ParticipantPreference {
  return { allergies: [], likes: [], dislikes: [], ...partial };
}

function fullInventory(recipeId: string, servings = 2): InventoryItem[] {
  const recipe = catalog.recipes.find((r) => r.id === recipeId)!;
  return recipe.ingredients
    .filter((i) => !catalog.ingredients[i.id].pantry)
    .map((i) => ({ ingredientId: i.id, quantity: i.quantity * servings }));
}

function proposal(result: ReturnType<typeof evaluateCatalog>, recipeId: string) {
  return result.proposals.find((p) => p.recipeId === recipeId)!;
}

describe("critical restrictions (never compensable)", () => {
  it("blocks a recipe with a declared allergen even with full ingredient match", () => {
    const result = evaluateCatalog(
      catalog,
      fullInventory("pesto-pasta"),
      { ...baseConstraints, preferences: [person({ participantId: "sophie", allergies: ["nuts"] })] },
    );
    const pesto = proposal(result, "pesto-pasta");
    expect(pesto.status).toBe("blocked");
    expect(pesto.score).toBe(0);
    expect(pesto.reasons.join(" ")).toMatch(/nuts/);
    expect(proposal(result, "spaghetti-tomato").status).toBe("proposed");
  });

  it("resolves an allergen with a safe substitution when one exists", () => {
    const result = evaluateCatalog(
      catalog,
      fullInventory("fried-rice"),
      { ...baseConstraints, preferences: [person({ participantId: "marie", allergies: ["egg"] })] },
    );
    const rice = proposal(result, "fried-rice");
    expect(rice.status).toBe("proposed");
    expect(rice.substitutionsApplied).toContainEqual({ from: "egg", to: "tofu" });
    expect(rice.allergens).not.toContain("egg");
  });

  it("drops an optional allergen ingredient instead of blocking", () => {
    const result = evaluateCatalog(
      catalog,
      fullInventory("chickpea-salad"),
      { ...baseConstraints, preferences: [person({ participantId: "marie", allergies: ["dairy"] })] },
    );
    const salad = proposal(result, "chickpea-salad");
    expect(salad.status).toBe("proposed");
    expect(salad.reasons.join(" ")).toMatch(/Removed optional feta/);
    expect(salad.allergens).not.toContain("dairy");
  });

  it("blocks meat for a vegetarian when no substitution exists", () => {
    const result = evaluateCatalog(
      catalog,
      fullInventory("carbonara"),
      { ...baseConstraints, preferences: [person({ participantId: "marie", diet: "vegetarian" })] },
    );
    expect(proposal(result, "carbonara").status).toBe("blocked");
  });

  it("resolves meat via substitution for a vegetarian", () => {
    const result = evaluateCatalog(
      catalog,
      fullInventory("chicken-stir-fry"),
      { ...baseConstraints, preferences: [person({ participantId: "marie", diet: "vegetarian" })] },
    );
    const stirFry = proposal(result, "chicken-stir-fry");
    expect(stirFry.status).toBe("proposed");
    expect(stirFry.vegetarian).toBe(true);
    expect(stirFry.substitutionsApplied).toContainEqual({ from: "chicken-breast", to: "tofu" });
  });
});

describe("ingredients, substitutions and time", () => {
  it("identifies missing required ingredients, not optional or pantry ones", () => {
    const result = evaluateCatalog(catalog, [], baseConstraints);
    const pasta = proposal(result, "spaghetti-tomato");
    expect(pasta.missing).toEqual(
      expect.arrayContaining(["spaghetti", "canned-tomato", "onion", "garlic", "olive-oil"]),
    );
    expect(pasta.missing).not.toContain("basil");
    expect(pasta.missing).not.toContain("parmesan");
    expect(pasta.missing).not.toContain("salt");
  });

  it("uses an in-stock substitution for an out-of-stock ingredient", () => {
    const inventory = fullInventory("chicken-stir-fry").filter((i) => i.ingredientId !== "chicken-breast");
    inventory.push({ ingredientId: "tofu", quantity: 300 });
    const result = evaluateCatalog(catalog, inventory, baseConstraints);
    const stirFry = proposal(result, "chicken-stir-fry");
    expect(stirFry.missing).not.toContain("chicken-breast");
    expect(stirFry.substitutionsApplied).toContainEqual({ from: "chicken-breast", to: "tofu" });
  });

  it("excludes recipes that exceed the available time", () => {
    const result = evaluateCatalog(catalog, [], { ...baseConstraints, timeLimitMinutes: 20 });
    expect(proposal(result, "beef-stew").status).toBe("excluded");
    expect(proposal(result, "garlic-shrimp").status).toBe("proposed");
  });

  it("computes total time as prep + cook and scales quantities by servings", () => {
    const result = evaluateCatalog(catalog, [], { ...baseConstraints, servings: 4 });
    const pasta = proposal(result, "spaghetti-tomato");
    expect(pasta.totalMinutes).toBe(30);
    expect(pasta.ingredients.find((i) => i.id === "spaghetti")!.quantity).toBe(400);
  });
});

describe("scoring", () => {
  it("flags budget overrun and zeroes the budget component", () => {
    const result = evaluateCatalog(catalog, fullInventory("spaghetti-tomato"), {
      ...baseConstraints,
      budgetLimit: 1,
    });
    const pasta = proposal(result, "spaghetti-tomato");
    expect(pasta.budgetExceeded).toBe(true);
    expect(pasta.scoreBreakdown.budget).toBe(0);
  });

  it("is reproducible for identical input and catalog version", () => {
    const inventory = fullInventory("spaghetti-tomato");
    const a = evaluateCatalog(catalog, inventory, baseConstraints);
    const b = evaluateCatalog(catalog, inventory, baseConstraints);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.catalogVersion).toBe("1.1.0");
    expect(a.algorithmVersion).toBe("1.0.0");
  });

  it("matches the variant A weighted sum", () => {
    const result = evaluateCatalog(catalog, fullInventory("spaghetti-tomato"), baseConstraints);
    for (const p of result.proposals.filter((x) => x.status === "proposed")) {
      const b = p.scoreBreakdown;
      const expected = Math.round((0.4 * b.ingredientMatch + 0.25 * b.time + 0.2 * b.preference + 0.15 * b.budget) * 10000) / 10000;
      expect(p.score).toBe(expected);
    }
  });

  it("variant B rewards fast recipes with partial inventory more than A", () => {
    const inventory: InventoryItem[] = [{ ingredientId: "tomato", quantity: 10 }];
    const constraints = { ...baseConstraints, budgetLimit: 100 };
    const a = proposal(evaluateCatalog(catalog, inventory, constraints, "A"), "caprese-salad");
    const b = proposal(evaluateCatalog(catalog, inventory, constraints, "B"), "caprese-salad");
    expect(b.score).toBeGreaterThan(a.score);
  });

  it("penalizes a disliked ingredient in the preference component", () => {
    const inventory = fullInventory("mushroom-risotto");
    const neutral = proposal(evaluateCatalog(catalog, inventory, baseConstraints), "mushroom-risotto");
    const withMarie = proposal(
      evaluateCatalog(catalog, inventory, {
        ...baseConstraints,
        preferences: [person({ participantId: "marie", diet: "vegetarian", dislikes: ["mushroom"] })],
      }),
      "mushroom-risotto",
    );
    expect(neutral.scoreBreakdown.preference).toBe(1);
    expect(withMarie.scoreBreakdown.preference).toBe(0);
    expect(withMarie.status).toBe("proposed");
  });

  it("sorts proposed first by score, then excluded and blocked", () => {
    const result = evaluateCatalog(catalog, fullInventory("spaghetti-tomato"), baseConstraints);
    const statuses = result.proposals.map((p) => p.status);
    const firstNonProposed = statuses.findIndex((s) => s !== "proposed");
    expect(statuses.slice(0, firstNonProposed).every((s) => s === "proposed")).toBe(true);
    const scores = result.proposals.filter((p) => p.status === "proposed").map((p) => p.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it("estimates nutrition per serving, independent of the number of servings", () => {
    const inventory = catalog.recipes.flatMap((r) => fullInventory(r.id)).map((i) => ({ ...i, quantity: 1e6 }));
    const two = evaluateCatalog(catalog, inventory, { ...baseConstraints, servings: 2 });
    const eight = evaluateCatalog(catalog, inventory, { ...baseConstraints, servings: 8 });
    for (const p of two.proposals) {
      expect(p.nutrition.kcal, p.recipeId).toBeGreaterThan(80);
      expect(p.nutrition.kcal, p.recipeId).toBeLessThan(1300);
      expect(Math.abs(proposal(eight, p.recipeId).nutrition.kcal - p.nutrition.kcal)).toBeLessThanOrEqual(5);
    }
  });

  it("explains every proposal", () => {
    const result = evaluateCatalog(catalog, [], {
      ...baseConstraints,
      preferences: [person({ participantId: "sophie", allergies: ["nuts"] })],
    });
    for (const p of result.proposals) {
      expect(p.reasons.length).toBeGreaterThan(0);
    }
    const blocked = result.proposals.filter((p) => p.status === "blocked");
    expect(blocked.length).toBeGreaterThan(0);
    expect(blocked.every((p) => p.reasons.some((r) => r.startsWith("Blocked")))).toBe(true);
  });
});
