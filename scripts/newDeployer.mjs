import { Wallet } from "ethers";
import fs from "node:fs";

const path = ".deployer.json";

if (fs.existsSync(path)) {
  const existing = JSON.parse(fs.readFileSync(path, "utf8"));
  console.log(`Deployer already exists: ${existing.address}`);
  process.exit(0);
}

const wallet = Wallet.createRandom();
fs.writeFileSync(path, JSON.stringify({ address: wallet.address, privateKey: wallet.privateKey }, null, 2), {
  mode: 0o600,
});
console.log(`New deployer: ${wallet.address}`);
console.log(`Key written to ${path} (gitignored). Fund this address with Sepolia ETH before deploying.`);
