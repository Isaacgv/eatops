import raw from "../../../catalog/v1.json";
import { catalogSchema, type Catalog } from "./schema";

export function loadCatalog(): Catalog {
  return catalogSchema.parse(raw);
}
