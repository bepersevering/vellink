import { describe, expect, it } from "vitest";
import { basicAuthHeader, createMemoryCredentialStore, type CredentialStore } from "./credentials";

describe("credential stores", () => {
  it("stores and deletes credentials in memory", async () => {
    const store: CredentialStore = createMemoryCredentialStore();
    await store.set("svc", "user", { username: "user", secret: "top-secret" });
    expect(await store.get("svc", "user")).toEqual({
      username: "user",
      secret: "top-secret",
    });
    await store.delete("svc", "user");
    expect(await store.get("svc", "user")).toBeUndefined();
  });

  it("isolates services and accounts", async () => {
    const store = createMemoryCredentialStore();
    await store.set("a", "u", { username: "u", secret: "1" });
    await store.set("b", "u", { username: "u", secret: "2" });
    expect((await store.get("a", "u"))?.secret).toBe("1");
    expect((await store.get("b", "u"))?.secret).toBe("2");
  });

  it("builds a Basic Auth header", () => {
    expect(basicAuthHeader({ username: "u", secret: "p" })).toBe("Basic dTpw");
  });

  it("does not expose secrets through toString", () => {
    const store = createMemoryCredentialStore();
    expect(String(store)).not.toContain("secret");
  });
});
