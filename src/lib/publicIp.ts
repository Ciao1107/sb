export interface PublicIpInfo {
  ip: string;
  country: string;
  countryCode: string;
  countryName: string;
  service?: "ipwho.is" | "ipinfo.io";
}

export type PublicIpRegion = "domestic" | "overseas";

export function publicIpRegion(countryCode: string): PublicIpRegion {
  return countryCode.trim().toUpperCase() === "CN" ? "domestic" : "overseas";
}

function validIpv4(value: string): boolean {
  const parts = value.split(".");
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function validIpv6(value: string): boolean {
  if (!value.includes(":" ) || !/^[\da-f:.]+$/i.test(value)) return false;
  try {
    const parsed = new URL(`http://[${value}]/`);
    return parsed.hostname.length > 2 && parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]");
  } catch {
    return false;
  }
}

export function parsePublicIpInfo(value: unknown): PublicIpInfo | null {
  if (typeof value !== "object" || value === null) return null;
  const data = value as Record<string, unknown>;
  if (data.success !== true || typeof data.ip !== "string" || typeof data.country !== "string" || typeof data.country_code !== "string") return null;
  const ip = data.ip.trim();
  const country = data.country.trim();
  const countryCode = data.country_code.trim().toUpperCase();
  if (!(validIpv4(ip) || validIpv6(ip)) || country.length === 0 || country.length > 100 || !/^[A-Z]{2}$/.test(countryCode)) return null;
  return { ip, country: countryCode === "CN" ? "China" : country, countryCode, countryName: country };
}

export async function fetchPublicIpInfo(fetcher: typeof fetch, signal: AbortSignal): Promise<PublicIpInfo> {
  try {
    const response = await fetcher("https://ipwho.is/", { cache: "no-store", signal });
    if (!response.ok) throw new Error(`IP lookup HTTP ${response.status}`);
    const parsed = parsePublicIpInfo(await response.json());
    if (!parsed) throw new Error("Invalid IP lookup response");
    return { ...parsed, service: "ipwho.is" };
  } catch (primaryError) {
    if (signal.aborted) throw primaryError;
  }
  const response = await fetcher("https://ipinfo.io/json", { cache: "no-store", signal });
  if (!response.ok) throw new Error(`Fallback IP lookup HTTP ${response.status}`);
  const value: unknown = await response.json();
  if (typeof value !== "object" || value === null) throw new Error("Invalid fallback IP lookup response");
  const data = value as Record<string, unknown>;
  const parsed = parsePublicIpInfo({ success: true, ip: data.ip, country: data.country, country_code: data.country });
  if (!parsed) throw new Error("Invalid fallback IP data");
  return { ...parsed, service: "ipinfo.io" };
}
