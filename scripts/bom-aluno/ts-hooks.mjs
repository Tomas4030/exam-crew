// Node module hooks to run the project's TypeScript (src/**) outside Next: resolves the "@/" alias and
// extensionless imports, and transpiles .ts/.tsx with the project's own TypeScript (type-only imports elided).
// Used by the local tools in scripts/bom-aluno/ and by tests that import modules with "@/" imports.
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const TRY = [".ts", ".tsx", ".mjs", ".js", path.sep + "index.ts", path.sep + "index.tsx"];

function withExtension(file) {
  if (existsSync(file) && statSync(file).isFile()) return file;
  for (const e of TRY) if (existsSync(file + e)) return file + e;
  return null;
}

export async function resolve(specifier, context, next) {
  let target = null;
  if (specifier.startsWith("@/")) target = withExtension(path.join(ROOT, "src", specifier.slice(2)));
  else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    target = withExtension(path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier));
  }
  if (target) return next(pathToFileURL(target).href, context);
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (url.startsWith("file:") && /\.tsx?$/.test(url) && !url.includes("node_modules")) {
    const file = fileURLToPath(url);
    const out = ts.transpileModule(readFileSync(file, "utf8"), {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        isolatedModules: true,
        esModuleInterop: true,
      },
    });
    return { format: "module", source: out.outputText, shortCircuit: true };
  }
  return next(url, context);
}
