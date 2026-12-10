import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as storage from "../lib/storage";
import { loadDashboardCardsConfig, resetDashboardCardsConfig, saveDashboardCardsConfig } from "./dashboardCards";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("public IP dashboard card", () => {
  beforeEach(() => {
    vi.spyOn(storage, "loadStoredJson").mockReturnValue(null);
    vi.spyOn(storage, "saveStoredJson").mockImplementation(() => undefined);
    vi.spyOn(storage, "removeStoredValue").mockImplementation(() => undefined);
  });

  it("is enabled by default on mobile and desktop", () => {
    expect(loadDashboardCardsConfig(false).enabled).toContain("publicIp");
    expect(loadDashboardCardsConfig(true).enabled).toContain("publicIp");
  });

  it("adds the card for existing saved configurations without a version marker", () => {
    vi.mocked(storage.loadStoredJson).mockReturnValue({ enabled: ["status"], order: ["status"] });
    const config = loadDashboardCardsConfig(false);
    expect(config.enabled).toContain("status");
    expect(config.enabled).toContain("publicIp");
    expect(config.order).toContain("publicIp");
    expect(config.version).toBe(1);
  });

  it("does not re-enable a card explicitly disabled after version 1 was stored", () => {
    vi.mocked(storage.loadStoredJson).mockReturnValue({ enabled: ["status"], order: ["status", "publicIp"], version: 1 });
    expect(loadDashboardCardsConfig(false).enabled).toEqual(["status"]);
  });

  it("persists versioned card configuration through the storage wrapper", () => {
    const config = loadDashboardCardsConfig(false);
    saveDashboardCardsConfig(config);
    expect(storage.saveStoredJson).toHaveBeenCalledWith("dashboard-cards", expect.objectContaining({ version: 1, enabled: expect.arrayContaining(["publicIp"]) }));
  });

  it("restores the public IP card on reset", () => {
    expect(resetDashboardCardsConfig(false).enabled).toContain("publicIp");
  });
});
