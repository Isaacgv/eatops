// The 12 fictional departments (brief §5.2). Each maps to real functions/steps (§5.4);
// their states are derived from recorded execution events, never from animation.
// `runs` names the workflow and `api` the Inngest primitive that backs the department.
export const DEPARTMENT_FILES = [
  { name: "Ingredient Intelligence", duty: "Counts what is really in the fridge.", quote: "We have reason to believe there is an onion.", runs: "evaluate-recipes", api: "step.run" },
  { name: "Recipe Selection Bureau", duty: "Scores all 30 recipes and shortlists the best.", quote: "Your craving has been assigned a number.", runs: "evaluate-recipes", api: "group.experiment" },
  { name: "Time Management Office", duty: "Checks prep and cooking against your time limit.", quote: "Dinner at eight is a target, not a promise.", runs: "inspect-time", api: "step.invoke + throttle" },
  { name: "Food Safety Department", duty: "Rejects anything that hits a declared allergy or diet.", quote: "No. And we will not be asked again.", runs: "inspect-safety", api: "NonRetriableError" },
  { name: "Nutrition Committee", duty: "Estimates calories and macros per serving.", quote: "The committee acknowledges the cheese.", runs: "evaluate-recipes", api: "step.run" },
  { name: "Budget Control", duty: "Compares the estimated cost with your budget.", quote: "Have you considered lentils?", runs: "inspect-budget", api: "step.invoke + throttle" },
  { name: "Preference Affairs", duty: "Weighs everyone's likes and dislikes.", quote: "Marie's position on mushrooms is noted.", runs: "evaluate-recipes", api: "step.run" },
  { name: "Substitution Authority", duty: "Swaps missing or unsafe ingredients when a safe option exists.", quote: "Form 12-B: one lemon in lieu of one lime.", runs: "evaluate-recipes", api: "step.run" },
  { name: "Quality Assurance", duty: "Re-checks the winning recipe before it is approved.", quote: "We checked it again. You're welcome.", runs: "final-approval", api: "step.run" },
  { name: "Democratic Review Board", duty: "Collects the ballots and counts them.", quote: "Every voice matters until the deadline.", runs: "run-voting", api: "step.waitForEvent" },
  { name: "Executive Approval", duty: "Confirms that the Captain, and only the Captain, signed.", quote: "Sign here. And here. And here.", runs: "final-approval", api: "NonRetriableError" },
  { name: "Certificate Office", duty: "Issues the one certificate that lets you eat.", quote: "You may now approach the stove.", runs: "final-approval", api: "step.run" },
] as const;

export const DEPARTMENTS = DEPARTMENT_FILES.map((d) => d.name);
