# BLACKOUT

**A confidential cash-out game on Zama Protocol. The house is blind.**

Twenty-five sealed vaults. Each one hides a mine with 25% probability. Reveal a vault, watch the
multiplier climb, and cash out before your luck runs out. The board is generated onchain from
encrypted randomness and never exists in plaintext — not for the player, not for the operator, not
for the validator, not for this frontend. Only after a round ends can the player decrypt the board
and audit it.

- **Live app:** https://app-hazel-phi-86.vercel.app
- **Contract (Ethereum Sepolia):** not deployed yet — the app can deploy one from any funded Sepolia wallet
- **Demo video:** _not recorded_
- **X post:** _not published_
- **Source:** https://github.com/bolajiev/blackout
- **Built for:** Zama Developer Program — Mainnet Season 5, Confidential Gaming

> **Status:** The Season 5 window closed before the deployer wallet received Sepolia gas, so this
> build was not submitted. Everything is ready to deploy: the contract compiles, all 9 FHEVM tests
> pass, and `node scripts/autoDeploy.mjs` will deploy, seed the cUSDT bankroll, rebuild, and publish
> as soon as the deployer holds ≥0.004 Sepolia ETH.

---

## The game

| | |
|---|---|
| Board | 5 × 5 = 25 vaults |
| Mine probability | 25% per vault, independent (`hazardBits = 2`) |
| Max reveals | 12 |
| Stake | 0 (free play) or encrypted cUSDT |
| Multiplier | `0.96 × (4/3)^reveals` |
| House edge | 4%, applied once to the fair multiplier |
| Settlement | Encrypted payout, `select(hit, 0, stake × multiplier)` |

A round:

1. The player encrypts a stake and calls `startRound`. The contract pulls the encrypted stake into
   escrow, then generates 25 encrypted booleans with `FHE.randEuint8(4)` + `FHE.lt(rand, 1)`.
2. The player calls `reveal(cell)`. The contract ORs the selected ciphertext into an encrypted
   `hit` flag and grants the player ACL access to exactly two handles: that cell and `hit`.
3. The frontend asks the Zama relayer to user-decrypt those handles. A mine ends the round; a safe
   vault increases the multiplier.
4. At any point the player can `settle`. The contract computes
   `payout = select(hit, 0, stake × multiplier / 10_000)` **on ciphertext**, marks the round
   inactive, transfers the encrypted payout, and grants the player ACL access to all 25 board
   handles for a post-round audit.
5. Anyone can verify the public multiplier and the settlement transaction. Only the player can
   decrypt the board.

### Payout ladder

| Safe reveals | Multiplier |
|---:|---:|
| 0 | 1.00× (no payout) |
| 1 | 1.28× |
| 2 | 1.71× |
| 3 | 2.28× |
| 4 | 3.03× |
| 5 | 4.04× |
| 6 | 5.39× |
| 7 | 7.19× |
| 8 | 9.59× |
| 9 | 12.78× |
| 10 | 17.05× |
| 11 | 22.73× |
| 12 | 30.30× |

The expected value of cashing out after any number of safe reveals is `0.96 × stake`. There is no
strategy that changes the house edge; the only decision is risk appetite.

---

## Why this needs FHE

A public board would destroy the game. If the 25 booleans were plaintext:

- the player could read the board from the mempool or storage before choosing a cell;
- the operator (or any indexer) could refuse to serve a round that is about to pay;
- the “reveal” would be a cosmetic animation over public state;
- the payout could not be computed without leaking whether the round was won.

Blackout keeps the board and the outcome encrypted the whole time:

- **Board generation is encrypted.** `FHE.randEuint8` runs in the FHEVM coprocessor; the result is a
  ciphertext handle. The Solidity contract only ever sees handles.
- **The player is not in the ACL while playing.** `startRound` calls `FHE.allowThis` on every cell,
  not `FHE.allow(player)`. The frontend cannot decrypt a cell before it is revealed — even if it
  bypasses the UI and talks to the relayer directly.
