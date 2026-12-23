// The 12 fictional departments (brief §5.2). Each maps to real functions/steps (§5.4);
// their states are derived from recorded execution events, never from animation.
// `runs` names the workflow and `api` the Inngest primitive that backs the department.
// Numbered in the order they really act; the inspections run in parallel.
export const DEPARTMENT_FILES = [
  { phase: "scoring", name: "Ingredient Intelligence", duty: "Counts what is really in the fridge.", quote: "We have reason to believe there is an onion.", runs: "evaluate-recipes", api: "step.run" },
  { phase: "scoring", name: "Recipe Selection Bureau", duty: "Scores all 30 recipes and shortlists the best.", quote: "Your craving has been assigned a number.", runs: "evaluate-recipes", api: "group.experiment" },
  { phase: "scoring", name: "Preference Affairs", duty: "Weighs everyone's likes and dislikes.", quote: "Marie's position on mushrooms is noted.", runs: "evaluate-recipes", api: "step.run" },
  { phase: "scoring", name: "Substitution Authority", duty: "Swaps missing or unsafe ingredients when a safe option exists.", quote: "Form 12-B: one lemon in lieu of one lime.", runs: "evaluate-recipes", api: "step.run" },
  { phase: "scoring", name: "Nutrition Committee", duty: "Estimates calories and macros per serving.", quote: "The committee acknowledges the cheese.", runs: "evaluate-recipes", api: "step.run" },
  { phase: "inspecting", name: "Time Management Office", duty: "Checks prep and cooking against your time limit.", quote: "Dinner at eight is a target, not a promise.", runs: "inspect-time", api: "step.invoke + throttle" },
  { phase: "inspecting", name: "Food Safety Department", duty: "Rejects anything that hits a declared allergy or diet.", quote: "No. And we will not be asked again.", runs: "inspect-safety", api: "NonRetriableError" },
  { phase: "inspecting", name: "Budget Control", duty: "Compares the estimated cost with your budget.", quote: "Have you considered lentils?", runs: "inspect-budget", api: "step.invoke + throttle" },
  { phase: "voting", name: "Democratic Review Board", duty: "Collects the ballots and counts them.", quote: "Every voice matters until the deadline.", runs: "run-voting", api: "step.waitForEvent" },
  { phase: "signing", name: "Executive Approval", duty: "Confirms that the Captain, and only the Captain, signed.", quote: "Sign here. And here. And here.", runs: "final-approval", api: "NonRetriableError" },
  { phase: "signing", name: "Quality Assurance", duty: "Re-checks the winning recipe before the certificate is issued.", quote: "We checked it again. You're welcome.", runs: "final-approval", api: "step.run" },
  { phase: "signing", name: "Certificate Office", duty: "Issues the one certificate that lets you eat.", quote: "You may now approach the stove.", runs: "final-approval", api: "step.run" },
] as const;

export const PHASES = [
  { id: "scoring", title: "Scoring", text: "Every change to the fridge starts here." },
  { id: "inspecting", title: "Inspecting in parallel", text: "Three departments work at the same time." },
  { id: "voting", title: "Voting", text: "Waits for the people." },
  { id: "signing", title: "Signing", text: "One after another, once the Captain approves." },
] as const;

export const DEPARTMENTS = DEPARTMENT_FILES.map((d) => d.name);
