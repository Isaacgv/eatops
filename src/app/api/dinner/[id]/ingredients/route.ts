import { z } from "zod";
import { adminClient } from "@/lib/db/admin";
import { loadCatalog } from "@/lib/catalog/load";
import {
  bumpVersion,
  emitChange,
  fail,
  getSession,
  interruptVoting,
  json,
  requireParticipant,
} from "@/lib/api/helpers";

const catalog = loadCatalog();

const addSchema = z.object({
  ingredientId: z.string().min(1),
  quantity: z.number().positive().max(10000),
  expectedVersion: z.number().int().min(1),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(id);
  if (!session) return fail("Dinner operation not found.", 404);
  const me = await requireParticipant(id, req.headers.get("x-participant-id"));
  if (!me) return fail("Not a participant of this operation.", 403);
  if (["approved", "cancelled"].includes(session.status)) return fail("This operation is closed.");
  const parsed = addSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid ingredient payload.");
  const def = catalog.ingredients[parsed.data.ingredientId];
  if (!def) return fail("Unknown ingredient.");
  if (!(await bumpVersion(id, parsed.data.expectedVersion))) {
    return fail("Version conflict: another participant changed the operation. Refresh and retry.", 409);
  }

  const db = adminClient();
  const { error } = await db.from("ingredients").insert({
    session_id: id,
    ingredient_id: parsed.data.ingredientId,
    name: def.name,
    quantity: parsed.data.quantity,
    unit: def.unit,
    added_by: me.id,
    status: "available",
  });
  if (error) return fail(error.message, 500);
  if (session.status === "voting") {
    await interruptVoting(id, `ingredient added by ${me.display_name}`, me.id);
  }
  await emitChange(id, "dinner.ingredient.added", "ingredient-added");
  return json({ ok: true }, 201);
}

const deleteSchema = z.object({
  rowId: z.string().uuid(),
  expectedVersion: z.number().int().min(1),
});

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(id);
  if (!session) return fail("Dinner operation not found.", 404);
  const me = await requireParticipant(id, req.headers.get("x-participant-id"));
  if (!me) return fail("Not a participant of this operation.", 403);
  if (["approved", "cancelled"].includes(session.status)) return fail("This operation is closed.");
  const parsed = deleteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid delete payload.");
  if (!(await bumpVersion(id, parsed.data.expectedVersion))) {
    return fail("Version conflict: another participant changed the operation. Refresh and retry.", 409);
  }

  const db = adminClient();
  const { error } = await db.from("ingredients").delete().eq("id", parsed.data.rowId).eq("session_id", id);
  if (error) return fail(error.message, 500);
  if (session.status === "voting") {
    await interruptVoting(id, `ingredient removed by ${me.display_name}`, me.id);
  }
  await emitChange(id, "dinner.ingredient.removed", "ingredient-removed");
  return json({ ok: true });
}
