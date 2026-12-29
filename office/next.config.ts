process.env.NEXT_TELEMETRY_DISABLED ??= "1";

import { join } from "node:path";
import type { NextConfig } from "next";

export default {
  devIndicators: false,
  poweredByHeader: false,
  ...(process.env.NEXT_PUBLIC_EVERLOOP_WEB ? { output: "export" } : {}),
  // The names of the menus come from EverLoop itself, one folder up.
  turbopack: { root: join(import.meta.dirname, "..") },
} satisfies NextConfig;
