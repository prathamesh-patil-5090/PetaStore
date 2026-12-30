import type { NextConfig } from "next";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const emptyShim = "./lib/shims/empty.js";

const browserAliases = {
  fs: emptyShim,
  net: emptyShim,
  tls: emptyShim,
  dns: emptyShim,
  "node:fs": emptyShim,
  "node:net": emptyShim,
  "node:tls": emptyShim,
  "node:dns": emptyShim,
  crypto: "crypto-browserify",
  stream: "stream-browserify",
  buffer: "buffer",
  process: "process/browser",
  os: "os-browserify/browser",
  path: "path-browserify",
  util: "util",
  events: "events",
  assert: "assert",
} as const;

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  serverExternalPackages: ["telegram"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
    resolveAlias: {
      fs: { browser: emptyShim },
      net: { browser: emptyShim },
      tls: { browser: emptyShim },
      dns: { browser: emptyShim },
      "node:fs": { browser: emptyShim },
      "node:net": { browser: emptyShim },
      "node:tls": { browser: emptyShim },
      "node:dns": { browser: emptyShim },
      crypto: { browser: "crypto-browserify" },
      stream: { browser: "stream-browserify" },
      buffer: { browser: "buffer" },
      process: { browser: "process/browser" },
      os: { browser: "os-browserify/browser" },
      path: { browser: "path-browserify" },
      util: { browser: "util" },
      events: { browser: "events" },
      assert: { browser: "assert" },
    },
  },
  webpack: (config, { isServer, webpack }) => {
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        net: false,
        tls: false,
        dns: false,
        crypto: require.resolve("crypto-browserify"),
        stream: require.resolve("stream-browserify"),
        buffer: require.resolve("buffer"),
        process: require.resolve("process/browser"),
        os: require.resolve("os-browserify/browser"),
        path: require.resolve("path-browserify"),
        util: require.resolve("util"),
        events: require.resolve("events"),
        assert: require.resolve("assert"),
      };

      config.resolve.alias = {
        ...config.resolve.alias,
        ...Object.fromEntries(
          Object.entries(browserAliases).map(([key, value]) => [
            key,
            value.startsWith(".")
              ? require("node:path").join(process.cwd(), value)
              : value,
          ]),
        ),
      };

      config.plugins.push(
        new webpack.ProvidePlugin({
          Buffer: ["buffer", "Buffer"],
          process: "process/browser",
        }),
      );

      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(/^node:/, (resource: { request: string }) => {
          const moduleName = resource.request.replace(/^node:/, "");
          const fallbackMap: Record<string, string> = {
            crypto: "crypto-browserify",
            stream: "stream-browserify",
            buffer: "buffer",
            process: "process/browser",
            fs: emptyShim,
            net: emptyShim,
            tls: emptyShim,
            dns: emptyShim,
            path: "path-browserify",
            os: "os-browserify/browser",
            util: "util",
            events: "events",
            assert: "assert",
          };
          resource.request = fallbackMap[moduleName] ?? moduleName;
        }),
      );
    }

    return config;
  },
};

export default nextConfig;
