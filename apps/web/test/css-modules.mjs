import { registerHooks } from "node:module";

const source = "const names = new Proxy({}, { get: (_, key) => typeof key === \"string\" && key !== \"__esModule\" && key !== \"then\" ? key : undefined });\nmodule.exports = { __esModule: true, default: names };";

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".module.css")) return { format: "commonjs", source, shortCircuit: true };
    return nextLoad(url, context);
  }
});
