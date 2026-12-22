import type { Allergen, Nutrition, Substitution, Unit } from "../catalog/schema";

export type { Allergen, Substitution, Unit };

export type InventoryItem = {
  ingredientId: string;
  quantity: number;
};

export type Diet = "vegetarian" | "vegan";

export type ParticipantPreference = {
  participantId: string;
  diet?: Diet;
  allergies: Allergen[];
  likes: string[];
  dislikes: string[];
};

export type Constraints = {
  servings: number;
  timeLimitMinutes: number;
  budgetLimit: number;
  preferences: ParticipantPreference[];
};

export type Variant = "A" | "B";

export type ProposalStatus = "proposed" | "blocked" | "excluded";

export type ScaledIngredient = {
  id: string;
  name: string;
  quantity: number;
  unit: Unit;
  optional: boolean;
  available: boolean;
  substitutedBy?: string;
};

export type ScoreBreakdown = {
  ingredientMatch: number;
  time: number;
  preference: number;
  budget: number;
};

export type Proposal = {
  recipeId: string;
  recipeName: string;
  status: ProposalStatus;
  score: number;
  reasons: string[];
  allergens: Allergen[];
  vegetarian: boolean;
  totalMinutes: number;
  estimatedCost: number;
  /** Estimate per serving. */
  nutrition: Nutrition;
  missing: string[];
  ingredients: ScaledIngredient[];
  substitutionsApplied: Substitution[];
  budgetExceeded: boolean;
  scoreBreakdown: ScoreBreakdown;
};

export type EvaluationResult = {
  catalogVersion: string;
  algorithmVersion: string;
  variant: Variant;
  proposals: Proposal[];
};
