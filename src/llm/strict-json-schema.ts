import { z, type ZodType } from 'zod';

/** JSON Schema keywords kept in a strict structured-output request. */
const STRUCTURAL = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'anyOf', 'description']);
/**
 * Value constraints Zod still enforces in code after the response arrives (plan §7.2). They
 * are left out of the request because strict modes reject or ignore them.
 */
const ENFORCED_IN_CODE = new Set([
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
]);

export class StrictSchemaError extends Error {
  constructor(path: string, problem: string) {
    super(`schema at ${path || '<root>'} cannot be sent in strict mode: ${problem}`);
    this.name = 'StrictSchemaError';
  }
}

type JsonSchema = Record<string, unknown>;

/**
 * The strict JSON Schema of a Zod schema, as structured output with `strict: true` requires
 * (docs/research/groq-limits.md §3.1): every object lists all of its properties as required
 * and sets `additionalProperties: false`. A schema with optional fields or free-form objects
 * cannot be expressed and throws, so a provider never silently receives a looser schema.
 */
export function strictJsonSchema(schema: ZodType): JsonSchema {
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'throw' }) as JsonSchema;
  delete json.$schema;
  return tighten(json, '');
}

function tighten(node: JsonSchema, path: string): JsonSchema {
  const out: JsonSchema = {};
  for (const [key, value] of Object.entries(node)) {
    if (ENFORCED_IN_CODE.has(key)) continue;
    if (!STRUCTURAL.has(key)) throw new StrictSchemaError(path, `unsupported keyword "${key}"`);
    out[key] = value;
  }
  if (out.type === 'object' || out.properties !== undefined) {
    if (out.additionalProperties !== undefined && out.additionalProperties !== false) {
      throw new StrictSchemaError(path, 'free-form object (only fixed properties are allowed)');
    }
    const properties = (out.properties ?? {}) as Record<string, JsonSchema>;
    const required = new Set((out.required ?? []) as string[]);
    for (const name of Object.keys(properties)) {
      if (!required.has(name)) throw new StrictSchemaError(`${path}.${name}`, 'optional property (make it nullable instead)');
    }
    out.properties = Object.fromEntries(
      Object.entries(properties).map(([name, child]) => [name, tighten(child, `${path}.${name}`)]),
    );
    out.required = Object.keys(properties);
    out.additionalProperties = false;
  }
  if (out.items !== undefined) out.items = tighten(out.items as JsonSchema, `${path}[]`);
  if (out.anyOf !== undefined) out.anyOf = (out.anyOf as JsonSchema[]).map((option, i) => tighten(option, `${path}|${i}`));
  return out;
}
