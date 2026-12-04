// PERM-ENFORCE-1 — the shape a server action returns when it refuses a caller.
// Shared by server and client (no server-only imports), so a caller can tell a
// refusal from real data instead of mistaking it for an empty result.

export type Refusal = { ok: false; error: string };

export function isRefusal(x: unknown): x is Refusal {
  return (
    typeof x === "object" &&
    x !== null &&
    !Array.isArray(x) &&
    (x as { ok?: unknown }).ok === false &&
    typeof (x as { error?: unknown }).error === "string"
  );
}
