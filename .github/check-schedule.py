"""Stop deployment if an upstream merge removes the live randomized schedule."""
import hashlib
from pathlib import Path
import tomllib

root = Path(__file__).resolve().parents[1]
config = tomllib.loads((root / "deploy/wrangler.toml").read_text())
if (config.get("name") != "claude-relay-unified" or config.get("main") != "../packages/backend/src/index.ts" or
        config.get("triggers", {}).get("crons") != ["0 * * * *"]):
    raise SystemExit("Expected the hourly trigger and scheduled Worker entry point.")

# Pin the handler signature and 4–8 hour gate only. Allow unrelated upstream edits.
source = (root / "packages/backend/src/index.ts").read_text()
marker = "  async scheduled("
start = source.find(marker)
closing = "\n    }"
end = source.find(closing, start)
if (source.count(marker) != 1 or end < 0 or
        hashlib.sha256(source[start:end + len(closing)].encode()).hexdigest() !=
        "a1d4b99a8686e4b50bc2ec2cbce02a44c6fd1e08942a74487c99308625274946"):
    raise SystemExit("Randomized schedule changed. Review before deploying.")