- **Reveal is scoped.** `reveal` grants access to the selected cell and the running `hit` flag only.
  The other 24 cells remain inaccessible.
- **Settlement is blind.** `settle` multiplies the encrypted stake by a public multiplier, then uses
  `FHE.select` on the encrypted `hit` flag. The contract never branches on a plaintext outcome.
- **Audit is player-only.** After settlement, all 25 board handles are granted to the player. A
  spectator querying the same handles gets an ACL error.

This is confidentiality that changes the mechanics, not a privacy veneer on a public game.

### ACL timeline

```
startRound   allowThis(board[i])                 player: nothing
reveal(i)    allow(board[i], player)             player: cell i + hit
             allow(hit, player)
settle       allow(board[0..24], player)         player: whole board + payout
             allow(stake, player)
             allow(payout, player)
```

---

## Architecture

```
┌──────────────────────────── app (Vite + React) ────────────────────────────┐
│  wagmi / viem                 @zama-fhe/react-sdk 3.9.2                    │
│  wallet, cUSDT faucet   ──►   encrypt stake, user-decrypt handles          │
└───────────────┬───────────────────────────────────────────┬────────────────┘
                │ startRound / reveal / settle              │ relayer
                ▼                                           ▼
┌──────────────────────────── Blackout.sol ─────────────────┐   ┌──────────────────┐
│  FHEVM board generation        encrypted hit flag          │   │ Zama relayer     │
│  encrypted escrow              blind payout select         │   │ user decryption  │
│  ACL-scoped reveals            player-only audit           │   │ input proofs     │
└───────────────┬───────────────────────────────────────────┘   └──────────────────┘
                │ confidentialTransfer / transferFrom
                ▼
        cUSDT (ERC-7984) on Sepolia
```

### Repository layout

```
contracts/
  Blackout.sol                     the game
  interfaces/IConfidentialERC20.sol minimal ERC-7984 surface
  mocks/MockConfidentialToken.sol  local test token (not deployed)
test/
  Blackout.ts                      9 end-to-end FHEVM tests
deploy/
  Blackout.ts                      hardhat-deploy script + app/.env writer
tasks/
  Blackout.ts                      CLI: status, start, reveal, settle, audit
app/
  src/useBlackout.ts               game loop, permit, faucet, recovery
  src/App.tsx                      UI
  src/config.ts                    chain, SDK, addresses
scripts/
  exportAbi.mjs                    copies artifacts into the app
  newDeployer.mjs                  local burner key (gitignored)
```

---

## Contract API

```solidity
constructor(address token_, uint8 hazardBits_)

startRound(externalEuint64 encryptedStake, bytes inputProof) returns (uint256 roundId)
reveal(uint256 cell)
settle()

multiplierBps(uint256 reveals) view returns (uint64)
getRound(uint256 roundId) view returns (address player, bytes32 stake, bytes32 payout,
    bytes32 hit, uint256 revealedMask, uint256 reveals, bool active)
boardHandles(uint256 roundId) view returns (bytes32[25])
activeRoundOf(address player) view returns (uint256)
roundCount() view returns (uint256)
```

No owner. No admin. No pause. No withdraw. No upgradeability. The deployer has no special powers.
The contract is deliberately a closed system: it can only pay what it holds, and it cannot be
rescued or censored by an operator.

### Events

```solidity
event RoundStarted(uint256 indexed roundId, address indexed player, bytes32 boardCommitment, bytes32 stake);
event CellRevealed(uint256 indexed roundId, address indexed player, uint256 cell, bytes32 hidden);
event RoundSettled(uint256 indexed roundId, address indexed player, uint256 reveals, bytes32 hit, bytes32 payout);
```

`boardCommitment` is a running keccak hash of the ciphertext handles. It is not a plaintext
commitment and cannot be brute-forced; it binds the emitted round to the handles stored onchain.

---

## Running locally

Prerequisites: Node 20+, Docker (for the FHEVM mock), npm.

```bash
npm install
npm run compile
npx hardhat test test/Blackout.ts
```

