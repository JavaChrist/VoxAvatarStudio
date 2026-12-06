const stub = new URL("./server-only-stub.mjs", import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "server-only") return { url: stub, shortCircuit: true };
  if (specifier.startsWith("@/")) {
    const url = new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url);
    return nextResolve(url.href, context);
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.(?:js|mjs|cjs|ts|json|node)$/.test(specifier)) {
    const url = new URL(`${specifier}.ts`, context.parentURL);
    return nextResolve(url.href, context);
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.endsWith(".json")) {
    const { readFile } = await import("node:fs/promises");
    const { fileURLToPath } = await import("node:url");
    const text = await readFile(fileURLToPath(url), "utf8");
    return { format: "module", source: `export default ${text}`, shortCircuit: true };
  }
  return nextLoad(url, context);
}
