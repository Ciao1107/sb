import { describe, expect, it, vi } from "vitest";

import { fetchPublicIpInfo, parsePublicIpInfo, publicIpRegion } from "./publicIp";

describe("parsePublicIpInfo", () => {
  it("accepts a valid IPv4 response", () => {
    expect(parsePublicIpInfo({ success: true, ip: "203.0.113.8", country: "China", country_code: "cn" })).toEqual({ ip: "203.0.113.8", country: "China", countryCode: "CN", countryName: "China" });
  });

  it("accepts an IPv6 response", () => {
    expect(parsePublicIpInfo({ success: true, ip: "2001:db8::1", country: "Hong Kong", country_code: "HK" })?.ip).toBe("2001:db8::1");
  });

  it.each([
    null,
    {},
    { success: false, ip: "203.0.113.8", country: "China", country_code: "CN" },
    { success: true, ip: "999.2.3.4", country: "China", country_code: "CN" },
    { success: true, ip: "203.0.113.8", country: "", country_code: "CN" },
    { success: true, ip: "203.0.113.8", country: "China", country_code: "CHN" },
  ])("rejects malformed or unsuccessful responses", (value) => {
    expect(parsePublicIpInfo(value)).toBeNull();
  });
});

describe("fetchPublicIpInfo", () => {
  it("falls back to ipinfo.io after the primary service is rate-limited", async () => {
    const calls: string[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === "https://ipwho.is/") return new Response("rate limited", { status: 429 });
      return new Response(JSON.stringify({ ip: "112.119.44.26", country: "HK" }), { status: 200 });
    });
    const result = await fetchPublicIpInfo(fetcher, new AbortController().signal);
    expect(calls).toEqual(["https://ipwho.is/", "https://ipinfo.io/json"]);
    expect(result).toMatchObject({ ip: "112.119.44.26", countryCode: "HK", countryName: "HK", service: "ipinfo.io" });
    expect(publicIpRegion(result.countryCode)).toBe("overseas");
  });

  it("does not fall back when the request is cancelled", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(async () => { throw new DOMException("Aborted", "AbortError"); });
    controller.abort();
    await expect(fetchPublicIpInfo(fetcher, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("uses the primary service when it returns a valid response", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ success: true, ip: "203.0.113.8", country: "China", country_code: "CN" }), { status: 200 }));
    await expect(fetchPublicIpInfo(fetcher, new AbortController().signal)).resolves.toMatchObject({ ip: "203.0.113.8", countryCode: "CN", countryName: "China", service: "ipwho.is" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});


describe("publicIpRegion", () => {
  it("uses country code rather than country-name substring matching", () => {
    expect(publicIpRegion("CN")).toBe("domestic");
    expect(publicIpRegion("cn")).toBe("domestic");
    expect(publicIpRegion("HK")).toBe("overseas");
    expect(publicIpRegion("TW")).toBe("overseas");
  });
});
