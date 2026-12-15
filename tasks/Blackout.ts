import { FhevmType } from "@fhevm/hardhat-plugin";
import { task } from "hardhat/config";
import type { TaskArguments } from "hardhat/types";

const GRID = 25;

async function resolveAddress(hre: { deployments: { get: (name: string) => Promise<{ address: string }> } }, address?: string) {
  if (address) return address;
  const deployment = await hre.deployments.get("Blackout");
  return deployment.address;
}

/**
 * Status of the caller's active round.
 *
 *   npx hardhat task:blackout-status --network sepolia
 */
task("task:blackout-status", "Prints the caller's active Blackout round").setAction(async function (
  _args: TaskArguments,
  hre,
) {
  const { ethers, deployments, fhevm } = hre;
  await fhevm.initializeCLIApi();

  const deployment = await deployments.get("Blackout");
  const [signer] = await ethers.getSigners();
  const game = await ethers.getContractAt("Blackout", deployment.address);

  console.log(`Blackout : ${deployment.address}`);
  console.log(`Player   : ${signer.address}`);
  console.log(`Rounds   : ${await game.roundCount()}`);

  const roundId: bigint = await game.activeRoundOf(signer.address);
  if (roundId === 0n) {
    console.log("Active   : none");
    return;
  }

  const round = await game.getRound(roundId);
  const hit = await fhevm.userDecryptEbool(round.hit, deployment.address, signer);
  const stake = await fhevm.userDecryptEuint(FhevmType.euint64, round.stake, deployment.address, signer);

  console.log(`Round    : ${roundId}`);
  console.log(`Stake    : ${stake.toString()} (base units)`);
  console.log(`Reveals  : ${round.reveals} / 12`);
  console.log(`Mask     : ${round.revealedMask.toString(2).padStart(GRID, "0")}`);
  console.log(`Busted   : ${hit}`);
});

/**
 * Opens a round with an encrypted stake (0 = free play).
 *
 *   npx hardhat task:blackout-start --stake 1000000 --network sepolia
 */
task("task:blackout-start", "Starts a Blackout round")
  .addOptionalParam("address", "Blackout contract address")
  .addParam("stake", "Stake in base units (0 for free play)")
  .setAction(async function (taskArguments: TaskArguments, hre) {
    const { ethers, fhevm } = hre;
    await fhevm.initializeCLIApi();

    const address = await resolveAddress(hre, taskArguments.address);
    const [signer] = await ethers.getSigners();
    const game = await ethers.getContractAt("Blackout", address);
    const stake = BigInt(taskArguments.stake);

    const input = await fhevm.createEncryptedInput(address, signer.address).add64(stake).encrypt();
    const tx = await game.connect(signer).startRound(input.handles[0], input.inputProof, {
      gasLimit: 12_000_000,
    });
    console.log(`startRound tx: ${tx.hash}`);
    const receipt = await tx.wait();
    console.log(`status=${receipt?.status} round=${await game.activeRoundOf(signer.address)}`);
  });

/**
 * Reveals a cell and decrypts only that cell.
 *
 *   npx hardhat task:blackout-reveal --cell 7 --network sepolia
 */
task("task:blackout-reveal", "Reveals one Blackout cell")
  .addOptionalParam("address", "Blackout contract address")
  .addParam("cell", "Cell index in [0, 25)")
  .setAction(async function (taskArguments: TaskArguments, hre) {
    const { ethers, fhevm } = hre;
    await fhevm.initializeCLIApi();

    const address = await resolveAddress(hre, taskArguments.address);
    const [signer] = await ethers.getSigners();
    const game = await ethers.getContractAt("Blackout", address);
    const cell = Number(taskArguments.cell);

    const tx = await game.connect(signer).reveal(cell, { gasLimit: 4_000_000 });
    console.log(`reveal(${cell}) tx: ${tx.hash}`);
    await tx.wait();

    const roundId: bigint = await game.activeRoundOf(signer.address);
    const round = await game.getRound(roundId);
    const handles: string[] = await game.boardHandles(roundId);
    const hidden = await fhevm.userDecryptEbool(handles[cell], address, signer);
    const hit = await fhevm.userDecryptEbool(round.hit, address, signer);

    console.log(`Cell ${cell}: ${hidden ? "MINE" : "safe"}`);
    console.log(`Round busted: ${hit} (${round.reveals}/12 reveals)`);
  });

/**
 * Settles the active round and decrypts the payout.
 *
 *   npx hardhat task:blackout-settle --network sepolia
 */
