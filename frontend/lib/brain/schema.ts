/**
 * MineralFlow's own tool contract: a tool is a name, a description and a JSON
 * Schema for its arguments. Inference adapters translate this to whatever their
 * provider expects. Arguments are validated here, by MineralFlow, before any
 * tool runs — the engine never relies on a provider's "strict" mode, because
 * self-hosted models give no such guarantee.
 */

export interface JsonSchema {
  type?: "object" | "string" | "integer" | "number" | "boolean" | "array";
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: readonly (string | number)[];
}

export interface ToolSpec { name: string; description: string; parameters: JsonSchema }

/** Problems with a value against a schema (empty when valid). Covers the subset the tool schemas use. */
export function validateArgs(schema: JsonSchema, value: unknown, at = "arguments"): string[] {
  const p: string[] = [];
  if (schema.enum && !schema.enum.includes(value as string | number)) p.push(`${at} must be one of ${schema.enum.join(", ")}`);
  switch (schema.type) {
    case "object": {
      if (!value || typeof value !== "object" || Array.isArray(value)) { p.push(`${at} must be an object`); break; }
      const o = value as Record<string, unknown>;
      for (const k of schema.required ?? []) if (!(k in o)) p.push(`${at}.${k} is required`);
      for (const [k, v] of Object.entries(o)) {
        const s = schema.properties?.[k];
        if (!s) { if (schema.additionalProperties === false) p.push(`${at}.${k} is not an allowed field`); continue; }
        p.push(...validateArgs(s, v, `${at}.${k}`));
      }
      break;
    }
    case "array":
      if (!Array.isArray(value)) { p.push(`${at} must be an array`); break; }
      if (schema.items) value.forEach((v, i) => p.push(...validateArgs(schema.items!, v, `${at}[${i}]`)));
      break;
    case "string": if (typeof value !== "string") p.push(`${at} must be a string`); break;
    case "number": if (typeof value !== "number" || !Number.isFinite(value)) p.push(`${at} must be a number`); break;
    case "integer": if (!Number.isInteger(value)) p.push(`${at} must be an integer`); break;
    case "boolean": if (typeof value !== "boolean") p.push(`${at} must be true or false`); break;
  }
  return p;
}
