// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {RivalSwitchRegistry} from "./RivalSwitchRegistry.sol";

/// @notice Registry whose issuer can reopen a redeemed voucher for repeated demos.
/// It only deploys and resets on Sepolia or a local Anvil chain.
contract ResettableRegistry is RivalSwitchRegistry {
    error TestnetOnly();
    error InvalidReset();

    event DemoReset(bytes32 indexed campaignId, bytes32 indexed nullifier, uint256 generation);

    constructor(address issuer_) RivalSwitchRegistry(issuer_) {
        _requireTestnet();
    }

    /// @dev History stays on-chain. A new generation permanently invalidates
    /// every voucher signed earlier for this campaign and nullifier.
    function resetForDemo(bytes32 campaignId, bytes32 nullifier) external {
        if (msg.sender != issuer) revert Unauthorized();
        _requireTestnet();
        if (campaignId == bytes32(0) || nullifier == bytes32(0)) revert InvalidReset();
        uint256 generation = ++nullifierGeneration[campaignId][nullifier];
        delete usedNullifiers[campaignId][nullifier];
        emit DemoReset(campaignId, nullifier, generation);
    }

    function _requireTestnet() private view {
        if (block.chainid != 11155111 && block.chainid != 31337) revert TestnetOnly();
    }
}
