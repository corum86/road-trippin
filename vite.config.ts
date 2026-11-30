import type { IncomingMessage, ServerResponse } from 'node:http'
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import * as authApi from './api/auth.ts'
import * as dataApi from './api/data.ts'

type ApiHandlers = Record<string, ((request: Request) => Promise<Response>) | undefined>

/**
 * Serves /api/auth and /api/data from the Vercel Functions in api/ during
 * `vite` and `vite preview`, so the app reaches MongoDB locally without
 * `vercel dev`.
 */
function vercelApi(): Plugin {
  const routes: Record<string, ApiHandlers> = { '/api/auth': authApi, '/api/data': dataApi }

  // MONGODB_URI (and GOOGLE_CLIENT_ID) come from the environment, a .env file,
  // or the file Atlas generated (lowest priority). No VITE_ prefix: they never
  // reach the browser.
  function loadApiEnv(mode: string) {
    Object.assign(process.env, loadEnv(mode, process.cwd(), ['MONGODB_', 'GOOGLE_']))
    try {
      process.loadEnvFile('atlas-credentials.env')
    } catch {
      // no Atlas file here
    }
  }

  async function handle(handlers: ApiHandlers, req: IncomingMessage, res: ServerResponse) {
    const handler = handlers[req.method ?? '']
    if (!handler) {
      res.statusCode = 405
      res.end()
      return
    }
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
    const response = await handler(
      // connect strips the mount path from req.url; only the query string matters here
      new Request(new URL(req.url ?? '/', 'http://localhost'), {
        method: req.method,
        headers,
        body: hasBody ? Buffer.concat(chunks) : undefined,
      }),
    )
    res.statusCode = response.status
    response.headers.forEach((value, name) => res.setHeader(name, value))
    res.end(Buffer.from(await response.arrayBuffer()))
  }

  function mount(middlewares: Connect.Server, mode: string) {
    loadApiEnv(mode)
    for (const [path, handlers] of Object.entries(routes)) {
      middlewares.use(path, (req, res, next) => {
        handle(handlers, req, res).catch(next)
      })
    }
  }

  return {
    name: 'vercel-api',
    configureServer(server) {
      mount(server.middlewares, server.config.mode)
    },
    configurePreviewServer(server) {
      mount(server.middlewares, server.config.mode)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), vercelApi()],
  // These keys reach the browser like the VITE_ variables do: the app calls
  // Firecrawl, Groq, OpenRouter and Google Places from there (see
  // src/services/firecrawlService.ts, fallbackModels.ts and placesPhotoService.ts)
  envPrefix: ['VITE_', 'FIRECRAWL_', 'GROQ_', 'OPENROUTER_', 'PLACES_'],
  server: {
    host: true,
    port: 5173,
    // Native fs-change events don't reliably propagate across the
    // devcontainer/WSL bind mount, so HMR silently serves stale files
    // without this — fall back to polling.
    watch: {
      usePolling: true,
      interval: 300,
    },
  },
})
