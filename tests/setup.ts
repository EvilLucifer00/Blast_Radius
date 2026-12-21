import { beforeEach, vi } from "vitest";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => {
    throw new Error("Inject a mock transport for network calls in unit tests.");
  }));
});
