import type * as React from 'react';

export interface RichInputParsedToken {
  type: 'keyword' | 'combinator' | 'delimiter' | 'text' | 'whitespace';
  raw: string;
  start: number;
  end: number;
  operator?: string | null;
  keyword?: string;
  keywordLower?: string;
  innerValue?: string;
  rawValue?: string;
  quoted?: boolean;
  combinator?: string;
  delimiter?: string;
  pair?: string;
  role?: 'open' | 'close';
}

export interface RichInputParsedQuery {
  raw: string;
  tokens: RichInputParsedToken[];
}

export interface RichInputSelectDetail {
  type: 'keyword' | 'combinator' | 'value';
  operator: string | null;
  combinator?: string | null;
  keyword: string | null;
  value: string | null;
  label: string | null;
  query: string;
}

export interface RichInputSearchDetail {
  value: string;
  parsed: RichInputParsedQuery;
}

export interface RichInputElement extends HTMLElement {
  value: string;
  placeholder: string;
  disabled: boolean;
  name: string;
  operators: string[] | string;
  combinators: string[] | string;
  delimiters: string[] | string;
  selectionStart: number | null;
  selectionEnd: number | null;
  readonly inputElement: HTMLElement | null;
  getParsedQuery(): RichInputParsedQuery;
  getKeywords(): Array<{
    id: string;
    idLower: string;
    label: string;
    rawLabel: string | null;
    dataType: string;
    options: Array<{ value: string; label: string; text: string }>;
  }>;
  focus(options?: FocusOptions): void;
  blur(): void;
  select(): void;
  setSelectionRange(start: number, end: number, direction?: 'forward' | 'backward' | 'none'): void;
  hideSuggestions(): void;
  updateHighlights(): void;
}

declare global {
  namespace JSX {
    interface IntrinsicElements {
      'rich-input': React.DetailedHTMLProps<
        React.HTMLAttributes<RichInputElement>,
        RichInputElement
      > & {
        value?: string;
        placeholder?: string;
        disabled?: boolean;
        name?: string;
        operators?: string;
        combinators?: string;
        delimiters?: string;
        'highlight-quotes'?: 'include' | 'exclude';
        'aria-label'?: string;
        'aria-labelledby'?: string;
      };
    }
  }
}
