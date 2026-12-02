/** Token source types. See docs in frontend/README.md (Design system). */
export interface SemanticValue {
  light: string;
  dark: string;
}

export interface TokenSource {
  /** Schema version of the token source. Bump on breaking token renames. */
  version: string;
  /**
   * Primitive keys whose values are verified (not provisional).
   * Everything else is PROVISIONAL until the Figma extraction is verified.
   */
  verified: readonly string[];
  /** Primitive values keyed by dotted path, e.g. "color.neutral.50". */
  primitives: Readonly<Record<string, string>>;
  /** Semantic roles. Values must be references like "{color.neutral.50}". */
  semantic: Readonly<Record<string, SemanticValue>>;
  /** Component variant tokens. Values are references or plain literals. */
  components: Readonly<Record<string, string>>;
}

export interface TokenIssue {
  kind: "missing-reference" | "literal-in-semantic" | "bad-key" | "unverified-accent";
  key: string;
  detail: string;
}
