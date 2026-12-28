// Transpiles and executes TypeScript test/benchmark scripts directly via Node + project TypeScript
import { registerHooks } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("../node_modules/typescript");

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL) {
        const parentDir = path.dirname(fileURLToPath(context.parentURL));
        const tsCandidate = path.resolve(parentDir, specifier + ".ts");
        if (fs.existsSync(tsCandidate)) {
          return { url: pathToFileURL(tsCandidate).href, shortCircuit: true };
        }
        const idxCandidate = path.resolve(parentDir, specifier, "index.ts");
        if (fs.existsSync(idxCandidate)) {
          return { url: pathToFileURL(idxCandidate).href, shortCircuit: true };
        }
      }
      if (specifier.startsWith("@/")) {
        const tsCandidate = path.resolve(process.cwd(), "src", specifier.slice(2) + ".ts");
        if (fs.existsSync(tsCandidate)) {
          return { url: pathToFileURL(tsCandidate).href, shortCircuit: true };
        }
      }
      throw err;
    }
  },
  load(url, context, nextLoad) {
    if (url.endsWith(".ts")) {
      const source = fs.readFileSync(fileURLToPath(url), "utf8");
      const out = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
        fileName: fileURLToPath(url),
      });
      return { format: "module", source: out.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const target = process.argv[2];
if (!target) {
  console.error("Usage: node scripts/run_ts.mjs <script.ts>");
  process.exit(1);
}
await import(pathToFileURL(path.resolve(process.cwd(), target)).href);
