import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

const maxImageSize = 5 * 1024 * 1024;
const uploadPath = "/__local-image-upload";
const imagePath = "/images/uploads/";
const imageTypes = {
  "image/jpeg": { extension: "jpg", matches: (data: Buffer) => data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) },
  "image/png": { extension: "png", matches: (data: Buffer) => data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  "image/gif": { extension: "gif", matches: (data: Buffer) => ["GIF87a", "GIF89a"].includes(data.subarray(0, 6).toString("ascii")) },
  "image/webp": { extension: "webp", matches: (data: Buffer) => data.subarray(0, 4).toString("ascii") === "RIFF" && data.subarray(8, 12).toString("ascii") === "WEBP" },
} as const;

function respond(res: ServerResponse, status: number, message: string) {
  res.writeHead(status, { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify({ error: message }));
}

function isLocalRequest(req: IncomingMessage): boolean {
  const address = req.socket.remoteAddress;
  const host = req.headers.host;
  if (!address || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address) || !host) return false;
  try {
    const url = new URL(`http://${host}`);
    return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
      req.headers.origin === url.origin;
  } catch {
    return false;
  }
}

export function localImageUpload(): Plugin {
  let directory: string;
  return {
    name: "local-image-upload",
    apply: "serve",
    config() {
      return { base: "/", server: { watch: { ignored: ["**/public/images/uploads/**"] } } };
    },
    configureServer(server) {
      directory = path.resolve(server.config.root, "public", "images", "uploads");
      server.middlewares.use((req, res, next) => {
        const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
        if (pathname.startsWith(imagePath) && (req.method === "GET" || req.method === "HEAD")) {
          const filename = pathname.slice(imagePath.length);
          const match = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|gif|webp)$/.exec(filename);
          if (!match) return next();
          const mime = { jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" }[match[1] as "jpg" | "png" | "gif" | "webp"];
          void readFile(path.join(directory, filename)).then((data) => {
            res.writeHead(200, { "Content-Type": mime, "X-Content-Type-Options": "nosniff" });
            res.end(req.method === "HEAD" ? undefined : data);
          }).catch((error: NodeJS.ErrnoException) => {
            if (error.code === "ENOENT") return respond(res, 404, "Image not found.");
            console.error("Could not read uploaded image:", error);
            respond(res, 500, "Could not read image.");
          });
          return;
        }
        if (pathname !== uploadPath) return next();
        if (req.method !== "POST") return respond(res, 405, "Method not allowed.");
        if (!isLocalRequest(req)) return respond(res, 403, "Uploads are only available from this local app.");
        const contentType = req.headers["content-type"];
        const type = contentType && imageTypes[contentType as keyof typeof imageTypes];
        if (!type) return respond(res, 415, "Choose a JPEG, PNG, GIF or WebP image.");

        void (async () => {
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of req) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            size += buffer.length;
            if (size > maxImageSize) {
              respond(res, 413, "Each image must be no larger than 5 MB.");
              return;
            }
            chunks.push(buffer);
          }
          const data = Buffer.concat(chunks);
          if (!type.matches(data)) return respond(res, 400, "The image data does not match its format.");
          await mkdir(directory, { recursive: true });
          const filename = `${randomUUID()}.${type.extension}`;
          await writeFile(path.join(directory, filename), data, { flag: "wx" });
          res.writeHead(201, { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" });
          res.end(JSON.stringify({ url: `${imagePath}${filename}` }));
        })().catch((error: unknown) => {
          console.error("Could not save uploaded image:", error);
          if (!res.headersSent) respond(res, 500, "Could not save the image on the local server.");
        });
      });
    },
  };
}
