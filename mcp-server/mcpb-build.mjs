// Build a self-contained server bundle for the MCPB (desktop extension) package.
// Bundles the MCP server + engine + SDK into mcpb/server.mjs so the .mcpb needs
// no node_modules. Then pack with:  npx @anthropic-ai/mcpb pack mcpb
import * as esbuild from "esbuild";
import { copyFileSync, cpSync, rmSync } from "fs";

await esbuild.build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: "mcpb/server.mjs",
  logLevel: "info",
});

copyFileSync("icon.png", "mcpb/icon.png");
// Skills are read from disk at start-up, next to server.mjs.
rmSync("mcpb/skills", { recursive: true, force: true });
cpSync("skills", "mcpb/skills", { recursive: true });
console.log("MCPB bundle ready: mcpb/server.mjs + mcpb/icon.png + mcpb/skills (manifest.json already present)");
