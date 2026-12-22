import type { Allergen, Catalog, Nutrition, Recipe } from "../catalog/schema";
import type {
  Constraints,
  Diet,
  EvaluationResult,
  InventoryItem,
  Proposal,
  ScaledIngredient,
  ScoreBreakdown,
  Substitution,
  Variant,
} from "./types";

export const ALGORITHM_VERSION = "1.0.0";

const WEIGHTS: Record<Variant, ScoreBreakdown> = {
  A: { ingredientMatch: 0.4, time: 0.25, preference: 0.2, budget: 0.15 },
  B: { ingredientMatch: 0.25, time: 0.35, preference: 0.3, budget: 0.1 },
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const round2 = (x: number) => Math.round(x * 100) / 100;
const round4 = (x: number) => Math.round(x * 10000) / 10000;

type WorkingIngredient = {
  originalId: string;
  resolvedId: string;
  quantity: number;
  optional: boolean;
};

function conflictReason(
  catalog: Catalog,
  ingredientId: string,
  declaredAllergens: Set<Allergen>,
  diets: Set<Diet>,
): string | null {
  const def = catalog.ingredients[ingredientId];
  for (const allergen of def.allergens) {
    if (declaredAllergens.has(allergen)) return `declared allergen: ${allergen}`;
  }
  if (def.meat && (diets.has("vegetarian") || diets.has("vegan"))) {
    return "meat conflicts with vegetarian/vegan diet";
  }
  if (diets.has("vegan") && (def.allergens.includes("dairy") || def.allergens.includes("egg"))) {
    return "animal product conflicts with vegan diet";
  }
  return null;
}

function findSubstitution(
  catalog: Catalog,
  recipe: Recipe,
  fromId: string,
  declaredAllergens: Set<Allergen>,
  diets: Set<Diet>,
  stock: Map<string, number>,
  requireStock: boolean,
  servings: number,
): Substitution | null {
  for (const sub of recipe.substitutions) {
    if (sub.from !== fromId) continue;
    if (conflictReason(catalog, sub.to, declaredAllergens, diets)) continue;
    if (requireStock) {
      const needed = recipe.ingredients.find((i) => i.id === fromId)?.quantity ?? 0;
      if ((stock.get(sub.to) ?? 0) < needed * servings) continue;
    }
    return sub;
  }
  return null;
}

function evaluateRecipe(
  catalog: Catalog,
  recipe: Recipe,
  stock: Map<string, number>,
  constraints: Constraints,
  variant: Variant,
): Proposal {
  const reasons: string[] = [];
  const declaredAllergens = new Set<Allergen>(constraints.preferences.flatMap((p) => p.allergies));
  const diets = new Set<Diet>(constraints.preferences.flatMap((p) => (p.diet ? [p.diet] : [])));
  const substitutionsApplied: Substitution[] = [];

  const working: WorkingIngredient[] = recipe.ingredients.map((ing) => ({
    originalId: ing.id,
    resolvedId: ing.id,
    quantity: round2(ing.quantity * constraints.servings),
    optional: ing.optional ?? false,
  }));

  // Critical pass: allergies and diets are never compensable. Resolve via a safe
  // substitution when one exists; otherwise block (required) or drop (optional).
  let blocked = false;
  for (const item of working) {
    const conflict = conflictReason(catalog, item.resolvedId, declaredAllergens, diets);
    if (!conflict) continue;
    const sub = findSubstitution(
      catalog, recipe, item.resolvedId, declaredAllergens, diets, stock, false, constraints.servings,
    );
    if (sub) {
      substitutionsApplied.push(sub);
      reasons.push(`Substituted ${sub.from} with ${sub.to} (${conflict}).`);
      item.resolvedId = sub.to;
    } else if (item.optional) {
      reasons.push(`Removed optional ${item.originalId} (${conflict}).`);
      item.quantity = 0;
    } else {
      blocked = true;
      reasons.push(`Blocked: ${item.originalId} has ${conflict} and no safe substitution exists.`);
    }
  }

  const active = working.filter((i) => i.quantity > 0);
  const finalAllergens = new Set<Allergen>();
  for (const item of active) {
    for (const allergen of catalog.ingredients[item.resolvedId].allergens) {
      finalAllergens.add(allergen);
    }
  }
  for (const allergen of declaredAllergens) {
    if (finalAllergens.has(allergen)) {
      blocked = true;
      reasons.push(`Blocked: recipe still contains declared allergen ${allergen}.`);
    }
  }

  // Availability pass: pantry staples are always available; missing required
  // ingredients may be resolved by an in-stock substitution.
  const missing: string[] = [];
  const scaled: ScaledIngredient[] = active.map((item) => {
    const def = catalog.ingredients[item.resolvedId];
    let available = def.pantry === true || (stock.get(item.resolvedId) ?? 0) >= item.quantity;
    if (!available && !item.optional) {
      const sub = findSubstitution(
        catalog, recipe, item.resolvedId, declaredAllergens, diets, stock, true, constraints.servings,
      );
      if (sub) {
        substitutionsApplied.push(sub);
        reasons.push(`Substituted ${sub.from} with ${sub.to} (out of stock).`);
        item.resolvedId = sub.to;
        available = true;
      } else {
        missing.push(item.originalId);
      }
    }
    const resolvedDef = catalog.ingredients[item.resolvedId];
    return {
      id: item.originalId,
      name: resolvedDef.name,
      quantity: item.quantity,
      unit: resolvedDef.unit,
      optional: item.optional,
      available,
      ...(item.resolvedId !== item.originalId ? { substitutedBy: item.resolvedId } : {}),
    };
  });

  const required = scaled.filter((i) => !i.optional);
  const vegetarian = active.every((i) => !catalog.ingredients[i.resolvedId].meat);
  const totalMinutes = recipe.prepMinutes + recipe.cookMinutes;
  const estimatedCost = round2(recipe.costPerServing * constraints.servings);
  const budgetExceeded = estimatedCost > constraints.budgetLimit;

  const base = {
    recipeId: recipe.id,
    recipeName: recipe.name,
    allergens: [...finalAllergens].sort(),
    vegetarian,
    totalMinutes,
    estimatedCost,
    nutrition: estimateNutrition(catalog, scaled, constraints.servings),
    missing,
    ingredients: scaled,
    substitutionsApplied,
    budgetExceeded,
  };

  if (blocked) {
    return { ...base, status: "blocked", score: 0, reasons, scoreBreakdown: zeroBreakdown() };
  }
  if (totalMinutes > constraints.timeLimitMinutes) {
    reasons.push(
      `Excluded: needs ${totalMinutes} min but only ${constraints.timeLimitMinutes} min available.`,
    );
    return { ...base, status: "excluded", score: 0, reasons, scoreBreakdown: zeroBreakdown() };
  }

  const ingredientMatch =
    required.length === 0 ? 1 : required.filter((i) => i.available).length / required.length;
  const time = clamp01(1 - totalMinutes / constraints.timeLimitMinutes);
  const preference = preferenceScore(recipe, active, constraints);
  const budget = constraints.budgetLimit > 0 ? clamp01(1 - estimatedCost / constraints.budgetLimit) : 0;
  const breakdown: ScoreBreakdown = {
    ingredientMatch: round4(ingredientMatch),
    time: round4(time),
    preference: round4(preference),
    budget: round4(budget),
  };
  const w = WEIGHTS[variant];
  // Score from the published (rounded) breakdown so the explanation reproduces it exactly.
  const score = round4(
    w.ingredientMatch * breakdown.ingredientMatch +
      w.time * breakdown.time +
      w.preference * breakdown.preference +
      w.budget * breakdown.budget,
  );

  if (missing.length > 0) reasons.push(`Missing ingredients: ${missing.join(", ")}.`);
  if (budgetExceeded) {
    reasons.push(`Budget exceeded: estimated ${estimatedCost} EUR vs limit ${constraints.budgetLimit} EUR.`);
  }
  if (finalAllergens.size > 0) {
    reasons.push(`Contains allergens: ${[...finalAllergens].sort().join(", ")}.`);
  }
  reasons.push(
    `Score ${score} = ${w.ingredientMatch}*ingredients(${breakdown.ingredientMatch}) + ${w.time}*time(${breakdown.time}) + ${w.preference}*preferences(${breakdown.preference}) + ${w.budget}*budget(${breakdown.budget}).`,
  );

  return { ...base, status: "proposed", score, reasons, scoreBreakdown: breakdown };
}

// Per serving, over what actually goes in the pan: optional ingredients count only when available.
function estimateNutrition(catalog: Catalog, ingredients: ScaledIngredient[], servings: number): Nutrition {
  const total: Nutrition = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const item of ingredients) {
    if (item.optional && !item.available) continue;
    const def = catalog.ingredients[item.substitutedBy ?? item.id];
    const hundreds = (item.quantity * (def.gramsPerUnit ?? 1)) / 100 / servings;
    for (const key of ["kcal", "protein", "carbs", "fat"] as const) total[key] += def.nutrition[key] * hundreds;
  }
  return {
    kcal: Math.round(total.kcal),
    protein: Math.round(total.protein),
    carbs: Math.round(total.carbs),
    fat: Math.round(total.fat),
  };
}

