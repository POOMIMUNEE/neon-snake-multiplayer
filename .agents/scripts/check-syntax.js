const { execFileSync } = require("child_process");
const path = require("path");

const projectRoot = path.resolve(__dirname, "..", "..");
const filesToCheck = [
  path.join(projectRoot, "server.js"),
  path.join(projectRoot, "public", "game.js"),
];

const errors = [];
for (const file of filesToCheck) {
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  } catch (err) {
    errors.push(`${path.basename(file)}: ${err.stderr ? err.stderr.toString().trim() : err.message}`);
  }
}

if (errors.length > 0) {
  process.stderr.write(`Syntax check warnings:\n${errors.join("\n")}\n`);
}

// PostToolUse hook must output valid JSON on stdout
process.stdout.write("{}\n");
