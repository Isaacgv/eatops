import { describe, expect, it } from "vitest";
import { loadCatalog } from "@/lib/catalog/load";

const catalog = loadCatalog();

function isVegetarian(recipeId: string): boolean {
  const recipe = catalog.recipes.find((r) => r.id === recipeId)!;
  return recipe.ingredients.every((i) => !catalog.ingredients[i.id].meat);
}

describe("catalog v1", () => {
  it("parses and contains 30 recipes", () => {
    expect(catalog.version).toBe("1.1.0");
    expect(catalog.recipes).toHaveLength(30);
  });

  it("has unique recipe ids", () => {
    const ids = catalog.recipes.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("covers the Appendix A variety targets", () => {
    const vegetarian = catalog.recipes.filter((r) => isVegetarian(r.id));
    const quick = catalog.recipes.filter((r) => r.prepMinutes + r.cookMinutes <= 20);
    const pasta = catalog.recipes.filter((r) => r.category === "pasta");
    expect(vegetarian).toHaveLength(16);
    expect(quick).toHaveLength(9);
    expect(pasta).toHaveLength(4);
  });

  it("gives every recipe cookable steps and a positive cost", () => {
    for (const recipe of catalog.recipes) {
      expect(recipe.steps.length).toBeGreaterThanOrEqual(3);
      expect(recipe.costPerServing).toBeGreaterThan(0);
    }
  });

  it("has nutrition values whose macros add up to the calories", () => {
    for (const [id, { nutrition: n }] of Object.entries(catalog.ingredients)) {
      // Loose on purpose: fibre counts as carbs but yields fewer calories.
      const fromMacros = 4 * n.protein + 4 * n.carbs + 9 * n.fat;
      expect(Math.abs(fromMacros - n.kcal), id).toBeLessThanOrEqual(Math.max(20, n.kcal * 0.3));
    }
  });

  it("keeps pesto-pasta a nuts allergen case for the allergy scenario", () => {
    const pesto = catalog.recipes.find((r) => r.id === "pesto-pasta")!;
    const allergens = new Set(pesto.ingredients.flatMap((i) => catalog.ingredients[i.id].allergens));
    expect(allergens.has("nuts")).toBe(true);
    expect(allergens.has("gluten")).toBe(true);
    expect(allergens.has("dairy")).toBe(true);
  });
});
