import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Pin the workspace root so Next doesn't pick up a stray lockfile
  // in a parent directory.
  outputFileTracingRoot: path.join(__dirname),
  // A self-contained static app, built by the voice-flowers repo.
  async rewrites() {
    return [{ source: "/voice-flowers", destination: "/voice-flowers/index.html" }];
  },
};

export default nextConfig;