task("task:blackout-settle", "Settles the active Blackout round").setAction(async function (
  _args: TaskArguments,
  hre,
) {
  const { ethers, fhevm } = hre;
  await fhevm.initializeCLIApi();

  const deployment = await hre.deployments.get("Blackout");
  const [signer] = await ethers.getSigners();
  const game = await ethers.getContractAt("Blackout", deployment.address);

  const roundId: bigint = await game.activeRoundOf(signer.address);
  const tx = await game.connect(signer).settle({ gasLimit: 8_000_000 });
  console.log(`settle tx: ${tx.hash}`);
  await tx.wait();

  const round = await game.getRound(roundId);
  const payout = await fhevm.userDecryptEuint(FhevmType.euint64, round.payout, deployment.address, signer);
  console.log(`Payout: ${payout.toString()} (base units)`);
});

/**
 * Funds the game's cUSDT bankroll: mint mock USDT, wrap it 1:1, and send the
 * confidential balance to the Blackout contract.
 *
 *   npx hardhat task:blackout-seed --amount 1000000000 --network sepolia
 */
const ERC20_ABI = [
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
];
const WRAPPER_ABI = [
  "function wrap(address to, uint256 amount) returns (bytes32)",
  "function confidentialTransfer(address to, bytes32 encryptedAmount, bytes inputProof) returns (bytes32)",
  "function underlying() view returns (address)",
];

task("task:blackout-seed", "Mints and wraps test USDT, then funds the Blackout bankroll")
  .addParam("amount", "Amount in base units (6 decimals)")
  .setAction(async function (taskArguments: TaskArguments, hre) {
    const { ethers, fhevm, deployments } = hre;
    await fhevm.initializeCLIApi();

    const [signer] = await ethers.getSigners();
    const deployment = await deployments.get("Blackout");
    const game = await ethers.getContractAt("Blackout", deployment.address);
    const tokenAddress: string = await game.token();
    if (tokenAddress === ethers.ZeroAddress) {
      throw new Error("Blackout is in free-play mode; there is no token to seed.");
    }

    const amount = BigInt(taskArguments.amount);
    const cusdt = new ethers.Contract(tokenAddress, WRAPPER_ABI, signer);
    const underlyingAddress: string = await cusdt.underlying();
    const underlying = new ethers.Contract(underlyingAddress, ERC20_ABI, signer);

    console.log(`Minting ${amount} mock USDT to ${signer.address}…`);
    await (await underlying.mint(signer.address, amount)).wait();

    console.log("Approving the wrapper…");
    await (await underlying.approve(tokenAddress, amount)).wait();

    console.log("Wrapping…");
    await (await cusdt.wrap(signer.address, amount)).wait();

    console.log("Encrypting the bankroll transfer…");
    const encrypted = await fhevm.createEncryptedInput(tokenAddress, signer.address).add64(amount).encrypt();

    console.log("Funding Blackout…");
    const tx = await cusdt["confidentialTransfer(address,bytes32,bytes)"](
      deployment.address,
      encrypted.handles[0],
      encrypted.inputProof,
      { gasLimit: 2_000_000 },
    );
    await tx.wait();
    console.log(`Blackout bankroll funded with ${amount} base units (tx ${tx.hash}).`);
  });

/**
 * Decrypts the full sealed board of a settled round (player only).
 *
 *   npx hardhat task:blackout-audit --round 1 --network sepolia
 */
task("task:blackout-audit", "Audits a settled Blackout board")
  .addOptionalParam("address", "Blackout contract address")
  .addParam("round", "Round id")
  .setAction(async function (taskArguments: TaskArguments, hre) {
    const { ethers, fhevm } = hre;
    await fhevm.initializeCLIApi();

    const address = await resolveAddress(hre, taskArguments.address);
    const [signer] = await ethers.getSigners();
    const game = await ethers.getContractAt("Blackout", address);
    const roundId = BigInt(taskArguments.round);

    const handles: string[] = await game.boardHandles(roundId);
    const board: boolean[] = [];
    for (const handle of handles) {
      board.push(await fhevm.userDecryptEbool(handle, address, signer));
    }

    for (let row = 0; row < 5; row++) {
      const cells = board.slice(row * 5, row * 5 + 5).map((mine) => (mine ? "X" : "."));
      console.log(cells.join(" "));
    }
    console.log(`Mines: ${board.filter(Boolean).length}/${GRID}`);
  });
