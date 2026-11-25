import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Docker image (see Dockerfile) runs the self-contained server from .next/standalone.
  output: 'standalone',
  // The dashboard is opened from other PCs on the office network (http://192.168.x.x:3995).
  // Without this, `next dev` blocks its scripts for those addresses and no button works.
  allowedDevOrigins: ['192.168.*.*'],
  experimental: {
    // Document uploads up to 10 MB go through proxy.ts, which buffers the body (default cap 10mb).
    proxyClientMaxBodySize: '12mb',
    agentUpgrade: 'security',
  },
};

export default nextConfig;
