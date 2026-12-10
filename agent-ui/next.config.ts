import type { NextConfig } from 'next'
import path from 'node:path'

const nextConfig: NextConfig = {
  devIndicators: false,
  // Evita que gzip retenga los fragmentos de la respuesta SSE.
  compress: false,
  outputFileTracingRoot: path.resolve(process.cwd()),
  async rewrites() {
    return [
      { source: '/api/:path*', destination: 'http://localhost:7777/:path*' }
    ]
  }
}

export default nextConfig
