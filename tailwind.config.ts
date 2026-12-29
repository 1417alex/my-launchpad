import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        canvas: 'rgb(var(--c-canvas) / <alpha-value>)',
        surface: 'rgb(var(--c-surface) / <alpha-value>)',
        graphite: {
          900: 'rgb(var(--c-graphite-900) / <alpha-value>)',
          700: 'rgb(var(--c-graphite-700) / <alpha-value>)',
          500: 'rgb(var(--c-graphite-500) / <alpha-value>)',
          300: 'rgb(var(--c-graphite-300) / <alpha-value>)',
          100: 'rgb(var(--c-graphite-100) / <alpha-value>)',
        },
        accent: {
          600: 'rgb(var(--c-accent-600) / <alpha-value>)',
          500: 'rgb(var(--c-accent-500) / <alpha-value>)',
          100: 'rgb(var(--c-accent-100) / <alpha-value>)',
          50: 'rgb(var(--c-accent-50) / <alpha-value>)',
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
    },
  },
  plugins: [],
};

export default config;
