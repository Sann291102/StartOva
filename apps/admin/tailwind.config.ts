import type { Config } from 'tailwindcss';
import startovaPreset from '@startova/ui/tailwind-preset';

// Same preset apps/web uses — one design system, not a re-interpretation for
// the ops console.
const config: Config = {
  presets: [startovaPreset as Partial<Config>],
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}', '../../packages/ui/src/**/*.{ts,tsx}'],
  theme: { extend: {} },
  plugins: [],
};
export default config;
