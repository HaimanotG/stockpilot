import path from 'node:path';
import type { NextConfig } from 'next';

// Baked into routes-manifest.json at build time, so deploy-time changes need a rebuild.
// The same value must also be present at runtime for server-side fetches in lib/api-server.ts.
const apiInternalUrl = process.env.API_INTERNAL_URL || 'http://localhost:4000';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Next's rewrite proxy defaults to a 30s upstream timeout. Agent runs are
  // synchronous and legitimately take longer (many model/tool turns), so the
  // proxy would reset the socket mid-run with `ECONNRESET / socket hang up`.
  experimental: {
    proxyTimeout: 180_000,
  },
  // Self-contained server bundle for containers (Dockerfile.web sets NEXT_STANDALONE=1).
  // Left off locally so `next start` behaves normally.
  output: process.env.NEXT_STANDALONE === '1' ? 'standalone' : undefined,
  // Monorepo root: keeps traced node_modules and workspace packages inside .next/standalone.
  outputFileTracingRoot: path.join(__dirname, '../../'),
  async rewrites() {
    return [
      {
        source: '/api/backend/:path*',
        destination: `${apiInternalUrl}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
