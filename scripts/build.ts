import { packageManager } from "../package.json";

if (`bun@${Bun.version}` !== packageManager) {
  console.error(`Atlas builds require ${packageManager}. Found bun@${Bun.version}.`);
  process.exitCode = 1;
} else {
  const output = process.platform === "win32" ? "./dist/atlas.exe" : "./dist/atlas";
  const result = Bun.spawnSync(
    [process.execPath, "build", "--compile", "./src/cli.ts", "--outfile", output],
    { stdout: "inherit", stderr: "inherit" },
  );
  process.exitCode = result.exitCode;
}
