import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm } from "hardhat";
import { expect } from "chai";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { Blackout, Blackout__factory, MockConfidentialToken, MockConfidentialToken__factory } from "../types";

const ONE_CUSDT = 1_000_000n; // 6 decimals
const MAX_UINT48 = 2n ** 48n - 1n;
const BPS = 10_000n;

type Signers = {
  deployer: HardhatEthersSigner;
  alice: HardhatEthersSigner;
  bob: HardhatEthersSigner;
};

async function deployToken(): Promise<MockConfidentialToken> {
  const factory = (await ethers.getContractFactory("MockConfidentialToken")) as MockConfidentialToken__factory;
  return (await factory.deploy()) as MockConfidentialToken;
}

async function deployGame(tokenAddress: string, hazardBits: number): Promise<Blackout> {
  const factory = (await ethers.getContractFactory("Blackout")) as Blackout__factory;
  return (await factory.deploy(tokenAddress, hazardBits)) as Blackout;
}

async function openRound(game: Blackout, user: HardhatEthersSigner, stake: bigint): Promise<bigint> {
  const address = await game.getAddress();
  const encrypted = await fhevm.createEncryptedInput(address, user.address).add64(stake).encrypt();
  await (await game.connect(user).startRound(encrypted.handles[0], encrypted.inputProof)).wait();
  return game.activeRoundOf(user.address);
}

async function decryptBool(handle: string, contract: string, user: HardhatEthersSigner): Promise<boolean | null> {
  try {
    return await fhevm.userDecryptEbool(handle, contract, user);
  } catch {
    return null;
  }
}

async function decryptAmount(handle: string, contract: string, user: HardhatEthersSigner): Promise<bigint> {
  return fhevm.userDecryptEuint(FhevmType.euint64, handle, contract, user);
}

