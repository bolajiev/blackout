# Submission kit

Everything needed to publish Blackout before the deadline. Fill the placeholders once the Sepolia
deployment is live.

> **Outcome:** The Season 5 window closed on 15 December 2026 before the deployer wallet received
> Sepolia ETH. No contract was deployed, no video was recorded, and no form was submitted. The form
> now reports “This bounty has concluded.” This kit is kept as the ready-to-run plan for the next
> Zama season.

- Deadline: **14 December 2026, 23:59 AOE** = **15 December 2026, 11:59 UTC**
- Form: <https://forms.zama.org/zama-developer-program-mainnet-season-5-confidential-gaming>
- Track: **Confidential Gaming** (5,000 cUSDT)

---

## 1. Links

| Item | Value |
|---|---|
| Live app | https://app-hazel-phi-86.vercel.app |
| Contract (Sepolia) | _add address_ |
| GitHub | https://github.com/bolajiev/blackout |
| Demo video | _add YouTube/Loom URL_ |
| X post | _add post URL_ |

---

## 2. X post

> Blackout is live on Sepolia. 25 sealed vaults, a 25% mine on every tile, and up to 30.3× if you
> cash out in time. The board is generated from FHE randomness and never exists in plaintext — not
> even the house can see it. Reveal, cash out, then decrypt the whole board yourself.
>
> Built for @zama_fhe Season 5. [link]
>
> #Zama #FHE #ConfidentialGaming

Attach a 30–60s screen capture of a round plus a face cam clip. Pin the post.

---

## 3. Three-minute video script

Requirements: a real person on camera, real voice, no AI narration or AI avatar, ≤ 3 minutes. Record
in one take or light cuts; do not script-read stiffly. Use OBS or Loom with webcam overlay.

### 0:00–0:20 — Hook (face + app)

> “This is Blackout. It’s a cash-out game where the board is encrypted — and I mean actually
> encrypted. Even I can’t see where the mines are until I reveal a tile. Let me show you.”

Show the idle board. Mouse over a few sealed vaults.

### 0:20–0:45 — Rules (face + board)

> “There are twenty-five vaults. Each one independently has a twenty-five percent chance of a mine.
> Every safe reveal raises the multiplier — one point two eight, one point seven one, two point
> two eight — and I can cash out whenever I want. Hit a mine and the payout is zero.”

Point at the payout ladder.

### 0:45–1:15 — Wallet + cUSDT (screen)

> “I’m on Sepolia. The app can mint test USDT, wrap it one-to-one into confidential USDT, and stake
> it. The stake itself is encrypted before it ever touches the contract.”

Click **Get 100 test cUSDT**. Show the balance appear. Pick 1 cUSDT.

### 1:15–2:00 — Play a round (screen + face)

> “One signature lets the app decrypt my own values — it can’t spend anything. Now I open a round.
> The board is generated inside the FHEVM coprocessor from onchain randomness.”

Click **Enter**. Reveal a vault. Show the multiplier and cash-out number update.

> “That reveal only unlocked one ciphertext for my wallet. The other twenty-four are still sealed.
> The contract can’t read them either.”

Reveal one or two more. If a mine hits, react; otherwise cash out.

### 2:00–2:30 — Settle + audit (screen)

> “Settlement is the interesting part. The contract computes the payout homomorphically — it
> multiplies my encrypted stake and selects zero if my encrypted mine flag is set. It never learns
> whether I won. Then it unlocks the whole board for my address only.”

Click **Cash out**. Show the payout. Click **Audit the board**. Show mines revealed.

> “There’s the board. I can verify the round was fair. If someone else opens the same link, they
> still see ciphertext — the ACL only lets my wallet decrypt it.”

Optional: open an incognito window and show the audit failing.

### 2:30–3:00 — Why it matters (face)

> “A public board would break this game — I could read the mines before choosing, or the house could
> censor winning rounds. Blackout only works because Zama keeps the state encrypted end to end.
> The contract is ownerless, the board is sealed, and the house is blind. Links below.”

End on the live app and contract address.

### Recording checklist

- [ ] Face visible and lit; real voice; no AI voice/avatar.
- [ ] 1080p, browser zoom 100–110%, no private tabs or keys on screen.
- [ ] One complete round, including settlement and audit.
- [ ] Show the contract address / explorer tab once.
- [ ] Keep under 3:00; export MP4; upload unlisted/public to YouTube or Loom.
- [ ] Watch it once with sound before submitting.

---

## 4. Form answers

**Project name:** Blackout

**One-line description:** A confidential cash-out game where 25 encrypted vaults hide mines, the
multiplier climbs with every safe reveal, and the payout is computed on ciphertext.

**Track:** Confidential Gaming

**What did you build?**
Blackout is a fully playable confidential cash-out game on Ethereum Sepolia. The 5×5 board is
generated onchain with FHE randomness; each cell hides a mine with 25% probability. Players reveal
cells one at a time, watch a public multiplier grow from 1.28× to 30.3×, and settle whenever they
want. Settlement multiplies the encrypted stake by the public multiplier and selects zero if the
encrypted mine flag is set — the contract never learns whether the round was won. After settlement,
the player alone receives ACL access to all 25 board handles and can audit the round. Stakes use the
official Sepolia cUSDT (ERC-7984) wrapper with a one-click faucet; free play is also supported.

**Why does it need Zama/FHE?**
The game is unplayable with a public board: players could read mines before choosing, and the
operator could censor winners. Blackout keeps the board, the running hit flag, the stake, and the
payout encrypted. The ACL is scoped so a player can decrypt only a revealed cell and the hit flag
during play; the full board unlocks only after settlement, only for that player. Settlement uses
`FHE.select` on an encrypted boolean, so the contract pays without learning the outcome.

**How is fairness ensured?**
The board comes from `FHE.randEuint8(4)` + `FHE.lt(rand, 1)` inside `startRound`, using FHEVM
onchain randomness. The multiplier is a public pure function of the number of reveals with a fixed
4% house edge. Every reveal and settlement is an onchain transaction, and the player can decrypt and
verify the whole board after the round. The contract is ownerless — no admin, pause, withdraw, or
upgrade path.

**Tech stack:** Solidity 0.8.27, FHEVM 0.11, Hardhat, TypeScript, React 19, Vite, wagmi/viem,
`@zama-fhe/react-sdk` 3.9.2, Sepolia cUSDT (ERC-7984).

**Contract address:** _add_

**Frontend URL:** https://app-hazel-phi-86.vercel.app

**Video URL:** _add_

**X post URL:** _add_

**GitHub:** https://github.com/bolajiev/blackout

---

## 5. Final pre-submit checklist

- [ ] Contract deployed to Sepolia and verified on Etherscan/Blockscout.
- [ ] Frontend production build points at the deployed address (`VITE_GAME_ADDRESS`).
- [ ] A full round works from a fresh browser profile: faucet → stake → reveal → settle → audit.
- [ ] App link opens without a wallet and explains the game.
- [ ] README has live links, contract address, and test instructions.
- [ ] Video is ≤ 3:00, real person, real voice, shows a complete round.
- [ ] X post is public and links the app + video.
- [ ] Form submitted before 15 Dec 2026 11:59 UTC.
- [ ] Keep the Vercel deployment and Sepolia contract alive through judging.
