// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";

/// @title IConfidentialERC20
/// @notice Minimal ERC-7984 surface used by Blackout. Kept local so the game can integrate with any
///         confidential token (cUSDT on Sepolia, or the local mock) without pinning an OpenZeppelin version.
interface IConfidentialERC20 {
    /// @notice Moves `amount` from `from` to `to`. The caller must be an operator of `from` and hold
    ///         an FHE ACL allowance on `amount`.
    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64);

    /// @notice Moves `amount` from the caller to `to`. The caller must hold an FHE ACL allowance on `amount`.
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);

    /// @notice Returns the encrypted balance handle of `account`.
    function confidentialBalanceOf(address account) external view returns (euint64);
}
