export const INTERNAL_KEYWORDS = [
  'feed',
  'from',
  'person',
  'in',
  'has',
  'folder',
  'author',
  'cadence',
  'is',
] as const;

export const DISCOVERY_KEYWORDS = [
  'find',
  'topic',
  'site',
  'url',
  'readby',
  'cited',
  'nearby',
  'youtube',
  'mastodon',
  'bluesky',
  'podcast',
  'reddit',
  'substack',
  'github',
  'arxiv',
  'news',
  'web',
  'smallweb',
  'arena',
  'scholar',
] as const;

export type InternalKeyword = (typeof INTERNAL_KEYWORDS)[number];
export type DiscoveryKeyword = (typeof DISCOVERY_KEYWORDS)[number];
export type QueryKeyword = InternalKeyword | DiscoveryKeyword;

const INTERNAL_SET = new Set<string>(INTERNAL_KEYWORDS);
const DISCOVERY_SET = new Set<string>(DISCOVERY_KEYWORDS);

export interface TermNode {
  type: 'term';
  value: string;
  phrase: boolean;
  negated: boolean;
}

export interface FilterNode {
  type: 'filter';
  key: QueryKeyword;
  value: string;
  quoted: boolean;
  negated: boolean;
  kind: 'internal' | 'discovery';
}

export interface AndNode {
  type: 'and';
  children: QueryExpr[];
}

export interface OrNode {
  type: 'or';
  children: QueryExpr[];
}

export interface NotNode {
  type: 'not';
  child: QueryExpr;
}

export type QueryExpr = TermNode | FilterNode | AndNode | OrNode | NotNode;

export interface ParsedRichQuery {
  raw: string;
  ast: QueryExpr | null;
  terms: Array<{ value: string; phrase: boolean; negated: boolean }>;
  filters: Array<{
    key: QueryKeyword;
    value: string;
    quoted: boolean;
    negated: boolean;
    kind: 'internal' | 'discovery';
  }>;
  internalFilters: Array<{
    key: InternalKeyword;
    value: string;
    quoted: boolean;
    negated: boolean;
  }>;
  discoveryFilters: Array<{
    key: DiscoveryKeyword;
    value: string;
    quoted: boolean;
    negated: boolean;
  }>;
  bareUrls: string[];
  hasOr: boolean;
  hasGrouping: boolean;
  hasNegation: boolean;
  ftsQuery: string | null;
  freeText: string;
}

type Token =
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'and' }
  | { type: 'or' }
  | { type: 'not_group' }
  | { type: 'term'; value: string; phrase: boolean; negated: boolean }
  | { type: 'filter'; key: QueryKeyword; value: string; quoted: boolean; negated: boolean; kind: 'internal' | 'discovery' }
  | { type: 'url'; value: string };

const URL_START_RE = /^https?:\/\//i;
const BARE_DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|org|net|io|co|dev|app|blog|news|press|pub|site|me|ca|uk|de|fr|nl|se|jp|au|nz|eu|ai|fm|tv|rs|sh|cc|xyz|info|edu|gov|social|space|studio|design|world|today|media|journal|magazine|tech|works|earth|link|page|lol|wtf|club|garden|coffee|guide|ink|town)(?:\/[^\s]*)?$/i;
const MASTODON_HANDLE_RE = /^@[a-z0-9_.-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

function readQuoted(input: string, start: number): { value: string; nextIndex: number } {
  // start points at the opening '"'
  let i = start + 1;
  let value = '';
  while (i < input.length) {
    const ch = input[i];
    if (ch === '\\' && i + 1 < input.length && (input[i + 1] === '"' || input[i + 1] === '\\')) {
      value += input[i + 1];
      i += 2;
      continue;
    }
    if (ch === '"') {
      return { value, nextIndex: i + 1 };
    }
    value += ch;
    i++;
  }
  // Unclosed quote: consume to end gracefully
  return { value, nextIndex: i };
}

function readUnquotedWord(input: string, start: number): { value: string; nextIndex: number } {
  let i = start;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch) || ch === '(' || ch === ')') break;
    i++;
  }
  return { value: input.slice(start, i), nextIndex: i };
}