function zeroBreakdown(): ScoreBreakdown {
  return { ingredientMatch: 0, time: 0, preference: 0, budget: 0 };
}

function preferenceScore(
  recipe: Recipe,
  active: WorkingIngredient[],
  constraints: Constraints,
): number {
  const participants = constraints.preferences;
  if (participants.length === 0) return 1;
  const ingredientIds = new Set(active.map((i) => i.resolvedId));
  let sum = 0;
  for (const p of participants) {
    const likeHit = p.likes.some((l) => recipe.tags.includes(l) || ingredientIds.has(l));
    const dislikeHit = p.dislikes.some((d) => recipe.tags.includes(d) || ingredientIds.has(d));
    sum += dislikeHit ? -1 : likeHit ? 1 : 0;
  }
  return clamp01((sum + participants.length) / (2 * participants.length));
}

export function evaluateCatalog(
  catalog: Catalog,
  inventory: InventoryItem[],
  constraints: Constraints,
  variant: Variant = "A",
): EvaluationResult {
  const stock = new Map<string, number>();
  for (const item of inventory) {
    stock.set(item.ingredientId, (stock.get(item.ingredientId) ?? 0) + item.quantity);
  }

  const proposals = catalog.recipes.map((recipe) =>
    evaluateRecipe(catalog, recipe, stock, constraints, variant),
  );

  const order: Record<Proposal["status"], number> = { proposed: 0, excluded: 1, blocked: 2 };
  proposals.sort((a, b) => {
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    if (a.status === "proposed" && a.score !== b.score) return b.score - a.score;
    return a.recipeId.localeCompare(b.recipeId);
  });

  return {
    catalogVersion: catalog.version,
    algorithmVersion: ALGORITHM_VERSION,
    variant,
    proposals,
  };
}
