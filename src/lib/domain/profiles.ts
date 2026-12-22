import type { Diet } from "../engine/types";

export type VirtualProfile = {
  name: string;
  diet?: Diet;
  likes: string[];
  dislikes: string[];
  budgetSensitivity: number;
  timeSensitivity: number;
  votingPolicy: "reject-mushroom-and-meat" | "budget-first" | "speed-first";
};

export const VIRTUAL_PROFILES: VirtualProfile[] = [
  {
    name: "Marie",
    diet: "vegetarian",
    likes: ["vegetarian"],
    dislikes: ["mushroom"],
    budgetSensitivity: 0.5,
    timeSensitivity: 0.4,
    votingPolicy: "reject-mushroom-and-meat",
  },
  {
    name: "Lucas",
    likes: ["pasta", "budget"],
    dislikes: [],
    budgetSensitivity: 0.9,
    timeSensitivity: 0.3,
    votingPolicy: "budget-first",
  },
  {
    name: "Sophie",
    likes: ["quick"],
    dislikes: [],
    budgetSensitivity: 0.3,
    timeSensitivity: 0.9,
    votingPolicy: "speed-first",
  },
];

export type ProposalDetails = {
  vegetarian: boolean;
  totalMinutes: number;
  estimatedCost: number;
  category: string;
  ingredients: { id: string }[];
};

export type VotingContext = {
  budgetLimit: number;
  timeLimitMinutes: number;
};

// Deterministic vote: same proposal + profile always produces the same vote.
export function virtualVote(
  policy: VirtualProfile["votingPolicy"],
  proposal: ProposalDetails,
  ctx: VotingContext,
): "approve" | "reject" | "abstain" {
  switch (policy) {
    case "reject-mushroom-and-meat":
      if (!proposal.vegetarian || proposal.ingredients.some((i) => i.id === "mushroom")) {
        return "reject";
      }
      return "approve";
    case "budget-first":
      if (proposal.estimatedCost > ctx.budgetLimit) return "reject";
      if (proposal.category === "pasta" || proposal.estimatedCost <= ctx.budgetLimit * 0.6) {
        return "approve";
      }
      return "abstain";
    case "speed-first":
      return proposal.totalMinutes <= 20 ? "approve" : "abstain";
  }
}
