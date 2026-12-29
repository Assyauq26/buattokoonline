import { it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The protocol/ledger and injected browser tests use no live WhatsApp account.
// Node 22 CI supports node:sqlite; the deployed SDK service runs pinned Node 24.
const cwd = fileURLToPath(new URL("../../../deploy/streetstore27-openwa/", import.meta.url));
it("passes local OpenWA protocol, OTP, connection and outbox regressions", () => {
  const output = execFileSync(process.execPath, ["--test", "service.test.mjs", "provider.test.mjs"], {
    cwd, encoding: "utf8", timeout: 20000,
  });
  expect(output).toMatch(/fail 0/);
});
// VPS ownership/symlink checks require POSIX; keep them mandatory in Linux CI.
it.skipIf(process.platform === "win32")("prepares private VPS configuration without modifying the application runtime", () => {
  execFileSync("python3", ["-m", "unittest", "discover", "-s", ".", "-p", "test_*.py"], {
    cwd, encoding: "utf8", timeout: 10000,
  });
});
