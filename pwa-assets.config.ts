import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config';

// The system cuts the maskable and Apple icons to its own shape: the icon's
// beige has to reach the edges (the preset pads them with white).
const bleed = { fit: 'contain' as const, background: '#f0eee9' };

export default defineConfig({
  preset: {
    ...minimal2023Preset,
    transparent: { ...minimal2023Preset.transparent, padding: 0 },
    maskable: { ...minimal2023Preset.maskable, padding: 0.04, resizeOptions: bleed },
    apple: { ...minimal2023Preset.apple, padding: 0, resizeOptions: bleed },
  },
  images: ['public/icon.svg'],
});
