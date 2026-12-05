import { components } from "./components";
import { primitives, verifiedPrimitives } from "./primitives";
import { semantic } from "./semantic";
import type { TokenSource } from "./types";

export const tokenSource: TokenSource = {
  version: "0.1.0",
  verified: verifiedPrimitives,
  primitives,
  semantic,
  components,
};

export type { TokenSource, TokenIssue, SemanticValue } from "./types";
