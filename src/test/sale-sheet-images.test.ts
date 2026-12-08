import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSaleSheetImages } from "@/lib/sale-sheet-images";

function sheetResponse(rows: Array<[string, string]>) {
  const data = {
    status: "ok",
    table: {
      cols: [{ label: "sale_id" }, { label: "url" }],
      rows: rows.map(([id, url]) => ({ c: [{ v: id }, { v: url }] })),
    },
  };
  return `/*O_o*/\ngoogle.visualization.Query.setResponse(${JSON.stringify(data)});`;
}

const rows: Array<[string, string]> = Array.from({ length: 6 }, (_, index) => [
  `id${index + 1}`,
  `https://drive.google.com/file/d/file_${index + 1}/view?usp=sharing`,
]);

afterEach(() => vi.unstubAllGlobals());

describe("sale sheet images", () => {
  it("maps Drive file links by ID, regardless of row order", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true, text: async () => sheetResponse([...rows].reverse()),
    }));
    const images = await loadSaleSheetImages(new AbortController().signal);
    expect(images["demo-1"]).toBe("https://drive.google.com/thumbnail?id=file_1&sz=w1600");
    expect(images["demo-6"]).toBe("https://drive.google.com/thumbnail?id=file_6&sz=w1600");
    expect(Object.keys(images)).toHaveLength(6);
  });

  it("reports missing, duplicate and invalid rows", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValueOnce({ ok: true, text: async () => sheetResponse(rows.slice(1)) });
    await expect(loadSaleSheetImages(new AbortController().signal)).rejects.toThrow("Missing image for id1");
    fetchMock.mockResolvedValueOnce({ ok: true, text: async () => sheetResponse([...rows, rows[0]!]) });
    await expect(loadSaleSheetImages(new AbortController().signal)).rejects.toThrow("Duplicate sale ID");
    fetchMock.mockResolvedValueOnce({ ok: true, text: async () => sheetResponse([["id1", "https://example.com/image.jpg"], ...rows.slice(1)]) });
    await expect(loadSaleSheetImages(new AbortController().signal)).rejects.toThrow("Invalid Google Drive");
  });

  it("reports inaccessible or malformed sheet responses", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });
    await expect(loadSaleSheetImages(new AbortController().signal)).rejects.toThrow("HTTP 401");
    fetchMock.mockResolvedValueOnce({ ok: true, text: async () => "not a sheet response" });
    await expect(loadSaleSheetImages(new AbortController().signal)).rejects.toThrow("unexpected response");
  });
});
