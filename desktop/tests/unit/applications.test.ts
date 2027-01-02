import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => tmpdir() }, safeStorage: { isEncryptionAvailable: () => false } }));
const { Store } = await import("../../src/main/store");

describe("applications on the desktop", () => {
  it("keeps applications in the settings file and imports them from the browser", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hepi-"));
    const store = new Store(dir);
    expect(store.applications).toEqual([]);
    const r = store.importExtensionExport(
      JSON.stringify({
        applications: [
          { company: "Acme", role: "Developer", url: "https://acme.com/jobs/1", status: "interview", source: "hepi", appliedAt: 1_700_000_000_000 },
          { company: "Acme", role: "", url: "https://acme.com/jobs/1/apply" },
          { nonsense: true },
        ],
      }),
    );
    expect(r.applications).toBe(2);
    expect(store.applications).toHaveLength(1);
    expect(store.applications[0]).toMatchObject({ company: "Acme", role: "Developer", status: "interview" });
    expect(new Store(dir).applications).toHaveLength(1); // saved to disk
    writeFileSync(path.join(dir, "x.json"), "{}");
  });
});