function tokenize(input: string): { tokens: Token[]; bareUrls: string[]; hasGrouping: boolean } {
  const tokens: Token[] = [];
  const bareUrls: string[] = [];
  let hasGrouping = false;
  let i = 0;

  while (i < input.length) {
    if (/\s/.test(input[i])) {
      i++;
      continue;
    }

    if (input[i] === '(') {
      hasGrouping = true;
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }

    if (input[i] === ')') {
      hasGrouping = true;
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }

    // Prefix negation: -term, -"phrase", -key:value, -(group)
    let negated = false;
    if (input[i] === '-') {
      const next = input[i + 1];
      if (!next || /\s/.test(next)) {
        // Lone hyphen: skip safely
        i++;
        continue;
      }
      if (next === '(') {
        hasGrouping = true;
        tokens.push({ type: 'not_group' });
        tokens.push({ type: 'lparen' });
        i += 2;
        continue;
      }
      negated = true;
      i++;
    }

    // Quoted phrase: "repair cafe"
    if (input[i] === '"') {
      const { value, nextIndex } = readQuoted(input, i);
      i = nextIndex;
      const trimmed = value.trim();
      if (trimmed) {
        tokens.push({ type: 'term', value: trimmed, phrase: true, negated });
      }
      continue;
    }

    // Check for bare URL (https://... or http://...) before checking keyword:value
    const rest = input.slice(i);
    if (!negated && URL_START_RE.test(rest)) {
      const { value, nextIndex } = readUnquotedWord(input, i);
      i = nextIndex;
      bareUrls.push(value);
      tokens.push({ type: 'url', value });
      continue;
    }

    // Read up to whitespace or paren or colon
    let cursor = i;
    while (
      cursor < input.length &&
      !/\s/.test(input[cursor]) &&
      input[cursor] !== '(' &&
      input[cursor] !== ')' &&
      input[cursor] !== ':' &&
      input[cursor] !== '"'
    ) {
      cursor++;
    }

    const prefixCandidate = input.slice(i, cursor);
    const lowerKey = prefixCandidate.toLowerCase();

    if (
      cursor < input.length &&
      input[cursor] === ':' &&
      (INTERNAL_SET.has(lowerKey) || DISCOVERY_SET.has(lowerKey))
    ) {
      const kind: 'internal' | 'discovery' = INTERNAL_SET.has(lowerKey) ? 'internal' : 'discovery';
      const valStart = cursor + 1;
      let value = '';
      let quoted = false;

      if (valStart < input.length && input[valStart] === '"') {
        quoted = true;
        const parsed = readQuoted(input, valStart);
        value = parsed.value.trim();
        i = parsed.nextIndex;
      } else if (valStart < input.length && !/\s/.test(input[valStart]) && input[valStart] !== ')') {
        // For discovery keywords like find:, topic:, news:, arxiv:, podcast:, web:
        // allow normal unquoted token (including colons inside URLs like url:https://...)
        const parsed = readUnquotedWord(input, valStart);
        value = parsed.value.trim();
        i = parsed.nextIndex;
      } else {
        i = valStart;
      }

      if (value || kind === 'discovery') {
        tokens.push({
          type: 'filter',
          key: lowerKey as QueryKeyword,
          value,
          quoted,
          negated,
          kind,
        });
      }
      continue;
    }

    // Regular unquoted word (or unknown foo:bar)
    const { value, nextIndex } = readUnquotedWord(input, i);
    i = nextIndex;

    if (!negated && value === 'AND') {
      tokens.push({ type: 'and' });
      continue;
    }
    if (!negated && value === 'OR') {
      tokens.push({ type: 'or' });
      continue;
    }

    if (value) {
      tokens.push({ type: 'term', value, phrase: false, negated });
    }
  }

  return { tokens, bareUrls, hasGrouping };
}

class Parser {
  private pos = 0;
  public hasOr = false;
  public hasNegation = false;

