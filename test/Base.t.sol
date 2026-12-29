// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {RivalSwitchRegistry} from "../contracts/RivalSwitchRegistry.sol";
import {ImFoodieCheckout} from "../contracts/ImFoodieCheckout.sol";
import {MockUSDC} from "../contracts/MockUSDC.sol";

interface Vm {
    function addr(uint256 key) external returns (address);
    function chainId(uint256 id) external;
    function expectRevert(bytes calldata data) external;
    function prank(address sender) external;
    function sign(uint256 key, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function warp(uint256 timestamp) external;
}

abstract contract Base {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    bytes32 internal constant CAMPAIGN = keccak256("campaign");
    bytes32 internal constant NULLIFIER = keccak256("nullifier");
    address internal constant MERCHANT = address(0xBEEF);
    uint256 internal constant REGULAR = 150_000;
    uint256 internal constant OFFER = 100_000; // 0.1 token with six decimals
    uint256 internal constant ISSUER_KEY = 0xA11CE;
    uint256 internal constant BUYER_KEY = 0xB0B;

    address internal issuer;
    address internal buyer;
    RivalSwitchRegistry internal registry;
    MockUSDC internal token;
    ImFoodieCheckout internal checkout;

    function setUpContracts(RivalSwitchRegistry registry_) internal {
        registry = registry_;
        buyer = vm.addr(BUYER_KEY);
        token = new MockUSDC();
        checkout = new ImFoodieCheckout(address(registry), address(token), MERCHANT, REGULAR);
        vm.prank(issuer);
        registry.setAuthorizedCheckout(address(checkout), true);
        vm.prank(MERCHANT);
        checkout.setOffer(CAMPAIGN, OFFER);
        vm.prank(buyer);
        token.faucet();
    }

    function voucherFor(address recipient, bytes32 nullifier)
        internal
        view
        returns (RivalSwitchRegistry.Voucher memory)
    {
        return RivalSwitchRegistry.Voucher({
            campaignId: CAMPAIGN,
            recipient: recipient,
            nullifier: nullifier,
            generation: registry.nullifierGeneration(CAMPAIGN, nullifier),
            expiresAt: uint64(block.timestamp + 1 hours)
        });
    }

    function signWith(uint256 key, RivalSwitchRegistry.Voucher memory voucher) internal returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, registry.hashVoucher(voucher));
        return abi.encodePacked(r, s, v);
    }

    function approve(address owner, uint256 amount) internal {
        vm.prank(owner);
        token.approve(address(checkout), amount);
    }

    function requireStatus(
        RivalSwitchRegistry.Voucher memory voucher,
        bytes memory signature,
        RivalSwitchRegistry.Status expected
    ) internal view {
        require(registry.voucherStatus(voucher, signature) == expected, "unexpected voucher status");
    }

    function invalid(RivalSwitchRegistry.Status status) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(RivalSwitchRegistry.InvalidVoucher.selector, status);
    }
}
