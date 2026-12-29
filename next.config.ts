import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfkit reads its font files from disk, and pg / bcrypt are server-only,
  // so we load them from node_modules instead of bundling them.
  serverExternalPackages: ["pdfkit", "exceljs", "pg", "@prisma/adapter-pg"],
  poweredByHeader: false,
  // Don't write AI-assistant notes (AGENTS.md) into the project on every `next dev`.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
