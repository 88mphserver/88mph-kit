import { describe, expect, it } from "vitest";
import { validateAgainstSchema } from "../src/interpreter";
import type { SchemaRoot } from "../src/schema";

const root: SchemaRoot = {
  type: "object",
  properties: {
    name: { type: "string", minLength: 1, pattern: "^[a-z]+$" },
    count: { type: "integer", minimum: 1, maximum: 10 },
    flag: { type: "boolean" },
    tags: { type: "array", items: { type: "string" }, minItems: 1 },
    mode: { type: "string", enum: ["a", "b"] },
    fixed: { type: "string", const: "exact" },
    nested: {
      type: "object",
      properties: { inner: { type: "string" } },
      required: ["inner"],
    },
  },
  required: ["name"],
  $defs: {
    named: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
};

function errorsFor(input: unknown): string[] {
  return validateAgainstSchema(input, root).map((error) => `${error.path}: ${error.code}`);
}

describe("strict interpreter engine", () => {
  it("accepts a fully valid input", () => {
    expect(
      errorsFor({
        name: "abc",
        count: 5,
        flag: true,
        tags: ["x"],
        mode: "a",
        fixed: "exact",
        nested: { inner: "v" },
      }),
    ).toEqual([]);
  });

  it("reports missing required fields at the missing field's path", () => {
    expect(errorsFor({})).toEqual(["$.name: missing_required_field"]);
  });

  it("rejects unknown fields at any depth, naming the key", () => {
    const errors = errorsFor({ name: "abc", banana: 1, nested: { inner: "v", extra: true } });
    expect(errors).toContain("$.banana: unknown_field");
    expect(errors).toContain("$.nested.extra: unknown_field");
  });

  it("reports type mismatches with expected and received types", () => {
    const errors = errorsFor({ name: 5, count: "many", flag: "yes", tags: "nope", nested: [] });
    expect(errors).toContain("$.name: type_mismatch");
    expect(errors).toContain("$.count: type_mismatch");
    expect(errors).toContain("$.flag: type_mismatch");
    expect(errors).toContain("$.tags: type_mismatch");
    expect(errors).toContain("$.nested: type_mismatch");
  });

  it("distinguishes non-integer numbers from integers", () => {
    expect(errorsFor({ name: "abc", count: 1.5 })).toEqual(["$.count: type_mismatch"]);
  });

  it("enforces integer bounds inclusively", () => {
    expect(errorsFor({ name: "abc", count: 1 })).toEqual([]);
    expect(errorsFor({ name: "abc", count: 10 })).toEqual([]);
    expect(errorsFor({ name: "abc", count: 0 })).toEqual(["$.count: number_out_of_range"]);
    expect(errorsFor({ name: "abc", count: 11 })).toEqual(["$.count: number_out_of_range"]);
  });

  it("enforces enum, const, minLength, pattern, minItems", () => {
    expect(errorsFor({ name: "abc", mode: "c" })).toEqual(["$.mode: enum_mismatch"]);
    expect(errorsFor({ name: "abc", fixed: "other" })).toEqual(["$.fixed: const_mismatch"]);
    expect(errorsFor({ name: "" })).toEqual(["$.name: string_too_short"]);
    expect(errorsFor({ name: "ABC" })).toEqual(["$.name: pattern_mismatch"]);
    expect(errorsFor({ name: "abc", tags: [] })).toEqual(["$.tags: array_too_short"]);
  });

  it("validates array items individually", () => {
    const errors = errorsFor({ name: "abc", tags: ["ok", 7, 123] });
    expect(errors).toEqual(["$.tags[1]: type_mismatch", "$.tags[2]: type_mismatch"]);
  });

  it("resolves local $refs", () => {
    const refRoot: SchemaRoot = {
      type: "object",
      properties: { item: { $ref: "#/$defs/named" } },
      required: ["item"],
      $defs: {
        named: {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
        },
      },
    };
    const errors = validateAgainstSchema({ item: {} }, refRoot);
    expect(errors.map((error) => `${error.path}: ${error.code}`)).toEqual(["$.item.id: missing_required_field"]);
  });

  it("reports oneOf no-match with per-branch summaries", () => {
    const oneOfRoot: SchemaRoot = {
      type: "object",
      properties: {
        service: {
          oneOf: [
            {
              type: "object",
              title: "http",
              properties: { kind: { type: "string", const: "http" }, start: { type: "string" } },
              required: ["kind", "start"],
            },
            {
              type: "object",
              title: "worker",
              properties: { kind: { type: "string", const: "worker" }, consumes: { type: "array", items: { type: "string" } } },
              required: ["kind", "consumes"],
            },
          ],
        },
      },
      required: ["service"],
    };
    const errors = validateAgainstSchema({ service: { kind: "http" } }, oneOfRoot);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.code).toBe("oneof_no_match");
    expect(errors[0]?.message).toContain("http");
    expect(errors[0]?.message).toContain("worker");
    expect(errors[0]?.message).toContain("missing_required_field");

    const ambiguous = validateAgainstSchema(
      { service: { kind: "http" } },
      {
        type: "object",
        properties: {
          service: {
            oneOf: [
              { type: "object", title: "a", properties: { kind: { type: "string" } }, required: ["kind"] },
              {
                type: "object",
                title: "b",
                properties: { kind: { type: "string" }, start: { type: "string" } },
                required: ["kind"],
              },
            ],
          },
        },
      },
    );
    expect(ambiguous[0]?.code).toBe("oneof_multiple_match");
  });

  it("produces deterministically sorted errors regardless of walk order", () => {
    const first = validateAgainstSchema({ name: 1, zzz: 1, aaa: 1 }, root);
    const second = validateAgainstSchema({ aaa: 1, zzz: 1, name: 1 }, root);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });
});