  constructor(private readonly tokens: Token[]) {}

  parse(): QueryExpr | null {
    const expr = this.parseOr();
    return expr;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private consume(): Token | undefined {
    return this.tokens[this.pos++];
  }

  private parseOr(): QueryExpr | null {
    const first = this.parseAnd();
    if (!first) return null;

    const parts: QueryExpr[] = [first];
    while (this.peek()?.type === 'or') {
      this.consume();
      this.hasOr = true;
      const rhs = this.parseAnd();
      if (rhs) parts.push(rhs);
    }

    return parts.length === 1 ? parts[0] : { type: 'or', children: parts };
  }

  private parseAnd(): QueryExpr | null {
    const parts: QueryExpr[] = [];

    while (this.pos < this.tokens.length) {
      const tok = this.peek();
      if (!tok || tok.type === 'rparen' || tok.type === 'or') break;

      if (tok.type === 'and') {
        this.consume();
        continue;
      }

      const item = this.parsePrimary();
      if (item) {
        parts.push(item);
      } else {
        // Avoid infinite loops on unexpected stray tokens
        if (this.peek() === tok) this.consume();
      }
    }

    if (parts.length === 0) return null;
    return parts.length === 1 ? parts[0] : { type: 'and', children: parts };
  }

  private parsePrimary(): QueryExpr | null {
    const tok = this.peek();
    if (!tok) return null;

    if (tok.type === 'not_group') {
      this.consume();
      this.hasNegation = true;
      const inner = this.parsePrimary();
      if (!inner) return null;
      return { type: 'not', child: inner };
    }

    if (tok.type === 'lparen') {
      this.consume();
      const inner = this.parseOr();
      if (this.peek()?.type === 'rparen') {
        this.consume();
      }
      return inner;
    }

    if (tok.type === 'rparen') {
      // Unmatched closing paren — skip gracefully
      this.consume();
      return null;
    }

    if (tok.type === 'term') {
      this.consume();
      if (tok.negated) this.hasNegation = true;
      return {
        type: 'term',
        value: tok.value,
        phrase: tok.phrase,
        negated: tok.negated,
      };
    }

    if (tok.type === 'filter') {
      this.consume();
      if (tok.negated) this.hasNegation = true;
      return {
        type: 'filter',
        key: tok.key,
        value: tok.value,
        quoted: tok.quoted,
        negated: tok.negated,
        kind: tok.kind,
      };
    }

    if (tok.type === 'url') {
      this.consume();
      return {
        type: 'filter',
        key: 'url',
        value: tok.value,
        quoted: false,
        negated: false,
        kind: 'discovery',
      };
    }

    return null;
  }
}

/**
 * Sanitize a single search term or phrase into a 100% syntax-safe SQLite FTS5
 * MATCH expression. Strips all FTS5 operators & punctuation so malformed input
 * can never trigger an SQLite syntax error.
 */
export function buildSafeFtsTerm(rawValue: string, phrase = false): string | null {
  // Keep only Unicode letters, numbers, and whitespace; replace punctuation with space.
  const cleaned = rawValue
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;

  const words = cleaned.split(' ').filter(Boolean);
  if (words.length === 0) return null;

  if (phrase || words.length > 1) {
    // Double-quoted exact phrase match in FTS5; safe against reserved words (AND/OR/NOT/NEAR)
    return `"${words.join(' ')}"`;
  }

  const word = words[0];
  // Prefix match for 2+ char words so "repair" matches "repairs"/"repairing"
  return word.length >= 2 ? `"${word}"*` : `"${word}"`;
}

function buildPositiveFtsFromAst(expr: QueryExpr | null, insideNot = false): string | null {
  if (!expr) return null;

  switch (expr.type) {
    case 'term': {
      if (insideNot || expr.negated) return null;
      return buildSafeFtsTerm(expr.value, expr.phrase);
    }
    case 'filter':
      return null;
    case 'not':
      return null;
    case 'and': {
      const parts = expr.children
        .map(c => buildPositiveFtsFromAst(c, insideNot))
        .filter((p): p is string => Boolean(p));
      if (parts.length === 0) return null;
      if (parts.length === 1) return parts[0];
      return parts.join(' ');
    }
    case 'or': {
      const parts = expr.children
        .map(c => buildPositiveFtsFromAst(c, insideNot))
        .filter((p): p is string => Boolean(p));
      if (parts.length === 0) return null;
      if (parts.length === 1) return parts[0];
      return `(${parts.join(' OR ')})`;
    }
  }
}

export function buildSafeFtsQuery(input: string | ParsedRichQuery): string | null {
  const parsed = typeof input === 'string' ? parseRichQuery(input) : input;
  return buildPositiveFtsFromAst(parsed.ast);
}

export function looksLikeBareDomain(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  return BARE_DOMAIN_RE.test(trimmed);
}

export function looksLikeMastodonHandle(raw: string): boolean {
  return MASTODON_HANDLE_RE.test(raw.trim());
}

export function hasDiscoveryIntent(parsed: ParsedRichQuery): boolean {
  if (parsed.discoveryFilters.length > 0) return true;
  if (parsed.bareUrls.length > 0) return true;
  const trimmed = parsed.raw.trim();
  if (looksLikeBareDomain(trimmed)) return true;
  if (looksLikeMastodonHandle(trimmed)) return true;
  return false;
}

function collectNodes(
  expr: QueryExpr | null,
  negatedContext: boolean,
  terms: ParsedRichQuery['terms'],
  filters: ParsedRichQuery['filters']
): void {
  if (!expr) return;
  switch (expr.type) {
    case 'term':
      terms.push({
        value: expr.value,
        phrase: expr.phrase,
        negated: negatedContext ? !expr.negated : expr.negated,
      });
      return;
    case 'filter':
      filters.push({
        key: expr.key,
        value: expr.value,
        quoted: expr.quoted,
        negated: negatedContext ? !expr.negated : expr.negated,
        kind: expr.kind,
      });
      return;
    case 'not':
      collectNodes(expr.child, !negatedContext, terms, filters);
      return;
    case 'and':
    case 'or':
      for (const child of expr.children) {
        collectNodes(child, negatedContext, terms, filters);
      }
      return;
  }
}

export function parseRichQuery(input: string): ParsedRichQuery {
  const raw = (input || '').trim();
  if (!raw) {
    return {
      raw: '',
      ast: null,
      terms: [],
      filters: [],
      internalFilters: [],
      discoveryFilters: [],
      bareUrls: [],
      hasOr: false,
      hasGrouping: false,
      hasNegation: false,
      ftsQuery: null,
      freeText: '',
    };
  }

  const { tokens, bareUrls, hasGrouping } = tokenize(raw);
  const parser = new Parser(tokens);
  const ast = parser.parse();

  const terms: ParsedRichQuery['terms'] = [];
  const filters: ParsedRichQuery['filters'] = [];
  collectNodes(ast, false, terms, filters);

  const internalFilters = filters.filter(
    (f): f is { key: InternalKeyword; value: string; quoted: boolean; negated: boolean; kind: 'internal' } =>
      f.kind === 'internal'
  ).map(({ key, value, quoted, negated }) => ({ key, value, quoted, negated }));

  const discoveryFilters = filters.filter(
    (f): f is { key: DiscoveryKeyword; value: string; quoted: boolean; negated: boolean; kind: 'discovery' } =>
      f.kind === 'discovery'
  ).map(({ key, value, quoted, negated }) => ({ key, value, quoted, negated }));

  const ftsQuery = buildPositiveFtsFromAst(ast);
  const freeText = terms
    .filter(t => !t.negated)
    .map(t => t.value)
    .join(' ')
    .trim();

  return {
    raw,
    ast,
    terms,
    filters,
    internalFilters,
    discoveryFilters,
    bareUrls,
    hasOr: parser.hasOr,
    hasGrouping,
    hasNegation: parser.hasNegation,
    ftsQuery,
    freeText,
  };
}
