// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IConfidentialERC20} from "./interfaces/IConfidentialERC20.sol";

/// @title Blackout
/// @notice A cash-out game played on a board that nobody can see. Each of the 25 cells hides a mine
///         with probability `1 / 2^hazardBits`; the player reveals cells one by one and may settle at
///         any time for an exponentially growing payout. Hitting a mine permanently zeroes the payout.
///
/// @dev Confidentiality model:
///      - The board is generated from FHEVM encrypted randomness inside `startRound` and written once.
///        The contract never learns the layout, and the player has no ACL access to it while playing.
///      - Every reveal evaluates a ciphertext and returns an encrypted boolean. The result is revealed
///        to the player only (FHE ACL), never to the chain.
///      - `settle` computes the payout homomorphically: it multiplies the encrypted stake by the public
///        multiplier and selects zero if the encrypted `hit` flag is set. The contract therefore pays
///        without ever knowing whether the round was won.
///      - After settlement the board handles are granted to the player so the round can be audited.
contract Blackout is ZamaEthereumConfig {
    /// @notice Number of cells on the board.
    uint256 public constant GRID = 25;

    /// @notice Maximum number of reveals before the round must be settled.
    uint256 public constant MAX_REVEALS = 12;

    /// @notice Basis-point denominator used for multipliers.
    uint64 public constant BPS = 10_000;

    /// @notice House edge retained on top of the fair multiplier (400 bps = 4%).
    uint64 public constant HOUSE_EDGE_BPS = 400;

    /// @notice Minimum accepted hazard shift (p = 1/2).
    uint8 public constant MIN_HAZARD_BITS = 1;

    /// @notice Maximum accepted hazard shift (p = 1/64).
    uint8 public constant MAX_HAZARD_BITS = 6;

    /// @notice Probability of a mine is `1 / hazardBound`.
    uint8 public immutable hazardBound;

    /// @notice Confidential token used for stakes and payouts. `address(0)` means free play.
    IConfidentialERC20 public immutable token;

    struct Round {
        address player;
        euint64 stake;
        euint64 payout;
        ebool hit;
        ebool[GRID] board;
        uint256 revealedMask;
        uint256 reveals;
        bool active;
    }

    /// @notice Total number of rounds ever started.
    uint256 public roundCount;

    /// @notice Round currently open for a player, or 0.
    mapping(address player => uint256 roundId) public activeRoundOf;

    mapping(uint256 roundId => Round) private _rounds;

    event RoundStarted(uint256 indexed roundId, address indexed player, bytes32 boardCommitment, bytes32 stake);
    event CellRevealed(uint256 indexed roundId, address indexed player, uint256 cell, bytes32 hidden);
    event RoundSettled(uint256 indexed roundId, address indexed player, uint256 reveals, bytes32 hit, bytes32 payout);

    error RoundAlreadyActive();
    error NoActiveRound();
    error InvalidCell(uint256 cell);
    error CellAlreadyRevealed(uint256 cell);
    error MaxRevealsReached();
    error NothingRevealed();
    error InvalidHazard(uint8 hazardBits);

    /// @param token_ Confidential token address, or `address(0)` for free play.
    /// @param hazardBits_ Mine probability shift in `[1, 6]`, where `p = 1 / 2^hazardBits_`.
    constructor(address token_, uint8 hazardBits_) {
        if (hazardBits_ < MIN_HAZARD_BITS || hazardBits_ > MAX_HAZARD_BITS) revert InvalidHazard(hazardBits_);
        token = IConfidentialERC20(token_);
        hazardBound = uint8(1 << hazardBits_);
    }

    /// @notice Opens a round, optionally pulling an encrypted stake from the caller.
    /// @dev The caller must have called `setOperator(blackout, until)` on the token when a stake is used.
    /// @param encryptedStake Encrypted stake amount (ignored when the game runs in free-play mode).
    /// @param inputProof ZK proof binding the ciphertext to the caller.
    function startRound(externalEuint64 encryptedStake, bytes calldata inputProof) external returns (uint256 roundId) {
        if (activeRoundOf[msg.sender] != 0) revert RoundAlreadyActive();

        roundId = ++roundCount;
        Round storage round = _rounds[roundId];
        round.player = msg.sender;

        euint64 stake = FHE.fromExternal(encryptedStake, inputProof);
        FHE.allowThis(stake);

        if (address(token) != address(0)) {
            FHE.allowTransient(stake, address(token));
            stake = token.confidentialTransferFrom(msg.sender, address(this), stake);
            FHE.allowThis(stake);
        }

        round.stake = stake;

        bytes32 commitment;
        uint8 bound = hazardBound;
        for (uint256 i = 0; i < GRID; ++i) {
            // randEuint8 is uniform over [0, bound) and bound is a power of two; `< 1` gives p = 1 / bound.
            ebool mine = FHE.lt(FHE.randEuint8(bound), uint8(1));
            FHE.allowThis(mine);
            round.board[i] = mine;
            commitment = keccak256(abi.encodePacked(commitment, ebool.unwrap(mine)));
        }

        round.hit = FHE.asEbool(false);
        FHE.allowThis(round.hit);
        round.active = true;
        activeRoundOf[msg.sender] = roundId;

        emit RoundStarted(roundId, msg.sender, commitment, euint64.unwrap(stake));
    }

    /// @notice Reveals a single cell. The result is encrypted and readable only by the caller.
    /// @param cell Board index in `[0, 25)`.
    function reveal(uint256 cell) external {
        uint256 roundId = activeRoundOf[msg.sender];
        if (roundId == 0) revert NoActiveRound();

        Round storage round = _rounds[roundId];
        if (!round.active) revert NoActiveRound();
        if (cell >= GRID) revert InvalidCell(cell);

        uint256 bit = 1 << cell;
        if (round.revealedMask & bit != 0) revert CellAlreadyRevealed(cell);
        if (round.reveals >= MAX_REVEALS) revert MaxRevealsReached();

        ebool hidden = round.board[cell];

        // The player may decrypt this one cell, and the running "dead" flag, and nothing else.
        FHE.allow(hidden, msg.sender);
        round.hit = FHE.or(round.hit, hidden);
        FHE.allowThis(round.hit);
        FHE.allow(round.hit, msg.sender);

        round.revealedMask |= bit;
        ++round.reveals;

        emit CellRevealed(roundId, msg.sender, cell, ebool.unwrap(hidden));
    }

    /// @notice Settles the caller's active round and pays the encrypted payout, if any.
    /// @dev The payout is `stake * multiplier(reveals) / BPS`, forced to zero when the encrypted hit flag is set.
    function settle() external {
        uint256 roundId = activeRoundOf[msg.sender];
        if (roundId == 0) revert NoActiveRound();

        Round storage round = _rounds[roundId];
        if (!round.active) revert NoActiveRound();
        if (round.reveals == 0) revert NothingRevealed();

        uint64 multBps = multiplierBps(round.reveals);

        euint64 payout = FHE.mul(round.stake, multBps);
        payout = FHE.div(payout, BPS);
        payout = FHE.select(round.hit, FHE.asEuint64(0), payout);
        round.payout = payout;

        // Effects before interactions.
        round.active = false;
        activeRoundOf[msg.sender] = 0;

        // Post-round audit: the player (and only the player) can now decrypt the full board.
        for (uint256 i = 0; i < GRID; ++i) {
            FHE.allow(round.board[i], msg.sender);
        }
        FHE.allow(round.stake, msg.sender);
        FHE.allow(round.hit, msg.sender);
        FHE.allow(payout, msg.sender);
        FHE.allowThis(payout);

        if (address(token) != address(0)) {
            FHE.allowTransient(payout, address(token));
            token.confidentialTransfer(msg.sender, payout);
        }

        emit RoundSettled(roundId, msg.sender, round.reveals, ebool.unwrap(round.hit), euint64.unwrap(payout));
    }

    /// @notice Payout multiplier in basis points for `reveals` safe reveals.
    /// @dev Fair value is `(1 / (1 - p))^reveals` with `p = 1 / hazardBound`; the house edge is applied once.
    function multiplierBps(uint256 reveals) public view returns (uint64) {
        if (reveals == 0 || reveals > MAX_REVEALS) revert MaxRevealsReached();

        uint64 multiplier = BPS - HOUSE_EDGE_BPS;
        uint256 denominator = uint256(hazardBound) - 1;
        for (uint256 i = 0; i < reveals; ++i) {
            multiplier = uint64((uint256(multiplier) * hazardBound) / denominator);
        }
        return multiplier;
    }

    /// @notice Returns the public state of a round. Encrypted fields are returned as ciphertext handles.
    function getRound(
        uint256 roundId
    )
        external
        view
        returns (
            address player,
            bytes32 stake,
            bytes32 payout,
            bytes32 hit,
            uint256 revealedMask,
            uint256 reveals,
            bool active
        )
    {
        Round storage round = _rounds[roundId];
        return (
            round.player,
            euint64.unwrap(round.stake),
            euint64.unwrap(round.payout),
            ebool.unwrap(round.hit),
            round.revealedMask,
            round.reveals,
            round.active
        );
    }

    /// @notice Returns the 25 encrypted board handles of a round.
    function boardHandles(uint256 roundId) external view returns (bytes32[GRID] memory handles) {
        Round storage round = _rounds[roundId];
        for (uint256 i = 0; i < GRID; ++i) {
            handles[i] = ebool.unwrap(round.board[i]);
        }
    }
}
