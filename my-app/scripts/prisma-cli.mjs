import {spawnSync} from "node:child_process";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());

const prismaPackagePath = fileURLToPath(import.meta.resolve("prisma/package.json"));
const result = spawnSync(
    process.execPath,
    [join(dirname(prismaPackagePath), "build", "index.js"), ...process.argv.slice(2)],
    {env: process.env, stdio: "inherit"},
);

if (result.error) {
    console.error("Unable to start the Prisma CLI:", result.error);
    process.exitCode = 1;
} else if (result.signal) {
    console.error(`Prisma CLI was terminated by ${result.signal}.`);
    process.exitCode = 1;
} else {
    process.exitCode = result.status ?? 1;
}
