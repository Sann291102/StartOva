import type { Config } from 'tailwindcss';
import startovaPreset from '@startova/ui/tailwind-preset';

const config: Config = {
  // Shared design tokens (colors, fonts, motion) come from the @startova/ui preset
  // so every app renders the same system rather than a re-interpretation.
  presets: [startovaPreset as Partial<Config>],
  content: [
    './src/**/*.{js,ts,jsx,tsx,mdx}',
    // scan the shared UI package so its component classes are emitted
    '../../packages/ui/src/**/*.{ts,tsx}',
  ],
  theme: { extend: {} },
  plugins: [],
};
export default config;
