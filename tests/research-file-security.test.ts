import { beforeEach, describe, expect, it, vi } from "vitest";

const fixtures = vi.hoisted(() => ({
  row: { title: "Quarterly <Results>", objectKey: "research/file", mimeType: "text/html" } as {
    title: string; objectKey: string | null; mimeType: string | null;
  } | null,
  body: new TextEncoder().encode("<script>globalThis.compromised=true</script>"),
}));

vi.mock("../db/research-bootstrap", () => ({ ensureResearchDatabase: vi.fn(async () => undefined) }));
vi.mock("../db", () => ({
  getD1: () => ({
    prepare: () => ({ bind: () => ({ first: async () => fixtures.row }) }),
  }),
  getFiles: () => ({
    get: async () => ({ body: fixtures.body, httpMetadata: { contentType: fixtures.row?.mimeType } }),
  }),
}));

import { GET } from "../app/api/research/documents/[id]/file/route";

describe("stored research file delivery", () => {
  beforeEach(() => {
    fixtures.row = { title: "Quarterly <Results>", objectKey: "research/file", mimeType: "text/html" };
  });

  it("forces stored HTML to download without an executable MIME type", async () => {
    const response = await GET(new Request("https://app.example/api/research/documents/doc/file"), {
      params: Promise.resolve({ id: "doc" }),
    });
    expect(response.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toContain("<script>");
  });

  it("allows safe PDF preview while honoring an explicit download request", async () => {
    fixtures.row = { title: "10-Q", objectKey: "research/file", mimeType: "application/pdf" };
    const response = await GET(new Request("https://app.example/api/research/documents/doc/file"), {
      params: Promise.resolve({ id: "doc" }),
    });
    expect(response.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    const download = await GET(new Request("https://app.example/api/research/documents/doc/file?download=1"), {
      params: Promise.resolve({ id: "doc" }),
    });
    expect(download.headers.get("content-disposition")).toMatch(/^attachment;/);
  });
});
