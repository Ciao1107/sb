// Build-only compatibility for Android/PRoot returning an empty CPU list.
// Preserve normal platforms; allow Terser to create one worker in this sandbox.
import os from "node:os";
import { syncBuiltinESMExports } from "node:module";

const originalCpus = os.cpus;
os.cpus = (...args) => {
  const cpus = originalCpus.apply(os, args);
  if (cpus.length > 0) return cpus;
  return [{
    model: "PRoot CPU fallback",
    speed: 0,
    times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 },
  }];
};
syncBuiltinESMExports();
