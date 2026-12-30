/** Compila y sirve el arpa en localhost, donde el navegador permite usar la cámara. */
import { build } from "./build.ts";

await build();
const server = Bun.serve({
  hostname: "localhost",
  port: Number(process.env.PORT ?? 5173),
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const file = Bun.file(`dist${pathname === "/" ? "/index.html" : pathname}`);
    return (await file.exists()) ? new Response(file) : new Response("No existe", { status: 404 });
  },
});
console.log(`Arpa en ${server.url}`);
