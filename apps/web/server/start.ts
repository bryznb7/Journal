import http, { type RequestListener, type ServerOptions } from "node:http";
import type { AddressInfo } from "node:net";
import { renderOnce } from "./rendered-once.ts";

const { createServer } = http;
const { fetch } = globalThis;

Object.assign(http, {
  createServer(options: ServerOptions, listener: RequestListener) {
    Object.assign(http, { createServer });
    const inside = createServer(listener).on("error", () => {}).listen(0, "127.0.0.1").unref();
    return createServer(options, renderOnce(listener, (path, init) => fetch(`http://127.0.0.1:${(inside.address() as AddressInfo).port}${path}`, init)));
  }
});
