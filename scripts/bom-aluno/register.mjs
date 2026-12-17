// node --import ./scripts/bom-aluno/register.mjs <script> : runs the project's TypeScript (see ts-hooks.mjs).
import { register } from "node:module";

register("./ts-hooks.mjs", import.meta.url);
