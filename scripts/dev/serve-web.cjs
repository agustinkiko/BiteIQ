// Serves an exported web build and forwards /api to the local API.
// It sends API requests one at a time: PGlite shares one Postgres session
// across connections, so two requests at once break each other's statements.
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const [rootArg, webPortArg, apiPortArg] = process.argv.slice(2);
const root = path.resolve(rootArg);
const webPort = Number(webPortArg);
const apiPort = Number(apiPortArg);
const types = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".ttf": "font/ttf",
  ".css": "text/css",
  ".ico": "image/x-icon",
};

let queue = Promise.resolve();

http
  .createServer((req, res) => {
    // The OAuth discovery documents for MCP clients are served by the API too.
    if (req.url.startsWith("/api/") || req.url.startsWith("/.well-known/oauth-")) {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        queue = queue.then(
          () =>
            new Promise((done) => {
              const upstream = http.request(
                { host: "127.0.0.1", port: apiPort, path: req.url, method: req.method, headers: req.headers },
                (answer) => {
                  res.writeHead(answer.statusCode, answer.headers);
                  answer.pipe(res);
                  answer.on("end", done);
                  answer.on("error", done);
                },
              );
              upstream.on("error", (error) => {
                res.writeHead(502);
                res.end(String(error));
                done();
              });
              upstream.end(body);
            }),
        );
      });
      return;
    }

    const url = new URL(req.url, "http://local");
    let file = path.join(root, url.pathname === "/" ? "index.html" : url.pathname);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(root, "index.html");
    }
    res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  })
  .listen(webPort, "127.0.0.1", () => {
    console.log(`web on http://127.0.0.1:${webPort}, API forwarded to ${apiPort}`);
  });
