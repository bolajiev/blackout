import { useCallback, useEffect, useState } from "react";
import { useAccount, useChainId, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { deployContract, readContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { useEncrypt, useGrantPermit, useHasPermit, useZamaSDK } from "@zama-fhe/react-sdk";
import { sepolia } from "wagmi/chains";
import { blackoutAbi } from "./abi/blackout";
import { blackoutBytecode } from "./abi/blackoutBytecode";
import { cusdtAbi, erc20Abi, wrapperAbi } from "./abis";
import { CUSDT_ADDRESS, GAME_ADDRESS, HAZARD_BITS, USDT_MOCK_ADDRESS, rememberGameAddress, wagmiConfig } from "./config";

export type RoundPhase = "playing" | "busted" | "cashed";

export type RoundState = {
  id: bigint;
  stake: bigint;
  reveals: number;
  revealed: number[];
  phase: RoundPhase;
  payout: bigint | null;
};

const MAX_UINT48 = 2n ** 48n - 1n;
const FAUCET_AMOUNT = 100_000_000n; // 100 cUSDT (6 decimals)
const ZERO_HANDLE = `0x${"0".repeat(64)}`;
const HISTORY_KEY = "blackout:last-round";

function historyKey(address: string) {
  return `${HISTORY_KEY}:${address.toLowerCase()}`;
}

function asBool(value: unknown): boolean {
  return value === true || value === "true" || value === 1n || value === 1 || value === "1";
}

function asBigInt(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(value);
  if (typeof value === "string" && value.length > 0) return BigInt(value);
  return 0n;
}

function revealList(mask: bigint): number[] {
  const cells: number[] = [];
  for (let i = 0; i < 25; i++) {
    if ((mask >> BigInt(i)) & 1n) cells.push(i);
  }
  return cells;
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message;
    if (message.includes("User rejected") || message.includes("User denied")) return "Signature rejected.";
    if (message.includes("insufficient funds")) return "This wallet has no Sepolia ETH for gas.";
    return message.length > 220 ? `${message.slice(0, 220)}…` : message;
  }
  return String(error);
}

export function useBlackout() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { connectAsync, connectors, isPending: isConnecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const sdk = useZamaSDK();
  const encrypt = useEncrypt();
  const grantPermit = useGrantPermit();
  const configured = /^0x[0-9a-fA-F]{40}$/.test(GAME_ADDRESS);
  const permit = useHasPermit({
    contractAddresses: configured ? [GAME_ADDRESS, CUSDT_ADDRESS] : [CUSDT_ADDRESS],
  });

  const [round, setRound] = useState<RoundState | null>(null);
  const [audit, setAudit] = useState<boolean[] | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const wrongNetwork = isConnected && chainId !== sepolia.id;

  const connect = useCallback(async () => {
    setError(null);
    const connector = connectors[0];
    if (!connector) {
      setError("No injected wallet found. Install MetaMask or Rabby and refresh.");
      return;
    }
    try {
      await connectAsync({ connector });
    } catch (e) {
      setError(formatError(e));
    }
  }, [connectAsync, connectors]);

  const switchToSepolia = useCallback(async () => {
    try {
      await switchChain({ chainId: sepolia.id });
    } catch (e) {
      setError(formatError(e));
    }
  }, [switchChain]);

  const deploy = useCallback(async () => {
    if (!address) return;
    setError(null);
    try {
      setPending("Deploying Blackout to Sepolia…");
      const hash = await deployContract(wagmiConfig, {
        abi: blackoutAbi,
        bytecode: blackoutBytecode,
        args: [CUSDT_ADDRESS, HAZARD_BITS],
        chainId: sepolia.id,
        gas: 3_000_000n,
      });
      const receipt = await waitForTransactionReceipt(wagmiConfig, { hash });
      if (!receipt.contractAddress) throw new Error("Deployment did not return a contract address.");
      rememberGameAddress(receipt.contractAddress);
      const url = new URL(window.location.href);
      url.searchParams.set("game", receipt.contractAddress);
      window.history.replaceState({}, "", url);
      setPending("Deployed. Reloading…");
      window.location.reload();
    } catch (e) {
      setError(formatError(e));
      setPending(null);
    }
  }, [address]);

  const ensurePermit = useCallback(async () => {    if (!permit.data) {
      setPending("Sign once to read your encrypted values…");
      await grantPermit.mutateAsync([GAME_ADDRESS, CUSDT_ADDRESS]);
    }
  }, [grantPermit, permit.data]);

  const refreshBalance = useCallback(async (): Promise<bigint | null> => {
    if (!address || !configured) return null;
    try {
      const handle = await readContract(wagmiConfig, {
        address: CUSDT_ADDRESS,
        abi: cusdtAbi,
        functionName: "confidentialBalanceOf",
        args: [address],
      });
      if (handle === ZERO_HANDLE) {
        setBalance(0n);
        return 0n;
      }
      const clear = await sdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: CUSDT_ADDRESS }]);
      const value = asBigInt(clear[handle]);
      setBalance(value);
      return value;
    } catch {
      // A missing balance handle or an expired permit should not break the game.
      setBalance(null);
      return null;
    }
  }, [address, configured, sdk]);

  const unlock = useCallback(async () => {
    setError(null);
    try {
      await ensurePermit();
      await refreshBalance();
    } catch (e) {
      setError(formatError(e));
    } finally {
      setPending(null);
    }
  }, [ensurePermit, refreshBalance]);

  // Recover the player's active (or last settled) round after a refresh.
  useEffect(() => {
    if (!address || !configured) {
      setRound(null);
      setAudit(null);
      setBalance(null);
      return;
    }
    let cancelled = false;
    const recover = async () => {
      try {
        const active = await readContract(wagmiConfig, {
          address: GAME_ADDRESS,
          abi: blackoutAbi,
          functionName: "activeRoundOf",
          args: [address],
        });

        let roundId = active;
        let stake = 0n;
        const stored = localStorage.getItem(historyKey(address));
        if (stored) {
          try {
            const parsed = JSON.parse(stored) as { id: string; stake: string };
            stake = BigInt(parsed.stake ?? "0");
            if (roundId === 0n) {
              if (!permit.data) return;
              roundId = BigInt(parsed.id);
            }
          } catch {
            // Ignore a malformed history entry.
          }
        } else if (roundId === 0n) {
          return;
        }

        const info = await readContract(wagmiConfig, {
          address: GAME_ADDRESS,
          abi: blackoutAbi,
          functionName: "getRound",
          args: [roundId],
        });
        if (cancelled || info[0].toLowerCase() !== address.toLowerCase()) return;

        const revealed = revealList(info[4]);
        if (info[6]) {
          setRound({ id: roundId, stake, reveals: Number(info[5]), revealed, phase: "playing", payout: null });
          return;
        }

        // Settled round: decrypt the outcome and the payout for display.
        const [hitClear, payoutClear] = await Promise.all([
          sdk.decryption.decryptValues([{ encryptedValue: info[3], contractAddress: GAME_ADDRESS }]),
          sdk.decryption.decryptValues([{ encryptedValue: info[2], contractAddress: GAME_ADDRESS }]),
        ]);
        if (cancelled) return;
        const hit = asBool(hitClear[info[3]]);
        const payout = asBigInt(payoutClear[info[2]]);
        setRound({ id: roundId, stake, reveals: Number(info[5]), revealed, phase: hit ? "busted" : "cashed", payout: hit ? 0n : payout });
      } catch {
        // Wallet not ready or no permit yet: stay idle.
      }
    };
    void recover();
    return () => {
      cancelled = true;
    };
  }, [address, configured, permit.data, sdk]);

  const faucet = useCallback(async () => {
    if (!address) return;
    setError(null);
    setPending("Minting test USDT…");
    try {
      await ensurePermit();
      let hash = await writeContract(wagmiConfig, {
        address: USDT_MOCK_ADDRESS,
        abi: erc20Abi,
        functionName: "mint",
        args: [address, FAUCET_AMOUNT],
        chainId: sepolia.id,
      });
      await waitForTransactionReceipt(wagmiConfig, { hash });

      setPending("Approving the wrapper…");
      hash = await writeContract(wagmiConfig, {
        address: USDT_MOCK_ADDRESS,
        abi: erc20Abi,
        functionName: "approve",
        args: [CUSDT_ADDRESS, FAUCET_AMOUNT],
        chainId: sepolia.id,
      });
      await waitForTransactionReceipt(wagmiConfig, { hash });

      setPending("Wrapping into confidential USDT…");
      hash = await writeContract(wagmiConfig, {
        address: CUSDT_ADDRESS,
        abi: wrapperAbi,
        functionName: "wrap",
        args: [address, FAUCET_AMOUNT],
        chainId: sepolia.id,
      });
      await waitForTransactionReceipt(wagmiConfig, { hash });

      setPending("Refreshing balance…");
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await refreshBalance();
    } catch (e) {
      setError(formatError(e));
    } finally {
      setPending(null);
    }
  }, [address, ensurePermit, refreshBalance]);

  const start = useCallback(
    async (stake: bigint) => {
      if (!address || !configured) return;
      setError(null);
      setAudit(null);
      try {
        await ensurePermit();

        if (stake > 0n) {
          const available = await refreshBalance();
          if (available !== null && available < stake) {
            setError("Not enough cUSDT for this stake. Use the testnet faucet, then try again.");
            return;
          }
          const operator = await readContract(wagmiConfig, {
            address: CUSDT_ADDRESS,
            abi: cusdtAbi,
            functionName: "isOperator",
            args: [address, GAME_ADDRESS],
          });
          if (!operator) {
            setPending("Approving the vault to move your stake…");
            const approveHash = await writeContract(wagmiConfig, {
              address: CUSDT_ADDRESS,
              abi: cusdtAbi,
              functionName: "setOperator",
              args: [GAME_ADDRESS, Number(MAX_UINT48)],
              chainId: sepolia.id,
            });
            await waitForTransactionReceipt(wagmiConfig, { hash: approveHash });
          }
        }

        setPending("Encrypting your stake…");
        const encrypted = await encrypt.mutateAsync({
          values: [{ value: stake, type: "euint64" }],
          contractAddress: GAME_ADDRESS,
          userAddress: address,
        });

        setPending("Sealing the board…");
        const hash = await writeContract(wagmiConfig, {
          address: GAME_ADDRESS,
          abi: blackoutAbi,
          functionName: "startRound",
          args: [encrypted.encryptedValues[0], encrypted.inputProof],
          chainId: sepolia.id,
          gas: 12_000_000n,
        });
        await waitForTransactionReceipt(wagmiConfig, { hash });

        const id = await readContract(wagmiConfig, {
          address: GAME_ADDRESS,
          abi: blackoutAbi,
          functionName: "activeRoundOf",
          args: [address],
        });

        localStorage.setItem(historyKey(address), JSON.stringify({ id: id.toString(), stake: stake.toString() }));
        setRound({ id, stake, reveals: 0, revealed: [], phase: "playing", payout: null });
        await refreshBalance();
      } catch (e) {
        setError(formatError(e));
      } finally {
        setPending(null);
      }
    },
    [address, configured, ensurePermit, encrypt, refreshBalance],
  );

  const settleRound = useCallback(
    async (roundId: bigint) => {
      setPending("Computing the payout on ciphertext…");
      const hash = await writeContract(wagmiConfig, {
        address: GAME_ADDRESS,
        abi: blackoutAbi,
        functionName: "settle",
        chainId: sepolia.id,
        gas: 8_000_000n,
      });
      await waitForTransactionReceipt(wagmiConfig, { hash });

      const result = await readContract(wagmiConfig, {
        address: GAME_ADDRESS,
        abi: blackoutAbi,
        functionName: "getRound",
        args: [roundId],
      });

      const [hitClear, payoutClear] = await Promise.all([
        sdk.decryption.decryptValues([{ encryptedValue: result[3], contractAddress: GAME_ADDRESS }]),
        sdk.decryption.decryptValues([{ encryptedValue: result[2], contractAddress: GAME_ADDRESS }]),
      ]);
      const hit = asBool(hitClear[result[3]]);
      const payout = asBigInt(payoutClear[result[2]]);

      setRound((prev) =>
        prev ? { ...prev, phase: hit ? "busted" : "cashed", payout: hit ? 0n : payout } : prev,
      );
      await refreshBalance();
    },
    [refreshBalance, sdk],
  );

  const pick = useCallback(
    async (cell: number) => {
      if (!address || !round || round.phase !== "playing" || pending) return;
      if (round.revealed.includes(cell)) return;
      setError(null);
      try {
        setPending(`Revealing vault ${String(cell + 1).padStart(2, "0")}…`);
        const hash = await writeContract(wagmiConfig, {
          address: GAME_ADDRESS,
          abi: blackoutAbi,
          functionName: "reveal",
          args: [BigInt(cell)],
          chainId: sepolia.id,
          gas: 4_000_000n,
        });
        await waitForTransactionReceipt(wagmiConfig, { hash });

        const current = await readContract(wagmiConfig, {
          address: GAME_ADDRESS,
          abi: blackoutAbi,
          functionName: "getRound",
          args: [round.id],
        });
        const handles = await readContract(wagmiConfig, {
          address: GAME_ADDRESS,
          abi: blackoutAbi,
          functionName: "boardHandles",
          args: [round.id],
        });
        const hidden = handles[cell];
        const clear = await sdk.decryption.decryptValues([
          { encryptedValue: hidden, contractAddress: GAME_ADDRESS },
          { encryptedValue: current[3], contractAddress: GAME_ADDRESS },
        ]);
        const isMine = asBool(clear[hidden]);

        if (isMine) {
          setRound((prev) =>
            prev ? { ...prev, revealed: [...prev.revealed, cell], reveals: Number(current[5]) } : prev,
          );
          await settleRound(round.id);
        } else {
          setRound((prev) =>
            prev ? { ...prev, revealed: [...prev.revealed, cell], reveals: Number(current[5]) } : prev,
          );
        }
      } catch (e) {
        setError(formatError(e));
      } finally {
        setPending(null);
      }
    },
    [address, pending, round, sdk, settleRound],
  );

  const cashOut = useCallback(async () => {
    if (!round || round.phase !== "playing" || pending) return;
    setError(null);
    try {
      await settleRound(round.id);
    } catch (e) {
      setError(formatError(e));
    } finally {
      setPending(null);
    }
  }, [pending, round, settleRound]);

  const auditBoard = useCallback(async () => {
    if (!round) return;
    try {
      setPending("Decrypting the sealed board…");
      const handles = await readContract(wagmiConfig, {
        address: GAME_ADDRESS,
        abi: blackoutAbi,
        functionName: "boardHandles",
        args: [round.id],
      });
      const clear = await sdk.decryption.decryptValues(
        handles.map((handle) => ({ encryptedValue: handle, contractAddress: GAME_ADDRESS })),
      );
      setAudit(handles.map((handle) => asBool(clear[handle])));
    } catch (e) {
      setError(formatError(e));
    } finally {
      setPending(null);
    }
  }, [round, sdk]);

  const reset = useCallback(() => {
    setRound(null);
    setAudit(null);
    setError(null);
  }, []);

  const disconnectWallet = useCallback(() => {
    disconnect();
    setRound(null);
    setAudit(null);
    setBalance(null);
    setError(null);
  }, [disconnect]);

  return {
    configured,
    address,
    isConnected,
    isConnecting,
    wrongNetwork,
    balance,
    round,
    audit,
    pending,
    error,
    connect,
    disconnect: disconnectWallet,
    switchToSepolia,
    deploy,
    faucet,
    unlock,
    refreshBalance,
    start,
    pick,
    cashOut,
    auditBoard,
    reset,
    setError,
  };
}
