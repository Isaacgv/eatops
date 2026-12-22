import { loadCatalog } from "@/lib/catalog/load";
import { json } from "@/lib/api/helpers";

export async function GET() {
  const catalog = loadCatalog();
  const list = Object.entries(catalog.ingredients)
    .filter(([, def]) => !def.pantry)
    .map(([id, def]) => ({ id, name: def.name, unit: def.unit }));
  return json(list);
}
