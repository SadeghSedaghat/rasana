import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: ['class'],
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    container: { center: true, padding: '1.5rem', screens: { '2xl': '1440px' } },
    extend: {
      fontFamily: { sans: ['var(--font-vazir)', 'system-ui', 'sans-serif'], mono: ['ui-monospace', 'SFMono-Regular', 'monospace'] },
      colors: {
        background: '#09090B',
        surface: { DEFAULT: '#18181B', 2: '#1F1F23', 3: '#27272A' },
        border: { DEFAULT: '#27272A', light: '#3F3F46' },
        primary: { DEFAULT: '#6366F1', foreground: '#FAFAFA', muted: '#4F46E5' },
        success: '#22C55E',
        warning: '#F59E0B',
        error: '#EF4444',
        foreground: '#FAFAFA',
        muted: { DEFAULT: '#A1A1AA', foreground: '#71717A' },
        card: { DEFAULT: '#18181B', foreground: '#FAFAFA' },
        input: '#27272A',
        ring: '#6366F1',
      },
      borderRadius: { lg: '0.75rem', md: '0.5rem', sm: '0.375rem' },
      boxShadow: { glow: '0 0 0 1px rgba(99,102,241,0.25), 0 8px 30px -12px rgba(99,102,241,0.35)', card: '0 1px 0 0 rgba(255,255,255,0.03) inset, 0 8px 24px -16px rgba(0,0,0,0.8)' },
      keyframes: {
        shimmer: { '100%': { transform: 'translateX(100%)' } },
        'fade-in': { from: { opacity: '0', transform: 'translateY(4px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
      },
      animation: { 'fade-in': 'fade-in 0.2s ease-out' },
    },
  },
  plugins: [require('tailwindcss-animate')],
};
export default config;
