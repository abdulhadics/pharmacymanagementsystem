import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfkit reads its font files from disk, and pg / bcrypt are server-only,
  // so we load them from node_modules instead of bundling them.
  serverExternalPackages: ["pdfkit", "exceljs", "pg", "@prisma/adapter-pg"],
  poweredByHeader: false,
};

export default nextConfig;
