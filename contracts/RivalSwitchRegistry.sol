// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Issues campaign-bound eligibility vouchers and prevents reuse across wallets.
contract RivalSwitchRegistry {
    struct Voucher {
        bytes32 campaignId;
        address recipient;
        bytes32 nullifier;
        uint64 expiresAt;
        bool issued;
    }

    address public immutable issuer;
    uint256 private nonce;
    mapping(bytes32 => Voucher) public vouchers;
    mapping(bytes32 => mapping(bytes32 => bool)) public usedNullifiers;
    mapping(address => bool) public authorizedCheckout;

    error Unauthorized();
    error InvalidVoucher();
    error InvalidRecipient();
    error InvalidExpiry();

    event VoucherIssued(bytes32 indexed uid, bytes32 indexed campaignId, address indexed recipient, bytes32 nullifier, uint64 expiresAt);
    event VoucherConsumed(bytes32 indexed uid, bytes32 indexed campaignId, bytes32 indexed nullifier);
    event CheckoutAuthorizationChanged(address indexed checkout, bool authorized);

    constructor(address issuer_) {
        if (issuer_ == address(0)) revert Unauthorized();
        issuer = issuer_;
    }

    function setAuthorizedCheckout(address checkout, bool authorized) external {
        if (msg.sender != issuer) revert Unauthorized();
        if (checkout == address(0)) revert Unauthorized();
        authorizedCheckout[checkout] = authorized;
        emit CheckoutAuthorizationChanged(checkout, authorized);
    }

    function issue(bytes32 campaignId, address recipient, bytes32 nullifier, uint64 expiresAt) external returns (bytes32) {
        if (msg.sender != issuer) revert Unauthorized();
        return _issue(campaignId, recipient, nullifier, expiresAt);
    }

    function _issue(bytes32 campaignId, address recipient, bytes32 nullifier, uint64 expiresAt) internal virtual returns (bytes32 uid) {
        if (campaignId == bytes32(0) || nullifier == bytes32(0)) revert InvalidVoucher();
        if (recipient == address(0)) revert InvalidRecipient();
        if (expiresAt <= block.timestamp) revert InvalidExpiry();
        uid = keccak256(abi.encode(block.chainid, address(this), campaignId, recipient, nullifier, ++nonce));
        vouchers[uid] = Voucher(campaignId, recipient, nullifier, expiresAt, true);
        emit VoucherIssued(uid, campaignId, recipient, nullifier, expiresAt);
    }

    function isEligible(bytes32 uid, address recipient, bytes32 campaignId) public view virtual returns (bool) {
        Voucher memory voucher = vouchers[uid];
        return voucher.issued
            && voucher.recipient == recipient
            && voucher.campaignId == campaignId
            && block.timestamp < voucher.expiresAt
            && !usedNullifiers[campaignId][voucher.nullifier];
    }

    function consume(bytes32 uid, address recipient, bytes32 campaignId) external {
        if (!authorizedCheckout[msg.sender]) revert Unauthorized();
        if (!isEligible(uid, recipient, campaignId)) revert InvalidVoucher();
        bytes32 nullifier = vouchers[uid].nullifier;
        usedNullifiers[campaignId][nullifier] = true;
        emit VoucherConsumed(uid, campaignId, nullifier);
    }
}
