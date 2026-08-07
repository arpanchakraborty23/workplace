import { describe, expect, it, beforeEach } from "vitest";
import { supabase } from "@/integrations/supabase/client";

/**
 * Regression tests for the mock query builder. Writes must be scoped to the
 * rows matched by chained filters (`.update(patch).eq("id", x)` / `.delete().eq(...)`),
 * NOT applied to every row in the table.
 */
describe("mock client write scoping", () => {
  beforeEach(async () => {
    if (typeof localStorage !== "undefined") localStorage.clear();
    await supabase.auth.signInWithPassword({ email: "admin@test.mock", password: "x" });
  });

  it("update only touches the targeted task", async () => {
    const before = (await supabase.from("tasks").select("*")).data!;
    expect(before.length).toBeGreaterThan(1);
    const target = before[0];

    await supabase.from("tasks").update({ assigned_to: "CHANGED" }).eq("id", target.id);

    const after = (await supabase.from("tasks").select("*")).data!;
    const changed = after.filter((t) => t.assigned_to === "CHANGED");
    expect(changed.length).toBe(1);
    expect(changed[0].id).toBe(target.id);
  });

  it("delete only removes the targeted task", async () => {
    const before = (await supabase.from("tasks").select("*")).data!;
    expect(before.length).toBeGreaterThan(1);
    const target = before[0];

    await supabase.from("tasks").delete().eq("id", target.id);

    const after = (await supabase.from("tasks").select("*")).data!;
    expect(after.length).toBe(before.length - 1);
    expect(after.some((t) => t.id === target.id)).toBe(false);
  });

  it("insert then select.single() chain inserts a row", async () => {
    const before = (await supabase.from("tasks").select("*")).data!.length;
    const { data } = await supabase.from("tasks").insert({ title: "test task", status: "todo" }).select("id").single();
    expect(data).not.toBeNull();

    const after = (await supabase.from("tasks").select("*")).data!;
    expect(after.length).toBe(before + 1);
  });
});