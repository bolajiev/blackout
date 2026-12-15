# BLACKOUT — web client

The frontend for [BLACKOUT](../README.md), a confidential cash-out game on Zama Protocol.

- React 19 + Vite + TypeScript
- wagmi / viem for wallet and contract calls
- `@zama-fhe/react-sdk` for input encryption and user decryption

## Run

```bash
npm install
npm run dev
```

The app defaults to the official Sepolia cUSDT wrapper. Set `VITE_GAME_ADDRESS` in `app/.env` to
point at a deployment, or open the app with `?game=0x…`.

## Build

```bash
npm run build
```

## Deploy from the app

If no game address is configured, the landing screen offers a one-click deploy. The connected
wallet pays gas, the new address is stored in the URL (`?game=0x…`) and in localStorage, and the
contract has no owner or admin — the deployer gets no special powers.
