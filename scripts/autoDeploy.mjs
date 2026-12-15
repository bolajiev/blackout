import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { JsonRpcProvider, formatEther } from "ethers";

const ROOT = path.resolve(import.meta.dirname, "..");
const LOG = path.join(ROOT, "auto-deploy.log");
const MIN_BALANCE = 0.004; // enough for a ~1.4M gas deploy with headroom
const POLL_MS = 30_000;

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(line);
  fs.appendFileSync(LOG, `${line}\n`);
}

function run(command, args, options = {}) {
  log(`$ ${command} ${args.join(" ")}`);
  const output = execFileSync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
  if (output.trim()) log(output.trim().slice(-2000));
  return output;
}

const deployer = JSON.parse(fs.readFileSync(path.join(ROOT, ".deployer.json"), "utf8"));
const provider = new JsonRpcProvider("https://ethereum-sepolia-rpc.publicnode.com");

log(`watching ${deployer.address} for >= ${MIN_BALANCE} Sepolia ETH`);

for (;;) {
  const balance = await provider.getBalance(deployer.address);
  const eth = Number(formatEther(balance));
  log(`balance ${eth.toFixed(6)} ETH`);
  if (eth >= MIN_BALANCE) break;
  await new Promise((resolve) => setTimeout(resolve, POLL_MS));
}

log("funded — deploying Blackout");
run("npx", ["hardhat", "deploy", "--network", "sepolia"]);

const deployment = JSON.parse(fs.readFileSync(path.join(ROOT, "deployment.json"), "utf8"));
if (deployment.network !== "sepolia" || !deployment.address) {
  log("deployment manifest does not look like a Sepolia deployment; stopping");
  process.exit(1);
}
log(`deployed at ${deployment.address}`);

log("seeding the cUSDT bankroll");
run("npx", [
  "hardhat",
  "task:blackout-seed",
  "--amount",
  "1000000000",
  "--network",
  "sepolia",
]);

log("building the app with the deployed address");
run("npm", ["run", "build"], { cwd: path.join(ROOT, "app") });

log("building the Vercel output");
run("npx", ["--yes", "vercel@latest", "build", "--prod"], { cwd: path.join(ROOT, "app") });

log("publishing to Vercel production");
run("npx", ["--yes", "vercel@latest", "deploy", "--prebuilt", "--prod", "--yes"], {
  cwd: path.join(ROOT, "app"),
});

log("done");
