import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'

// The demo serves the bundled skin directly, without a second copy in git.
export default defineConfig({
  root: 'example',
  publicDir: '../skin',
  plugins: [tailwindcss()],
})
