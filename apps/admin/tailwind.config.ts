import type { Config } from "tailwindcss";
import sharedPreset from "@repo/ui/tailwind.preset";

const config: Config = {
  presets: [sharedPreset as any],
  content: [
    "./src/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "../../packages/ui/src/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: 'hsl(var(--background) / <alpha-value>)',
        foreground: 'hsl(var(--foreground) / <alpha-value>)',
        card: {
          DEFAULT: 'rgb(var(--chrome-900) / <alpha-value>)',
          foreground: 'rgb(var(--text-main) / <alpha-value>)',
        },
        border: 'rgb(var(--chrome-800) / <alpha-value>)',
        input: 'rgb(var(--chrome-750) / <alpha-value>)',
        muted: {
          DEFAULT: 'rgb(var(--chrome-850) / <alpha-value>)',
          foreground: 'hsl(var(--muted-foreground) / <alpha-value>)',
        },
        chrome: {
          950: 'rgb(var(--chrome-950) / <alpha-value>)',
          900: 'rgb(var(--chrome-900) / <alpha-value>)',
          850: 'rgb(var(--chrome-850) / <alpha-value>)',
          800: 'rgb(var(--chrome-800) / <alpha-value>)',
          750: 'rgb(var(--chrome-750) / <alpha-value>)',
          700: 'rgb(var(--chrome-700) / <alpha-value>)',
        },
        terminal: {
          bg: 'rgb(var(--chrome-950) / <alpha-value>)',
          panel: 'rgb(var(--chrome-900) / <alpha-value>)',
          surface: 'rgb(var(--chrome-900) / <alpha-value>)',
          border: 'rgb(var(--chrome-800) / <alpha-value>)',
          muted: 'rgb(var(--text-muted) / <alpha-value>)',
          accent: '#D4AF37',
        },
        status: {
          emerald: {
            bg: '#064E3B',
            text: '#34D399',
            border: '#059669',
          },
          amber: {
            bg: '#78350F',
            text: '#FBBF24',
            border: '#D97706',
          },
          rose: {
            bg: '#881337',
            text: '#FDA4AF',
            border: '#E11D48',
          },
          cyan: {
            bg: '#164E63',
            text: '#67E8F9',
            border: '#0891B2',
          },
        },
      },
      fontSize: {
        '3xs': ['0.75rem', '1.15rem'],    /* 12px / 18.4px (hard floor) */
        '2xs': ['0.8125rem', '1.25rem'],  /* 13px / 20px */
        'xs': ['0.875rem', '1.35rem'],    /* 14px / 21.6px */
        'sm': ['0.9375rem', '1.4rem'],    /* 15px / 22.4px */
        'base': ['1.0625rem', '1.55rem'], /* 17px / 24.8px */
        'lg': ['1.1875rem', '1.65rem'],   /* 19px / 26.4px */
      },
      fontFamily: {
        sans: [
          "'Plus Jakarta Sans'",
          "'Geist'",
          "-apple-system",
          "BlinkMacSystemFont",
          "'Segoe UI'",
          "Roboto",
          "sans-serif",
        ],
        mono: ["'JetBrains Mono'", "'Geist Mono'", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
