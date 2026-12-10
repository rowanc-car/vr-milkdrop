import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset URLs, so the build works from any sub-path (GitHub Pages serves it under /<repo>/).
  base: './',
  build: {
    rolldownOptions: {
      // Two pages: the app (index.html) and the PC's "Stream from PC" sender page (sender.html).
      // Relative to the project root, which is where npm runs the build.
      input: { main: 'index.html', sender: 'sender.html' },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
