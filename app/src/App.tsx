import { useMemo, useState } from "react";
import { CUSDT_ADDRESS, EXPLORER, GAME_ADDRESS, STAKE_OPTIONS } from "./config";
import { useBlackout } from "./useBlackout";

const BPS = 10_000n;
const HOUSE_EDGE = 400n;
const HAZARD_BOUND = 4;

function multiplierBps(reveals: number): bigint {
  if (reveals <= 0) return BPS;
  let multiplier = BigInt(BPS - HOUSE_EDGE);
  for (let i = 0; i < reveals; i++) {
    multiplier = (multiplier * BigInt(HAZARD_BOUND)) / BigInt(HAZARD_BOUND - 1);
  }
  return multiplier;
}

function formatMultiplier(bps: bigint): string {
  return `${(Number(bps) / 10_000).toFixed(2)}×`;
}

function formatCusdt(value: bigint): string {
  return (Number(value) / 1_000_000).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function short(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function Logo() {
  return (
    <svg className="logo" viewBox="0 0 32 32" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M9 22V10h3.2l3.8 6.4L19.8 10H23v12h-2.8v-7.3L16.9 20h-1.8l-3.3-5.3V22H9Z" fill="currentColor" />
    </svg>
  );
}

function ShareLink({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="link"
      onClick={async () => {
        const url = `${window.location.origin}${window.location.pathname}?game=${address}`;
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1800);
        } catch {
          window.prompt("Copy this game link", url);
        }
      }}
    >
      {copied ? "link copied" : "copy game link"}
    </button>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="lock">
      <path
        d="M4.5 7V5.2a3.5 3.5 0 0 1 7 0V7M3.5 7h9v6.5h-9V7Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StakePanel({
  balance,
  stake,
  setStake,
  onStart,
  onFaucet,
  onUnlock,
  pending,
  connected,
  roundActive,
  wrongNetwork,
}: {
  balance: bigint | null;
  stake: bigint;
  setStake: (value: bigint) => void;
  onStart: () => void;
  onFaucet: () => void;
  onUnlock: () => void;
  pending: string | null;
  connected: boolean;
  roundActive: boolean;
  wrongNetwork: boolean;
}) {
  const insufficient = stake > 0n && balance !== null && balance < stake;

  return (
    <aside className="panel stake-panel">
      <div className="panel-head">
        <span className="panel-title">Your stake</span>
        {connected && balance === null ? (
          <button className="link inline" onClick={onUnlock} disabled={Boolean(pending)}>
            reveal balance
          </button>
        ) : (
          <span className="mono muted">{balance === null ? "—" : `${formatCusdt(balance)} cUSDT`}</span>
        )}
      </div>

      <div className="stake-options">
        {STAKE_OPTIONS.map((option) => (
          <button
            key={option.label}
            className={`stake-option ${stake === option.value ? "selected" : ""}`}
            onClick={() => setStake(option.value)}
            disabled={Boolean(pending) || roundActive}
          >
            <span>{option.label}</span>
          </button>
        ))}
      </div>

      <button
        className="btn primary wide"
        onClick={onStart}
        disabled={!connected || Boolean(pending) || roundActive || insufficient}
      >
        {wrongNetwork
          ? "Switch to Sepolia"
          : roundActive
            ? "Round in progress"
            : stake === 0n
              ? "Enter free play"
              : `Enter with ${formatCusdt(stake)} cUSDT`}
      </button>

      {insufficient && <p className="hint warn">Not enough cUSDT. Use the testnet faucet below.</p>}

      <button className="link" onClick={onFaucet} disabled={!connected || Boolean(pending)}>
        Get 100 test cUSDT
      </button>

      <p className="hint">
        One signature lets the app decrypt <em>your</em> values. It never authorises spending.
      </p>
    </aside>
  );
}

