// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./RivalSwitchRegistry.sol";

/// @notice Local Anvil-only voucher faucet. Never deploy this contract to a public chain.
contract DemoRegistry is RivalSwitchRegistry {
    error LocalOnly();

    constructor(address issuer_) RivalSwitchRegistry(issuer_) {}

    function issueDemo(bytes32 campaignId) external returns (bytes32) {
        if (block.chainid != 31337) revert LocalOnly();
        bytes32 nullifier = keccak256(abi.encode(campaignId, msg.sender));
        return _issue(campaignId, msg.sender, nullifier, uint64(block.timestamp + 1 days));
    }
}
