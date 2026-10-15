// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./RivalSwitchRegistry.sol";

/// @notice Sepolia-only test voucher faucet. It does not verify Uber membership.
contract SepoliaDemoRegistry is RivalSwitchRegistry {
    error SepoliaOnly();

    constructor(address issuer_) RivalSwitchRegistry(issuer_) {}

    function issueDemo(bytes32 campaignId) external returns (bytes32) {
        if (block.chainid != 11155111) revert SepoliaOnly();
        bytes32 nullifier = keccak256(abi.encode(campaignId, msg.sender));
        return _issue(campaignId, msg.sender, nullifier, uint64(block.timestamp + 1 days));
    }
}