The tests run against the FHEVM mock and cover:

1. encrypted stake escrow
2. board hidden from the player before a reveal
3. single-cell reveal + encrypted hit flag
4. win path payout
5. loss path zero payout
6. replay / double-settle / parallel-round guards
7. post-settlement audit, spectator denial
8. free-play mode
9. multiplier pricing

### Deploy to Sepolia

```bash
# A local burner key is used if .deployer.json exists (created by scripts/newDeployer.mjs).
node scripts/newDeployer.mjs      # prints an address to fund with Sepolia ETH
npx hardhat deploy --network sepolia
```

`deploy/Blackout.ts` writes `app/.env` with `VITE_GAME_ADDRESS` and a `deployment.json` manifest.
It uses the official Sepolia cUSDT mock
`0x4E7B06D78965594eB5EF5414c357ca21E1554491` by default; override with `CUSDT_ADDRESS` and
`HAZARD_BITS`.

Verify on Etherscan:

```bash
npx hardhat verify --network sepolia <address> <cUSDT> 2
```

### Frontend

```bash
cd app
npm install
npm run dev
```

The app can also deploy the contract itself: connect a Sepolia wallet, click **Deploy Blackout**,
and the deployment address is stored in the URL (`?game=0x…`) and localStorage. This is useful for
reviewers who want to spin up their own instance without a backend.

```bash
npm run build
npx vercel --prod
```

### CLI tasks

```bash
npx hardhat task:blackout-status --network sepolia
npx hardhat task:blackout-start --stake 1000000 --network sepolia
npx hardhat task:blackout-reveal --cell 7 --network sepolia
npx hardhat task:blackout-settle --network sepolia
npx hardhat task:blackout-audit --round 1 --network sepolia
```

---

## cUSDT faucet

The app has a one-click testnet faucet:

1. `USDTMock.mint(player, 100e6)` — public mock underlying, 1M cap
2. `USDTMock.approve(cUSDT, 100e6)`
3. `cUSDT.wrap(player, 100e6)` — 1:1 confidential wrapper

The app then calls `cUSDT.setOperator(Blackout, type(uint48).max)` before the first staked round.
Free play needs no token and no operator approval.

## Frontend notes

- The app asks for **one EIP-712 permit** per session so the Zama relayer can user-decrypt values
  for the connected wallet. This permit does not authorise spending.
- Stakes are encrypted with `@zama-fhe/react-sdk` before `startRound`; the input proof is bound to
  the player and the contract.
- Round state is recovered after a refresh from `activeRoundOf` and `getRound`; the stake is cached
  locally because the encrypted stake handle is not player-readable during play.
- If a mine is hit, the UI settles automatically and shows the decrypted outcome.

---

## Threat model & honest limitations

- **Testnet only.** The cUSDT used here is a mock wrapper with a public mint. It has no value.
- **Bankroll.** The contract pays from its own cUSDT balance. There is no admin top-up. Because
  balances are encrypted, solvency cannot be checked onchain; the ERC-7984 transfer clamps to the
  available balance. A production version would need a funded bankroll and a public solvency proof.
- **Abandoned rounds.** A player can start a round and never settle. Their stake stays in escrow and
  they cannot start another round until they settle. There is no timeout or operator rescue by
  design. A production version could add a permissionless `forceSettle` after a deadline that pays
  the player’s encrypted payout to the player.
- **Relayer trust for decryption.** The frontend relies on the Zama relayer for user decryption. The
  contract’s ACL is the authority: a malicious relayer cannot decrypt a handle the player is not
  allowed to see.
- **FHEVM assumptions.** Board randomness and ciphertext security rely on FHEVM/Zama protocol
  assumptions. The contract does not add a second randomness source.
- **No front-running of reveals.** The cell choice is public in the mempool, but the cell contents
  are not. A validator can reorder the transaction but cannot learn whether it is a mine before
  including it.

---

## License

BSD-3-Clause-Clear, inherited from the FHEVM Hardhat Template. The Zama SDK packages keep their
original licenses.
