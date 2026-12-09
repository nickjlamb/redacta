/**
 * 3.0: release confirmation, both protocol eras, and the protect-and-release
 * skill. Synthetic data only. Runs over in-memory transports; no network.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { Config } from "./config.js";
import { createServer, loadRedactaSkills, skillsDir } from "./index.js";

const NOTE = "Dear Mrs Patricia Hartley, NHS Number: 943 476 5919.";
const DRAFT = "Letter for [PATIENT_NAME_1], NHS [NHS_NUMBER_1].";
const RESTORED = "Letter for Mrs Patricia Hartley, NHS 943 476 5919.";

type Era = "2025" | "2026-07-28";
type Answer = { action: "accept" | "decline" | "cancel"; content?: Record<string, unknown> } | null;

function config(overrides: Partial<Config> = {}): Config {
  return {
    releaseMode: "file",
    releaseDir: mkdtempSync(join(tmpdir(), "redacta-v3-")),
    sessionTtlMs: 60_000,
    maxSessions: 8,
    auditLog: null,
    legacyTools: true,
    confirmRelease: "ask",
    ...overrides,
  };
}

/**
 * Connect through serveStdio over an in-memory pair, as the real entry point
 * does. `answer` null means the client cannot show a confirmation prompt.
 */
async function connect(era: Era, cfg: Config, answer: Answer) {
  const asked: string[] = [];
  const client = new Client(
    { name: "test", version: "1.0.0" },
    {
      capabilities: answer ? { elicitation: {} } : {},
      ...(era === "2026-07-28" ? { versionNegotiation: { mode: { pin: "2026-07-28" } } } : {}),
    }
  );
  if (answer) {
    client.setRequestHandler("elicitation/create", async (req: any) => {
      asked.push(String(req.params.message));
      return answer as any;
    });
  }
  const skills = await loadRedactaSkills();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const handle = serveStdio(() => createServer(cfg, skills), { transport: serverSide });
  await client.connect(clientSide);
  return { client, asked, close: async () => { await client.close(); await handle.close(); } };
}

const parse = (r: any) => JSON.parse(r.content[0].text);
const files = (dir: string) => readdirSync(dir).filter((f) => f.endsWith(".txt"));

async function protect(client: Client): Promise<string> {
  return parse(await client.callTool({ name: "protect", arguments: { text: NOTE } })).session_id;
}

describe.each<Era>(["2025", "2026-07-28"])("release confirmation, %s client", (era) => {
  it("asks first, names no identifier, and writes only after a yes", async () => {
    const cfg = config();
    const c = await connect(era, cfg, { action: "accept", content: { confirm: true } });
    try {
      if (era === "2026-07-28") expect(c.client.getNegotiatedProtocolVersion()).toBe("2026-07-28");
      const session_id = await protect(c.client);
      const r = await c.client.callTool({ name: "release_to_file", arguments: { text: DRAFT, session_id } });
      expect(c.asked).toHaveLength(1);
      expect(c.asked[0]).toContain("2 identifiers");
      expect(c.asked[0]).not.toMatch(/Hartley|943/);
      const receipt = parse(r);
      expect(receipt.confirmation).toBe("user");
      expect(receipt.confirmation_note).toBeUndefined();
      expect(readFileSync(receipt.file, "utf8")).toBe(RESTORED);
      expect(JSON.stringify(r)).not.toMatch(/Hartley|943 476/);
    } finally {
      await c.close();
    }
  });

  it.each<[string, Answer]>([
    ["declines", { action: "decline" }],
    ["cancels", { action: "cancel" }],
    ["accepts with the box unticked", { action: "accept", content: { confirm: false } }],
  ])("writes nothing when the user %s", async (_label, answer) => {
    const cfg = config();
    const c = await connect(era, cfg, answer);
    try {
      const session_id = await protect(c.client);
      const r: any = await c.client.callTool({ name: "release_to_file", arguments: { text: DRAFT, session_id } });
      expect(r.isError).toBeFalsy();
      expect(parse(r)).toMatchObject({ released: false });
      expect(files(cfg.releaseDir!)).toHaveLength(0);
    } finally {
      await c.close();
    }
  });

  it("a client that cannot ask: releases in ask mode and says so", async () => {
    const cfg = config();
    const c = await connect(era, cfg, null);
    try {
      const session_id = await protect(c.client);
      const receipt = parse(await c.client.callTool({ name: "release_to_file", arguments: { text: DRAFT, session_id } }));
      expect(receipt.confirmation).toBe("not_asked");
      expect(receipt.confirmation_note).toMatch(/not asked/);
      expect(readFileSync(receipt.file, "utf8")).toBe(RESTORED);
    } finally {
      await c.close();
    }
  });

  it("a client that cannot ask: refuses in require mode", async () => {
    const cfg = config({ confirmRelease: "require" });
    const c = await connect(era, cfg, null);
    try {
      const session_id = await protect(c.client);
      const r: any = await c.client.callTool({ name: "release_to_file", arguments: { text: DRAFT, session_id } });
      expect(r.isError).toBe(true);
      expect(files(cfg.releaseDir!)).toHaveLength(0);
    } finally {
      await c.close();
    }
  });

  it("an unknown session fails before anyone is asked", async () => {
    const c = await connect(era, config(), { action: "accept", content: { confirm: true } });
    try {
      const r: any = await c.client.callTool({
        name: "release_to_file",
        arguments: { text: DRAFT, session_id: "rdx_" + "0".repeat(32) },
      });
      expect(r.isError).toBe(true);
      expect(c.asked).toHaveLength(0);
    } finally {
      await c.close();
    }
  });

  it("release_to_client asks too, and returns nothing on a no", async () => {
    const c = await connect(era, config({ releaseMode: "both" }), { action: "decline" });
    try {
      const session_id = await protect(c.client);
      const r = await c.client.callTool({ name: "release_to_client", arguments: { text: DRAFT, session_id } });
      expect(c.asked[0]).toContain("AI model will be able to see");
      expect(JSON.stringify(r)).not.toMatch(/Hartley|943 476/);
      expect(parse(r)).toMatchObject({ released: false });
    } finally {
      await c.close();
    }
  });

  it("serves the protect-and-release skill, verified", async () => {
    const c = await connect(era, config(), null);
    try {
      const skills = new SkillsClient(c.client);
      expect(skills.supported).toBe(true);
      const { skills: entries } = await skills.list();
      expect(entries.map((s) => s.frontmatter.name)).toEqual(["protect-and-release"]);
      const file = await skills.read(entries[0]);
      expect(JSON.stringify(file)).toContain("check_output");
    } finally {
      await c.close();
    }
  });
});

describe("skills folder", () => {
  it("is found next to the source and every tool a skill names exists", async () => {
    expect(existsSync(skillsDir())).toBe(true);
    const text = readFileSync(join(skillsDir(), "protect-and-release", "SKILL.md"), "utf8");
    const named = new Set([...text.matchAll(/`([a-z]+(?:_[a-z]+)+|protect)`/g)].map((m) => m[1]));
    const client = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createServer(config({ releaseMode: "both" })).connect(b);
    await client.connect(a);
    const tools = new Set((await client.listTools()).tools.map((t) => t.name));
    await client.close();
    const notTools = new Set(["session_id", "self_check", "sanitized_text", "confirmation_note"].filter((n) => !tools.has(n)));
    expect([...named].filter((n) => !tools.has(n) && !notTools.has(n))).toEqual([]);
  });
});
