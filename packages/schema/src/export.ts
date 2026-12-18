// Writes the JSON Schemas used by the builder's JSON editor and documented in docs/schema.md.
// Run: npm run schema:export
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { SnapshotSchema, WidgetDefinitionSchema } from "./node.ts";

export function jsonSchemas(): Record<string, unknown> {
  return {
    "widget-definition.schema.json": z.toJSONSchema(WidgetDefinitionSchema, { unrepresentable: "any" }),
    "snapshot.schema.json": z.toJSONSchema(SnapshotSchema, { unrepresentable: "any" }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = join(dirname(fileURLToPath(import.meta.url)), "..", "json");
  mkdirSync(out, { recursive: true });
  for (const [name, schema] of Object.entries(jsonSchemas())) {
    writeFileSync(join(out, name), JSON.stringify(schema, null, 2) + "\n");
    console.log(`wrote ${join(out, name)}`);
  }
}