describe("Blackout", function () {
  let signers: Signers;
  let token: MockConfidentialToken;
  let tokenAddress: string;
  let game: Blackout;
  let gameAddress: string;

  before(async function () {
    const ethSigners: HardhatEthersSigner[] = await ethers.getSigners();
    signers = { deployer: ethSigners[0], alice: ethSigners[1], bob: ethSigners[2] };
  });

  beforeEach(async function () {
    if (!fhevm.isMock) {
      console.warn("Blackout suite requires the FHEVM mock environment");
      this.skip();
    }

    token = await deployToken();
    tokenAddress = await token.getAddress();
    game = await deployGame(tokenAddress, 2); // p = 1/4
    gameAddress = await game.getAddress();

    await (await token.mint(signers.alice.address, 1_000n * ONE_CUSDT)).wait();
    await (await token.connect(signers.alice).setOperator(gameAddress, MAX_UINT48)).wait();
  });

  it("charges the encrypted stake into escrow", async function () {
    const balanceHandle = await token.confidentialBalanceOf(signers.alice.address);
    const before = await decryptAmount(balanceHandle, tokenAddress, signers.alice);

    const stake = 100n * ONE_CUSDT;
    const roundId = await openRound(game, signers.alice, stake);

    expect(roundId).to.eq(1n);
    expect(await game.roundCount()).to.eq(1n);

    const after = await decryptAmount(await token.confidentialBalanceOf(signers.alice.address), tokenAddress, signers.alice);
    expect(before - after).to.eq(stake);
  });

  it("keeps the board hidden from the player until a cell is revealed", async function () {
    await openRound(game, signers.alice, 10n * ONE_CUSDT);

    const handles = await game.boardHandles(1);
    expect(await decryptBool(handles[0], gameAddress, signers.alice)).to.eq(null);
    expect(await decryptBool(handles[24], gameAddress, signers.alice)).to.eq(null);
  });

  it("reveals only the selected cell and updates the encrypted hit flag", async function () {
    await openRound(game, signers.alice, 10n * ONE_CUSDT);
    await (await game.connect(signers.alice).reveal(7)).wait();

    const round = await game.getRound(1);
    expect(round.revealedMask).to.eq(1n << 7n);
    expect(round.reveals).to.eq(1n);

    const handles = await game.boardHandles(1);
    const hidden = await fhevm.userDecryptEbool(handles[7], gameAddress, signers.alice);
    const hit = await fhevm.userDecryptEbool(round.hit, gameAddress, signers.alice);

    expect(hit).to.eq(hidden);
    expect(await decryptBool(handles[8], gameAddress, signers.alice)).to.eq(null);
  });

  it("pays the multiplier when the player cashes out on a safe board", async function () {
    const safeGame = await deployGame(tokenAddress, 6); // p = 1/64
    const safeAddress = await safeGame.getAddress();
    await (await token.connect(signers.alice).setOperator(safeAddress, MAX_UINT48)).wait();

    const stake = 40n * ONE_CUSDT;
    const target = 6;
    let settled = false;

    for (let attempt = 0; attempt < 8 && !settled; attempt++) {
      const roundId = await openRound(safeGame, signers.alice, stake);
      let hit = false;
      let reveals = 0;

      for (let cell = 0; cell < target && !hit; cell++) {
        await (await safeGame.connect(signers.alice).reveal(cell)).wait();
        reveals += 1;
        hit = await fhevm.userDecryptEbool((await safeGame.getRound(roundId)).hit, safeAddress, signers.alice);
      }

      await (await safeGame.connect(signers.alice).settle()).wait();
      const round = await safeGame.getRound(roundId);
      const payout = await decryptAmount(round.payout, safeAddress, signers.alice);

      if (hit) {
        expect(payout).to.eq(0n);
        continue;
      }

      const expected = (stake * (await safeGame.multiplierBps(BigInt(reveals)))) / BPS;
      expect(round.active).to.eq(false);
      expect(payout).to.eq(expected);
      expect(payout).to.be.greaterThan(stake);
      settled = true;
    }

    expect(settled).to.eq(true);
  });

  it("pays nothing when a mine is revealed", async function () {
    const deadlyGame = await deployGame(tokenAddress, 1); // p = 1/2
    const deadlyAddress = await deadlyGame.getAddress();
    await (await token.connect(signers.alice).setOperator(deadlyAddress, MAX_UINT48)).wait();

    const stake = 10n * ONE_CUSDT;
    let sawLoss = false;

    for (let attempt = 0; attempt < 6 && !sawLoss; attempt++) {
      const roundId = await openRound(deadlyGame, signers.alice, stake);
      let hit = false;

      for (let cell = 0; cell < 12 && !hit; cell++) {
        await (await deadlyGame.connect(signers.alice).reveal(cell)).wait();
        const round = await deadlyGame.getRound(roundId);
        hit = await fhevm.userDecryptEbool(round.hit, deadlyAddress, signers.alice);
      }

      await (await deadlyGame.connect(signers.alice).settle()).wait();
      const settled = await deadlyGame.getRound(roundId);
      const payout = await decryptAmount(settled.payout, deadlyAddress, signers.alice);

      if (hit) {
        expect(payout).to.eq(0n);
        sawLoss = true;
      } else {
        expect(payout).to.be.greaterThan(0n);
      }
    }

    expect(sawLoss).to.eq(true);
  });

  it("prevents replayed reveals, double settlement and parallel rounds", async function () {
    await openRound(game, signers.alice, 10n * ONE_CUSDT);
    await (await game.connect(signers.alice).reveal(3)).wait();

    await expect(game.connect(signers.alice).reveal(3)).to.be.revertedWithCustomError(game, "CellAlreadyRevealed");

    const second = await fhevm.createEncryptedInput(gameAddress, signers.alice.address).add64(ONE_CUSDT).encrypt();
    await expect(
      game.connect(signers.alice).startRound(second.handles[0], second.inputProof),
    ).to.be.revertedWithCustomError(game, "RoundAlreadyActive");

    await (await game.connect(signers.alice).settle()).wait();

    await expect(game.connect(signers.alice).settle()).to.be.revertedWithCustomError(game, "NoActiveRound");
    await expect(game.connect(signers.alice).reveal(4)).to.be.revertedWithCustomError(game, "NoActiveRound");
  });

  it("lets the player audit the whole board after settlement, but not spectators", async function () {
    const roundId = await openRound(game, signers.alice, 10n * ONE_CUSDT);
    await (await game.connect(signers.alice).reveal(0)).wait();

    const hit = await fhevm.userDecryptEbool((await game.getRound(roundId)).hit, gameAddress, signers.alice);
    await (await game.connect(signers.alice).settle()).wait();

    const handles = await game.boardHandles(roundId);
    let mines = 0;
    for (const handle of handles) {
      const value = await fhevm.userDecryptEbool(handle, gameAddress, signers.alice);
      if (value) mines += 1;
      expect(await decryptBool(handle, gameAddress, signers.bob)).to.eq(null);
    }

    if (hit) expect(mines).to.be.greaterThan(0);
    expect(mines).to.be.lessThan(25);
  });

  it("works in free-play mode without a token", async function () {
    const freeGame = await deployGame(ethers.ZeroAddress, 3);
    const freeAddress = await freeGame.getAddress();

    await openRound(freeGame, signers.alice, 0n);
    await (await freeGame.connect(signers.alice).reveal(0)).wait();
    await (await freeGame.connect(signers.alice).settle()).wait();

    expect(await freeGame.activeRoundOf(signers.alice.address)).to.eq(0n);
    expect(await freeAddress).to.be.properAddress;
  });

  it("prices multipliers above 1x and below the fair odds", async function () {
    let previous = 0n;
    for (let k = 1n; k <= 12n; k++) {
      const mult = await game.multiplierBps(k);
      expect(mult).to.be.greaterThan(previous);
      previous = mult;

      const fair = (10_000n * 4n ** k) / 3n ** k;
      expect(mult).to.be.lessThan(fair);
    }
  });
});
