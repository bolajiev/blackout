import { createConfig as createZamaConfig } from "@zama-fhe/react-sdk/wagmi";
import { sepolia as sepoliaFhe } from "@zama-fhe/sdk/chains";
import { web } from "@zama-fhe/sdk/web";
import { createConfig as createWagmiConfig, http } from "wagmi";
import { sepolia } from "wagmi/chains";
import { injected } from "wagmi/connectors";

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const STORAGE_KEY = "blackout:game";

/**
 * The game address can come from a `?game=` link, from a browser deployment
 * stored in localStorage, or from the build environment. A link wins so a
 * freshly deployed game can be shared before the build is updated.
 */
function resolveGameAddress(): `0x${string}` {
  if (typeof window !== "undefined") {
    try {
      const fromUrl = new URLSearchParams(window.location.search).get("game");
      if (fromUrl && ADDRESS_PATTERN.test(fromUrl)) {
        window.localStorage.setItem(STORAGE_KEY, fromUrl);
        return fromUrl as `0x${string}`;
      }
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored && ADDRESS_PATTERN.test(stored)) return stored as `0x${string}`;
    } catch {
      // Storage can be unavailable in private browsing; fall through.
    }
  }
  return (import.meta.env.VITE_GAME_ADDRESS ?? "") as `0x${string}`;
}

export const GAME_ADDRESS = resolveGameAddress();
export const CUSDT_ADDRESS = (import.meta.env.VITE_CUSDT_ADDRESS ??
  "0x4E7B06D78965594eB5EF5414c357ca21E1554491") as `0x${string}`;
export const USDT_MOCK_ADDRESS = "0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0" as const;
export const EXPLORER = "https://eth-sepolia.blockscout.com";
export const HAZARD_BITS = 2;

export const wagmiConfig = createWagmiConfig({
  chains: [sepolia],
  connectors: [injected()],
  transports: {
    [sepolia.id]: http("https://ethereum-sepolia-rpc.publicnode.com"),
  },
});

export const zamaConfig = createZamaConfig({
  wagmiConfig,
  chains: [sepoliaFhe],
  relayers: {
    [sepoliaFhe.id]: web(),
  },
});

export const STAKE_OPTIONS = [
  { label: "Free play", value: 0n },
  { label: "1 cUSDT", value: 1_000_000n },
  { label: "5 cUSDT", value: 5_000_000n },
  { label: "10 cUSDT", value: 10_000_000n },
] as const;

export function rememberGameAddress(address: string) {
  window.localStorage.setItem(STORAGE_KEY, address);
}
