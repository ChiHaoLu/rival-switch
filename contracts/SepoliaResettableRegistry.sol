// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {RivalSwitchRegistry} from "./RivalSwitchRegistry.sol";

/// @notice Issuer-only registry with explicit admin resets for Sepolia demos.
contract SepoliaResettableRegistry is RivalSwitchRegistry {
    mapping(bytes32 => mapping(bytes32 => uint256)) public nullifierGeneration;
    mapping(bytes32 => uint256) public voucherGeneration;

    error SepoliaOnly();

    event DemoReset(bytes32 indexed campaignId, bytes32 indexed nullifier, uint256 generation);

    constructor(address issuer_) RivalSwitchRegistry(issuer_) {
        if (block.chainid != 11155111) revert SepoliaOnly();
    }

    /// @dev History remains on-chain. A new generation permanently invalidates
    /// every earlier voucher for this campaign/nullifier, including duplicates.
    function resetForDemo(bytes32 campaignId, bytes32 nullifier) external {
        if (msg.sender != issuer) revert Unauthorized();
        if (block.chainid != 11155111) revert SepoliaOnly();
        if (campaignId == bytes32(0) || nullifier == bytes32(0)) revert InvalidVoucher();
        uint256 generation = ++nullifierGeneration[campaignId][nullifier];
        delete usedNullifiers[campaignId][nullifier];
        emit DemoReset(campaignId, nullifier, generation);
    }

    function isReset(bytes32 uid) public view returns (bool) {
        Voucher memory voucher = vouchers[uid];
        return voucher.issued && voucherGeneration[uid] != nullifierGeneration[voucher.campaignId][voucher.nullifier];
    }

    function isEligible(bytes32 uid, address recipient, bytes32 campaignId) public view override returns (bool) {
        return !isReset(uid) && super.isEligible(uid, recipient, campaignId);
    }

    function _issue(bytes32 campaignId, address recipient, bytes32 nullifier, uint64 expiresAt)
        internal override returns (bytes32 uid)
    {
        uid = super._issue(campaignId, recipient, nullifier, expiresAt);
        voucherGeneration[uid] = nullifierGeneration[campaignId][nullifier];
    }
}
