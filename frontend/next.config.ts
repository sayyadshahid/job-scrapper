import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: [
    "localhost",
    "127.0.0.1",
    "172.19.0.1",
    "172.19.0.4",
    "192.168.1.14",
  ],
};

export default nextConfig;
