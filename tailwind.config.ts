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
        canvas: '#F8F8FA',
        surface: '#FFFFFF',
        graphite: {
          900: '#1C1D22',
          700: '#3E414C',
          500: '#646877',
          300: '#B5B8C5',
          100: '#ECEEF3',
        },
        accent: {
          600: '#6D4AFF',
          500: '#7C5CFF',
          100: '#F1EEFF',
          50: '#F8F6FF',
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
