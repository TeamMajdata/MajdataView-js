import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'jsdom',
    // Keep newer Node versions' built-in storage from hiding jsdom.localStorage.
    execArgv: ['--no-experimental-webstorage'],
  },
})
