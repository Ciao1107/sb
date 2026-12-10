import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";

const INPUTS = ["src", "scripts", "public", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "vite.config.ts", "tsconfig.json", "index.html", "pwa-assets.config.ts", "eslint.config.js", "stylelint.config.js"];
const EXCLUDED = /(^|\/)(\.git|node_modules|dist|vendor|coverage|\.cache|__tests__)(\/|$)|\.(test|spec)\.[^.]+$/;
function collect(root: string, path: string, files: string[]): void {
  const full = resolve(root, path);
  try {
    const entries = readdirSync(full, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"));
    for (const entry of entries) {
      const child = `${path}/${entry.name}`;
      if (EXCLUDED.test(child)) continue;
      if (entry.isDirectory()) collect(root, child, files);
      else if (entry.isFile()) files.push(child);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOTDIR" && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if ((error as NodeJS.ErrnoException).code === "ENOTDIR") files.push(path);
  }
}
export function dashboardIdentity(root: string, version: string): { version: string; buildId: string } {
  const files: string[] = [];
  for (const path of INPUTS) collect(root, path, files);
  const hash = createHash("sha256");
  for (const file of [...new Set(files)].sort()) {
    const name = Buffer.from(relative(root, resolve(root, file)));
    const data = readFileSync(resolve(root, file));
    const lengths = Buffer.alloc(16); lengths.writeBigUInt64BE(BigInt(name.length), 0); lengths.writeBigUInt64BE(BigInt(data.length), 8);
    hash.update(lengths).update(name).update(data);
  }
  return { version, buildId: hash.digest("hex").slice(0, 20) };
}
