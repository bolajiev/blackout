import fs from "node:fs";
import path from "node:path";
import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

/** Official Sepolia cUSDT (mock wrapper with a public faucet). */
const SEPOLIA_CUSDT = "0x4E7B06D78965594eB5EF5414c357ca21E1554491";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;

  const token =
    process.env.CUSDT_ADDRESS ??
    (hre.network.name === "sepolia" ? SEPOLIA_CUSDT : hre.ethers.ZeroAddress);
  const hazardBits = Number(process.env.HAZARD_BITS ?? "2");

  const deployed = await deploy("Blackout", {
    from: deployer,
    args: [token, hazardBits],
    log: true,
  });

  console.log("");
  console.log(`Blackout : ${deployed.address}`);
  console.log(`Deployer : ${deployer}`);
  console.log(`Token    : ${token}`);
  console.log(`Hazard   : 1 in ${2 ** hazardBits} cells`);
  console.log("");

  if (hre.network.name === "sepolia") {
    const appDir = path.join(__dirname, "..", "app");
    if (fs.existsSync(appDir)) {
      fs.writeFileSync(
        path.join(appDir, ".env"),
        `VITE_GAME_ADDRESS=${deployed.address}\nVITE_CUSDT_ADDRESS=${token}\n`,
      );
      console.log(`Wrote app/.env with VITE_GAME_ADDRESS=${deployed.address}`);
    }
  }

  fs.writeFileSync(
    path.join(__dirname, "..", "deployment.json"),
    JSON.stringify(
      {
        network: hre.network.name,
        chainId: hre.network.config.chainId,
        address: deployed.address,
        token,
        hazardBits,
        deployer,
        transactionHash: deployed.transactionHash,
      },
      null,
      2,
    ),
  );
};

export default func;
func.id = "deploy_blackout";
func.tags = ["Blackout"];
