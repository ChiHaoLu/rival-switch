// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Verifies issuer-signed vouchers and records which ones were redeemed.
/// Vouchers live off-chain as EIP-712 signatures until checkout, so issuing one
/// costs no gas. Only redemption is written on-chain.
contract RivalSwitchRegistry {
    struct Voucher {
        bytes32 campaignId;
        address recipient;
        bytes32 nullifier;
        uint256 generation;
        uint64 expiresAt;
    }

    enum Status {
        Valid,
        InvalidSignature,
        Expired,
        Used,
        Reset
    }

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 public constant VOUCHER_TYPEHASH = keccak256(
        "Voucher(bytes32 campaignId,address recipient,bytes32 nullifier,uint256 generation,uint64 expiresAt)"
    );
    uint256 private constant MAX_LOW_S = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    address public immutable issuer;
    mapping(bytes32 campaignId => mapping(bytes32 nullifier => bool)) public usedNullifiers;
    /// @dev Always zero here. Test registries bump it to invalidate signed vouchers.
    mapping(bytes32 campaignId => mapping(bytes32 nullifier => uint256)) public nullifierGeneration;
    mapping(address checkout => bool) public authorizedCheckout;

    error Unauthorized();
    error InvalidVoucher(Status status);

    event VoucherRedeemed(bytes32 indexed uid, bytes32 indexed campaignId, address indexed recipient, bytes32 nullifier);
    event CheckoutAuthorizationChanged(address indexed checkout, bool authorized);

    constructor(address issuer_) {
        if (issuer_ == address(0)) revert Unauthorized();
        issuer = issuer_;
    }

    function setAuthorizedCheckout(address checkout, bool authorized) external {
        if (msg.sender != issuer || checkout == address(0)) revert Unauthorized();
        authorizedCheckout[checkout] = authorized;
        emit CheckoutAuthorizationChanged(checkout, authorized);
    }

    /// @dev Computed on every call so a chain fork cannot replay vouchers.
    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("RivalSwitch"), keccak256("1"), block.chainid, address(this))
        );
    }

    /// @notice EIP-712 digest the issuer signs. It also serves as the voucher's ID.
    function hashVoucher(Voucher calldata voucher) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                VOUCHER_TYPEHASH,
                voucher.campaignId,
                voucher.recipient,
                voucher.nullifier,
                voucher.generation,
                voucher.expiresAt
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), structHash));
    }

    function voucherStatus(Voucher calldata voucher, bytes calldata signature) public view returns (Status) {
        if (_recover(hashVoucher(voucher), signature) != issuer) return Status.InvalidSignature;
        if (voucher.generation != nullifierGeneration[voucher.campaignId][voucher.nullifier]) return Status.Reset;
        if (usedNullifiers[voucher.campaignId][voucher.nullifier]) return Status.Used;
        if (block.timestamp >= voucher.expiresAt) return Status.Expired;
        return Status.Valid;
    }

    /// @notice Marks a voucher as used. The checkout must confirm that the payer is the recipient.
    function redeem(Voucher calldata voucher, bytes calldata signature) external returns (bytes32 uid) {
        if (!authorizedCheckout[msg.sender]) revert Unauthorized();
        Status status = voucherStatus(voucher, signature);
        if (status != Status.Valid) revert InvalidVoucher(status);
        usedNullifiers[voucher.campaignId][voucher.nullifier] = true;
        uid = hashVoucher(voucher);
        emit VoucherRedeemed(uid, voucher.campaignId, voucher.recipient, voucher.nullifier);
    }

    /// @dev Returns zero for any malformed signature. The issuer is never zero.
    function _recover(bytes32 digest, bytes calldata signature) private pure returns (address) {
        if (signature.length != 65) return address(0);
        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);
        if (uint256(s) > MAX_LOW_S || (v != 27 && v != 28)) return address(0);
        return ecrecover(digest, v, r, s);
    }
}
