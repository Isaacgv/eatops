import { z } from "zod";

export const allergenEnum = z.enum([
  "gluten",
  "dairy",
  "egg",
  "fish",
  "shellfish",
  "nuts",
  "soy",
]);

// Approximate reference values per 100 g (or 100 ml for liquids).
export const nutritionSchema = z.object({
  kcal: z.number().nonnegative(),
  protein: z.number().nonnegative(),
  carbs: z.number().nonnegative(),
  fat: z.number().nonnegative(),
});

export const ingredientDefSchema = z.object({
  name: z.string().min(1),
  unit: z.enum(["g", "ml", "unit"]),
  allergens: z.array(allergenEnum),
  meat: z.boolean().optional(),
  pantry: z.boolean().optional(),
  nutrition: nutritionSchema,
  gramsPerUnit: z.number().positive().optional(),
}).refine((i) => (i.unit === "unit") === (i.gramsPerUnit !== undefined), {
  message: "gramsPerUnit is required for piece-based ingredients only",
});

export const recipeIngredientSchema = z.object({
  id: z.string().min(1),
  quantity: z.number().positive(),
  optional: z.boolean().optional(),
});

export const substitutionSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
});

export const recipeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  category: z.string().min(1),
  tags: z.array(z.string()),
  prepMinutes: z.number().int().nonnegative(),
  cookMinutes: z.number().int().nonnegative(),
  difficulty: z.enum(["easy", "medium", "hard"]),
  costPerServing: z.number().nonnegative(),
  ingredients: z.array(recipeIngredientSchema).min(1),
  substitutions: z.array(substitutionSchema),
  steps: z.array(z.string().min(1)).min(1),
});

export const catalogSchema = z
  .object({
    version: z.string().min(1),
    ingredients: z.record(z.string(), ingredientDefSchema),
    recipes: z.array(recipeSchema).min(1),
  })
  .superRefine((catalog, ctx) => {
    const known = new Set(Object.keys(catalog.ingredients));
    const ids = new Set<string>();
    catalog.recipes.forEach((recipe, i) => {
      if (ids.has(recipe.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate recipe id: ${recipe.id}`,
          path: ["recipes", i, "id"],
        });
      }
      ids.add(recipe.id);
      recipe.ingredients.forEach((ing, j) => {
        if (!known.has(ing.id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `unknown ingredient: ${ing.id}`,
            path: ["recipes", i, "ingredients", j, "id"],
          });
        }
      });
      recipe.substitutions.forEach((sub, j) => {
        for (const key of ["from", "to"] as const) {
          if (!known.has(sub[key])) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `unknown substitution ingredient: ${sub[key]}`,
              path: ["recipes", i, "substitutions", j, key],
            });
          }
        }
      });
    });
  });

export type Allergen = z.infer<typeof allergenEnum>;
export type Nutrition = z.infer<typeof nutritionSchema>;
export type IngredientDef = z.infer<typeof ingredientDefSchema>;
export type Unit = IngredientDef["unit"];
export type RecipeIngredient = z.infer<typeof recipeIngredientSchema>;
export type Substitution = z.infer<typeof substitutionSchema>;
export type Recipe = z.infer<typeof recipeSchema>;
export type Catalog = z.infer<typeof catalogSchema>;
