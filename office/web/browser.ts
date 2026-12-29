import type { Paths } from "../../src/paths.ts";
import type { Office, OfficeOptions } from "../server/office.ts";

/** Hook used by tests to inject fake services. Empty in production (`build.ts`). */
export const browser: {
  pretend?: boolean;
  office?(p: Paths): Partial<OfficeOptions>;
  ready?(p: Paths, office: Office): Promise<void>;
} = {};
