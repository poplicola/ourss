/** @type {import('tailwindcss').Config} */

// Field-Lab Modernism tokens. The CSS variables live in src/index.css and flip
// for dark mode; Tailwind only ever references the variable, never a raw hex,
// so every page follows the theme through the same handful of tokens.
const tint = (pct) => `color-mix(in srgb, var(--accent) ${pct}%, var(--paper))`;

const accentScale = {
  DEFAULT: 'var(--accent)',
  50: tint(6),
  100: tint(12),
  200: tint(22),
  300: tint(40),
  400: tint(70),
  500: 'var(--accent)',
  600: 'var(--accent)',
  700: 'var(--accent-deep)',
  800: 'var(--accent-deep)',
  900: 'var(--accent-deep)',
};

export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    // Hard edges everywhere. Only `rounded-full` survives, for avatars.
    borderRadius: {
      none: '0',
      sm: '0',
      DEFAULT: '0',
      md: '0',
      lg: '0',
      xl: '0',
      '2xl': '0',
      '3xl': '0',
      full: '9999px',
      pill: '0',
    },
    // No floating cards. Every shadow utility resolves to nothing.
    boxShadow: {
      none: 'none',
      sm: 'none',
      DEFAULT: 'none',
      md: 'none',
      lg: 'none',
      xl: 'none',
      '2xl': 'none',
      inner: 'none',
      layered: 'none',
      'layered-lg': 'none',
      'layered-dark': 'none',
    },
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Helvetica', 'Arial', 'sans-serif'],
        display: ['"Inter Tight"', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      maxWidth: {
        prose: '36rem',
        tight: '30rem',
        narrow: '24rem',
        list: '70ch',
      },
      colors: {
        canvas: {
          DEFAULT: 'var(--paper)',
        },
        surface: {
          DEFAULT: 'var(--paper)',
          raised: 'var(--paper)',
          sunken: 'var(--paper-sunken)',
        },
        ink: {
          DEFAULT: 'var(--ink)',
          secondary: 'var(--ink-secondary)',
          muted: 'var(--ink-muted)',
          faint: 'var(--ink-faint)',
        },
        // Rules. `edge` is the structural 1px ink rule; `edge-subtle` is the
        // quieter rule between rows inside a section.
        edge: {
          DEFAULT: 'var(--rule)',
          subtle: 'var(--rule-soft)',
          strong: 'var(--rule)',
        },
        paper: 'var(--paper)',
        accent: accentScale,
        primary: accentScale,
        signal: 'var(--signal)',
        pine: 'var(--pine)',
        dark: {
          bg: 'var(--paper)',
          card: 'var(--paper-sunken)',
          border: 'var(--rule-soft)',
          hover: 'var(--paper-hover)',
        },
        // Neutral scale used by pages that still carry Tailwind gray classes.
        gray: {
          50: 'var(--paper-sunken)',
          100: 'var(--paper-sunken)',
          200: 'var(--rule-soft)',
          300: 'var(--rule-soft)',
          400: 'var(--ink-faint)',
          500: 'var(--ink-muted)',
          600: 'var(--ink-muted)',
          700: 'var(--ink-secondary)',
          800: 'var(--ink)',
          900: 'var(--ink)',
        },
        secondary: {
          50: 'var(--paper-sunken)',
          100: 'var(--paper-sunken)',
          200: 'var(--rule-soft)',
          300: 'var(--rule-soft)',
          400: 'var(--ink-faint)',
          500: 'var(--ink-muted)',
          600: 'var(--ink-muted)',
          700: 'var(--ink-secondary)',
          800: 'var(--ink)',
          900: 'var(--ink)',
        },
        golden: {
          50: 'var(--paper-sunken)',
          100: 'var(--paper-sunken)',
          200: 'var(--rule-soft)',
          300: 'var(--rule-soft)',
          400: 'var(--ink-faint)',
          500: 'var(--ink)',
          600: 'var(--ink)',
          700: 'var(--ink)',
          800: 'var(--ink)',
          900: 'var(--ink)',
        },
        positive: {
          DEFAULT: 'var(--pine)',
          dark: 'var(--pine)',
          light: 'var(--pine)',
        },
        negative: {
          DEFAULT: 'var(--signal)',
          dark: 'var(--signal)',
          light: 'var(--signal)',
        },
        warning: {
          DEFAULT: 'var(--signal)',
          dark: 'var(--signal)',
          light: 'var(--signal)',
        },
        info: {
          DEFAULT: 'var(--accent)',
          dark: 'var(--accent-deep)',
          light: 'var(--accent)',
        },
      },
      animation: {
        'fade-in': 'fade-in 120ms ease-out',
        'slide-up': 'slide-up 120ms ease-out',
        'like-bounce': 'like-bounce 0.4s ease-out',
        'check-bounce': 'check-bounce 0.3s ease-out',
        'spin-slow': 'spin 1s linear infinite',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'slide-up': {
          from: { transform: 'translateY(6px)', opacity: '0' },
          to: { transform: 'translateY(0)', opacity: '1' },
        },
        'like-bounce': {
          '0%': { transform: 'scale(1)' },
          '30%': { transform: 'scale(1.2)' },
          '100%': { transform: 'scale(1)' },
        },
        'check-bounce': {
          '0%': { transform: 'scale(0.6)', opacity: '0' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
      },
    },
  },
  plugins: [],
}
