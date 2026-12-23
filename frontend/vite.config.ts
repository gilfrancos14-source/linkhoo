import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/* Offline : le service worker ne doit JAMAIS être servi en dev — un SW
   servi sur le serveur de dev parasite l'HMR.
   Double garde-fou avec le `import.meta.env.PROD` de swRegister.ts. */
function blockServiceWorkerInDev(): Plugin {
  return {
    name: 'block-service-worker-in-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === '/sw.js' || req.url?.startsWith('/sw.js?')) {
          res.statusCode = 404
          res.setHeader('Content-Type', 'text/plain; charset=utf-8')
          res.end('Service worker désactivé en développement')
          return
        }
        next()
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), blockServiceWorkerInDev()],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/api/chat': {
        target: 'ws://localhost:3001',
        ws: true,
        changeOrigin: true,
      },
    },
  },
})