function Tile({
  index,
  revealed,
  mine,
  audited,
  disabled,
  pending,
  onPick,
}: {
  index: number;
  revealed: boolean;
  mine: boolean | null;
  audited: boolean | null;
  disabled: boolean;
  pending: boolean;
  onPick: () => void;
}) {
  const state = audited === true ? "audit-mine" : mine === true ? "mine" : revealed ? "safe" : "sealed";
  return (
    <button
      className={`tile ${state} ${pending ? "pending" : ""}`}
      onClick={onPick}
      disabled={disabled}
      aria-label={`Vault ${index + 1}`}
    >
      <span className="tile-corner mono">{String(index + 1).padStart(2, "0")}</span>
      <span className="tile-glyph">{state === "safe" ? "✓" : state === "mine" || state === "audit-mine" ? "✕" : <LockIcon />}</span>
      <span className="tile-shine" />
    </button>
  );
}

function Ladder({ reveals }: { reveals: number }) {
  const rows = useMemo(() => Array.from({ length: 12 }, (_, i) => i + 1), []);
  return (
    <div className="ladder">
      {rows.map((step) => {
        const active = step === reveals;
        const reached = step <= reveals;
        return (
          <div key={step} className={`ladder-row ${active ? "active" : ""} ${reached ? "reached" : ""}`}>
            <span className="mono tiny">{step} safe</span>
            <span className="mono">{formatMultiplier(multiplierBps(step))}</span>
          </div>
        );
      })}
    </div>
  );
}

