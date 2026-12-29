import { returnTo } from "../../src/site.ts";

/**
 * Origin of the browser-hosted website (`../web`), or null when running on the
 * local PC server (`http://localhost:4310`). Guarded for Next.js SSR prerender.
 */
export const SITE =
  process.env.NEXT_PUBLIC_EVERLOOP_WEB && typeof location !== "undefined"
    ? location.origin
    : null;

export const RETURN_TO = SITE ? returnTo(SITE) : "";
