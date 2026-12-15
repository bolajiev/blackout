// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title MockConfidentialToken
/// @notice Minimal ERC-7984-style token used by the Blackout test-suite. It mirrors the behaviour that
///         matters for the game: operator approvals, encrypted balances, and transfers clamped to the
///         available balance. It is not audited and must never be deployed to a production network.
contract MockConfidentialToken is ZamaEthereumConfig {
    string public constant name = "Confidential USD (mock)";
    string public constant symbol = "cUSDT";
    uint8 public constant decimals = 6;

    mapping(address account => euint64) private _balances;
    mapping(address holder => mapping(address spender => uint48)) private _operators;

    function mint(address to, uint64 amount) external {
        euint64 minted = FHE.asEuint64(amount);
        euint64 balance = FHE.add(_balances[to], minted);
        _balances[to] = balance;
        FHE.allowThis(balance);
        FHE.allow(balance, to);
    }

    function setOperator(address operator, uint48 until) external {
        _operators[msg.sender][operator] = until;
    }

    function isOperator(address holder, address spender) public view returns (bool) {
        return holder == spender || block.timestamp <= _operators[holder][spender];
    }

    function confidentialBalanceOf(address account) external view returns (euint64) {
        return _balances[account];
    }

    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64) {
        require(isOperator(from, msg.sender), "MockConfidentialToken: unauthorized spender");
        return _move(from, to, amount);
    }

    function confidentialTransfer(address to, euint64 amount) external returns (euint64) {
        return _move(msg.sender, to, amount);
    }

    function _move(address from, address to, euint64 amount) internal returns (euint64 transferred) {
        require(to != address(0), "MockConfidentialToken: zero receiver");

        euint64 fromBalance = _balances[from];
        ebool enough = FHE.le(amount, fromBalance);
        transferred = FHE.select(enough, amount, fromBalance);

        euint64 nextFrom = FHE.sub(fromBalance, transferred);
        euint64 nextTo = FHE.add(_balances[to], transferred);

        _balances[from] = nextFrom;
        _balances[to] = nextTo;

        FHE.allowThis(nextFrom);
        FHE.allow(nextFrom, from);
        FHE.allowThis(nextTo);
        FHE.allow(nextTo, to);
        FHE.allow(transferred, from);
        FHE.allow(transferred, to);
    }
}
