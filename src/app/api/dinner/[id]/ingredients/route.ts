import { z } from "zod";
import { adminClient } from "@/lib/db/admin";
import { loadCatalog } from "@/lib/catalog/load";
import { bumpAndReevaluate, fail, getSession, json } from "@/lib/api/helpers";

const catalog = loadCatalog();

const addSchema = z.object({
  ingredientId: z.string().min(1),
  quantity: z.number().positive().max(10000),
});

const EDITABLE_STATUSES = ["setup", "evaluating", "proposals_ready"];

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(id);
  if (!session) return fail("Dinner operation not found.", 404);
  if (!EDITABLE_STATUSES.includes(session.status)) {
    return fail("The fridge is locked while the Review Board is in session.");
  }
  const parsed = addSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid ingredient payload.");
  const def = catalog.ingredients[parsed.data.ingredientId];
  if (!def) return fail("Unknown ingredient.");

  const db = adminClient();
  const { error } = await db.from("ingredients").insert({
    session_id: id,
    ingredient_id: parsed.data.ingredientId,
    name: def.name,
    quantity: parsed.data.quantity,
    unit: def.unit,
    added_by: session.captain_participant_id,
    status: "available",
  });
  if (error) return fail(error.message, 500);
  await bumpAndReevaluate(id, "ingredient-added");
  return json({ ok: true }, 201);
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(id);
  if (!session) return fail("Dinner operation not found.", 404);
  if (!EDITABLE_STATUSES.includes(session.status)) {
    return fail("The fridge is locked while the Review Board is in session.");
  }
  const rowId = new URL(req.url).searchParams.get("rowId");
  if (!rowId) return fail("Missing rowId.");

  const db = adminClient();
  const { error } = await db.from("ingredients").delete().eq("id", rowId).eq("session_id", id);
  if (error) return fail(error.message, 500);
  await bumpAndReevaluate(id, "ingredient-removed");
  return json({ ok: true });
}