export default function App() {
  const game = useBlackout();
  const [stake, setStake] = useState<bigint>(1_000_000n);
  const [showAudit, setShowAudit] = useState(false);

  const round = game.round;
  const inRound = round !== null && round.phase === "playing";
  const finished = round !== null && round.phase !== "playing";
  const reveals = round?.reveals ?? 0;
  const currentMultiplier = multiplierBps(reveals);
  const wager = inRound && round ? round.stake : stake;
  const previewPayout = (wager * currentMultiplier) / BPS;

  const finishedPayout = round?.payout ?? null;

  if (!game.configured) {
    return (
      <div className="app">
        <div className="ambient" aria-hidden="true" />
        <header className="topbar">
          <div className="brand">
            <Logo />
            <span>BLACKOUT</span>
            <span className="brand-tag">confidential cash-out</span>
          </div>
          <div className="topbar-right">
            <span className="chip net">
              <span className="dot" /> SEPOLIA
            </span>
            {game.address ? (
              <button className="chip wallet" onClick={() => game.disconnect()} title="Disconnect">
                {short(game.address)}
              </button>
            ) : (
              <button className="btn primary" onClick={game.connect} disabled={game.isConnecting}>
                {game.isConnecting ? "Connecting…" : "Connect wallet"}
              </button>
            )}
          </div>
        </header>

        <main className="setup">
          <div className="eyebrow">Zama Developer Program · Season 5</div>
          <h1>Deploy the vault.</h1>
          <p className="setup-lede">
            This build has no game address baked in yet. Connect a Sepolia wallet and deploy Blackout in one
            transaction. The contract has no owner and no admin — the deployer gets no special powers.
          </p>

          {game.error && (
            <div className="banner error">
              <span>{game.error}</span>
              <button onClick={() => game.setError(null)}>dismiss</button>
            </div>
          )}

          <div className="setup-card">
            <div className="setup-row">
              <span className="panel-title">Contract</span>
              <span className="mono muted">Blackout · 5×5 · 25% hazard</span>
            </div>
            <div className="setup-row">
              <span className="panel-title">Stake token</span>
              <span className="mono muted">{short(CUSDT_ADDRESS)} cUSDT</span>
            </div>
            <div className="setup-row">
              <span className="panel-title">Estimated gas</span>
              <span className="mono muted">~1.4M gas · Sepolia ETH only</span>
            </div>

            {!game.isConnected ? (
              <button className="btn primary wide" onClick={game.connect} disabled={game.isConnecting}>
                {game.isConnecting ? "Connecting…" : "Connect wallet to deploy"}
              </button>
            ) : game.wrongNetwork ? (
              <button className="btn primary wide" onClick={game.switchToSepolia}>
                Switch to Sepolia
              </button>
            ) : (
              <button className="btn primary wide" onClick={game.deploy} disabled={Boolean(game.pending)}>
                {game.pending ?? "Deploy Blackout"}
              </button>
            )}

            {game.pending && (
              <div className="working inline-working">
                <span className="spinner" />
                <span>{game.pending}</span>
              </div>
            )}

            <p className="hint">
              Already have a game? Open a link with <code>?game=0x…</code> to play an existing deployment.
            </p>
          </div>

          <p className="muted setup-foot">
            Blackout is a confidential cash-out game built on the Zama Protocol. The board is generated from FHE
            randomness and stays encrypted for the entire round.
          </p>
        </main>
      </div>
    );
  }

  return (
    <div className="app">
      <div className="ambient" aria-hidden="true" />

      <header className="topbar">
        <div className="brand">
          <Logo />
          <span>BLACKOUT</span>
          <span className="brand-tag">confidential cash-out</span>
        </div>
        <div className="topbar-right">
          <a className="chip net" href={`${EXPLORER}/address/${GAME_ADDRESS}`} target="_blank" rel="noreferrer">
            <span className="dot" /> SEPOLIA
          </a>
          {game.address ? (
            <button className="chip wallet" onClick={() => game.disconnect()} title="Disconnect">
              {short(game.address)}
            </button>
          ) : (
            <button className="btn primary" onClick={game.connect} disabled={game.isConnecting}>
              {game.isConnecting ? "Connecting…" : "Connect wallet"}
            </button>
          )}
        </div>
      </header>

      <section className="hero">
        <div className="eyebrow">Zama Developer Program · Season 5</div>
        <h1>
          The house is <span className="accent">blind</span>.
        </h1>
        <p>
          Twenty-five sealed vaults, each hiding a 25% chance of a mine. The board is generated onchain from
          encrypted randomness, so nobody — not the operator, not the validator, not the server — can see where
          the mines are until <em>you</em> decrypt them after the round.
        </p>
      </section>

      {game.error && (
        <div className="banner error">
          <span>{game.error}</span>
          <button onClick={() => game.setError(null)}>dismiss</button>
        </div>
      )}

      {game.wrongNetwork && (
        <div className="banner warn">
          <span>Your wallet is on a different network. Blackout runs on Ethereum Sepolia.</span>
          <button onClick={game.switchToSepolia}>switch network</button>
        </div>
      )}

      <section className="game">
        <StakePanel
          balance={game.balance}
          stake={stake}
          setStake={setStake}
          onStart={game.wrongNetwork ? game.switchToSepolia : () => game.start(stake)}
          onFaucet={game.faucet}
          onUnlock={game.unlock}
          pending={game.pending}
          connected={game.isConnected}
          roundActive={inRound}
          wrongNetwork={game.wrongNetwork}
        />

        <div className={`board-card ${round?.phase ?? "idle"}`}>
          <div className="board-head">
            <div>
              <span className="panel-title">The vault</span>
              <span className="mono muted block">
                {round ? `ROUND ${round.id.toString().padStart(4, "0")}` : "NO ACTIVE ROUND"}
              </span>
            </div>
            <div className="board-stats">
              <div>
                <span className="mono tiny muted">REVEALED</span>
                <span className="mono">{reveals}/12</span>
              </div>
              <div>
                <span className="mono tiny muted">MULTIPLIER</span>
                <span className="mono accent">{formatMultiplier(currentMultiplier)}</span>
              </div>
              <div>
                <span className="mono tiny muted">CASH OUT</span>
                <span className="mono">
                  {inRound ? (round.stake === 0n ? `${formatMultiplier(currentMultiplier)}` : `${formatCusdt(previewPayout)}`) : "—"}
                </span>
              </div>
            </div>
          </div>

          <div className="board">
            {Array.from({ length: 25 }, (_, index) => {
              const revealed = round?.revealed.includes(index) ?? false;
              const isMine = round?.phase === "busted" && index === round.revealed[round.revealed.length - 1];
              return (
                <Tile
                  key={index}
                  index={index}
                  revealed={revealed}
                  mine={isMine ? true : revealed ? false : null}
                  audited={showAudit && game.audit ? game.audit[index] : null}
                  disabled={!inRound || Boolean(game.pending)}
                  pending={Boolean(game.pending) && inRound}
                  onPick={() => game.pick(index)}
                />
              );
            })}
          </div>

          <div className="board-foot">
            {!game.isConnected && <span className="hint">Connect a wallet on Sepolia to play.</span>}
            {game.isConnected && !round && <span className="hint">Choose a stake, then open a round.</span>}
            {inRound && (
              <button className="btn cashout" onClick={game.cashOut} disabled={Boolean(game.pending) || reveals === 0}>
                {round.stake === 0n
                  ? `Bank ${formatMultiplier(currentMultiplier)}`
                  : `Cash out ${formatCusdt(previewPayout)} cUSDT`}
              </button>
            )}
            {finished && (
              <div className="result-row">
                <div className={`verdict ${round.phase}`}>
                  {round.phase === "busted" ? "BUSTED" : "CASHED OUT"}
                </div>
                <div className="mono payout">
                  {round.stake === 0n
                    ? round.phase === "cashed"
                      ? `${formatMultiplier(multiplierBps(round.reveals))} banked`
                      : "—"
                    : finishedPayout !== null
                      ? `${formatCusdt(finishedPayout)} cUSDT`
                      : "—"}
                </div>
                {!showAudit && (
                  <button className="btn ghost" onClick={() => { setShowAudit(true); game.auditBoard(); }}>
                    Audit the board
                  </button>
                )}
                <button className="btn ghost" onClick={() => { setShowAudit(false); game.reset(); }}>
                  Play again
                </button>
              </div>
            )}
            {showAudit && game.audit && (
              <span className="hint mono">board decrypted by you · {game.audit.filter(Boolean).length} mines</span>
            )}
          </div>

          {game.pending && (
            <div className="working">
              <span className="spinner" />
              <span>{game.pending}</span>
            </div>
          )}
        </div>

        <aside className="panel side-panel">
          <div className="panel-head">
            <span className="panel-title">Payout ladder</span>
            <span className="mono tiny muted">4% house edge</span>
          </div>
          <Ladder reveals={reveals} />

          <div className="divider" />

          <div className="panel-head">
            <span className="panel-title">Why it needs FHE</span>
          </div>
          <ul className="facts">
            <li>
              <strong>Sealed board.</strong> 25 ciphertexts are created inside <code>startRound</code> with FHE
              randomness. No plaintext ever exists onchain.
            </li>
            <li>
              <strong>Blind settlement.</strong> <code>settle()</code> multiplies your encrypted stake and selects
              zero if the encrypted mine flag is set — without learning either value.
            </li>
            <li>
              <strong>You audit it.</strong> After settlement the ACL unlocks the board for your address only.
              Spectators still see ciphertext.
            </li>
          </ul>
          <a className="link" href={`${EXPLORER}/address/${CUSDT_ADDRESS}`} target="_blank" rel="noreferrer">
            cUSDT on Sepolia ↗
          </a>
        </aside>
      </section>

      <footer className="footer">
        <span className="mono tiny">
          BLACKOUT · <a href={`${EXPLORER}/address/${GAME_ADDRESS}`}>{short(GAME_ADDRESS)}</a> · built on Zama Protocol
        </span>
        <span className="mono tiny muted">
          every tile is a ciphertext · <ShareLink address={GAME_ADDRESS} />
        </span>
      </footer>
    </div>
  );
}
