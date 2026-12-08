import { z } from "zod";

const sheetUrl =
  "https://docs.google.com/spreadsheets/d/19cfXmooErpbqBBzsba2_S-ErhKY4lrvpkIkoiAStLrE/gviz/tq?tqx=out:json&sheet=sale&headers=1";

const sheetSchema = z.object({
  status: z.literal("ok"),
  table: z.object({
    cols: z.array(z.object({ label: z.string() })),
    rows: z.array(z.object({
      c: z.array(z.object({ v: z.unknown().optional() }).nullable()),
    })),
  }),
});

export async function loadSaleSheetImages(signal: AbortSignal): Promise<Record<string, string>> {
  const response = await fetch(sheetUrl, { signal, credentials: "omit", cache: "no-store" });
  if (!response.ok) throw new Error(`Google Sheets returned HTTP ${response.status}.`);

  const text = await response.text();
  const match = text.match(/^\s*\/\*O_o\*\/\s*google\.visualization\.Query\.setResponse\(([\s\S]*)\);\s*$/);
  if (!match?.[1]) throw new Error("Google Sheets returned an unexpected response.");
  const result = sheetSchema.parse(JSON.parse(match[1]));
  const idColumn = result.table.cols.findIndex((column) => column.label.trim().toLowerCase() === "sale_id");
  const urlColumn = result.table.cols.findIndex((column) => column.label.trim().toLowerCase() === "url");
  if (idColumn < 0 || urlColumn < 0) throw new Error("The sale sheet needs sale_id and url columns.");

  const images: Record<string, string> = {};
  for (const row of result.table.rows) {
    const id = row.c[idColumn]?.v;
    const link = row.c[urlColumn]?.v;
    if (id == null && link == null) continue;
    if (typeof id !== "string" || typeof link !== "string") {
      throw new Error("A sale sheet row is missing its ID or image URL.");
    }
    const saleId = id.trim();
    if (!/^id[1-6]$/.test(saleId)) continue;
    const propertyId = `demo-${saleId.slice(2)}`;
    if (images[propertyId]) throw new Error(`Duplicate sale ID: ${saleId}.`);
    const url = new URL(link.trim());
    const fileId = url.hostname === "drive.google.com" && url.protocol === "https:"
      ? url.pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]+)(?:\/|$)/)?.[1]
      : undefined;
    if (!fileId) throw new Error(`Invalid Google Drive file URL for ${saleId}.`);
    images[propertyId] = `https://drive.google.com/thumbnail?id=${fileId}&sz=w1600`;
  }
  for (let i = 1; i <= 6; i++) {
    if (!images[`demo-${i}`]) throw new Error(`Missing image for id${i} in the sale sheet.`);
  }
  return images;
}
