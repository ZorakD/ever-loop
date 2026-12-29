/**
 * EverLoop runs on the owner's computer (default), or optionally as a static
 * website whose server runs inside the visitor's browser (`office/web`).
 * Everything stays identical except places that ask here.
 */

/** The origin of the website (e.g. https://everloop.vercel.app). Undefined on a local computer. */
export const siteOf = (): string | undefined => process.env.EVERLOOP_SITE;

/** Where Google OAuth redirects back when running as a website. */
export const returnTo = (site: string): string => `${site}/google`;
