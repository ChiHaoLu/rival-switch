// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {RivalSwitchRegistry} from "../contracts/RivalSwitchRegistry.sol";
import {ImFoodieCheckout} from "../contracts/ImFoodieCheckout.sol";
import {MockUSDC} from "../contracts/MockUSDC.sol";

interface Vm {
    function prank(address sender) external;
    function warp(uint256 timestamp) external;
    function expectRevert() external;
}

contract RivalSwitchTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    bytes32 private constant CAMPAIGN = keccak256("imfoodie-uber-one-switch-v1");
    address private constant BUYER = address(0xB0B);
    address private constant SECOND_BUYER = address(0xCAFE);
    address private constant MERCHANT = address(0xBEEF);
    uint256 private constant OFFER = 100_000; // 0.1 token with six decimals

    RivalSwitchRegistry private registry;
    MockUSDC private token;
    ImFoodieCheckout private checkout;

    function setUp() public {
        registry = new RivalSwitchRegistry(address(this));
        token = new MockUSDC();
        checkout = new ImFoodieCheckout(address(registry), address(token), MERCHANT, CAMPAIGN, 150_000, OFFER);
        registry.setAuthorizedCheckout(address(checkout), true);
        vm.prank(BUYER);
        token.faucet();
        vm.prank(SECOND_BUYER);
        token.faucet();
    }

    function testDiscountPurchaseIsAtomicAndOneTime() public {
        bytes32 uid = registry.issue(CAMPAIGN, BUYER, keccak256("account-1"), uint64(block.timestamp + 1 days));
        vm.prank(BUYER);
        token.approve(address(checkout), OFFER);
        vm.prank(BUYER);
        checkout.buyWithOffer(uid);

        require(token.balanceOf(MERCHANT) == OFFER, "merchant did not receive offer price");
        require(!registry.isEligible(uid, BUYER, CAMPAIGN), "voucher remained usable");

        vm.prank(BUYER);
        vm.expectRevert();
        checkout.buyWithOffer(uid);
    }

    function testPaymentFailureKeepsVoucherValid() public {
        bytes32 uid = registry.issue(CAMPAIGN, BUYER, keccak256("account-2"), uint64(block.timestamp + 1 days));
        vm.prank(BUYER);
        vm.expectRevert();
        checkout.buyWithOffer(uid);
        require(registry.isEligible(uid, BUYER, CAMPAIGN), "failed payment consumed voucher");
    }

    function testVoucherCannotBeUsedByAnotherWallet() public {
        bytes32 uid = registry.issue(CAMPAIGN, BUYER, keccak256("account-3"), uint64(block.timestamp + 1 days));
        vm.prank(SECOND_BUYER);
        token.approve(address(checkout), OFFER);
        vm.prank(SECOND_BUYER);
        vm.expectRevert();
        checkout.buyWithOffer(uid);
    }

    function testSecondVoucherForSameAccountCannotBeUsed() public {
        bytes32 nullifier = keccak256("account-4");
        bytes32 first = registry.issue(CAMPAIGN, BUYER, nullifier, uint64(block.timestamp + 1 days));
        bytes32 second = registry.issue(CAMPAIGN, SECOND_BUYER, nullifier, uint64(block.timestamp + 1 days));
        vm.prank(BUYER);
        token.approve(address(checkout), OFFER);
        vm.prank(BUYER);
        checkout.buyWithOffer(first);
        require(!registry.isEligible(second, SECOND_BUYER, CAMPAIGN), "same account got second use");
    }

    function testExpiredVoucherIsRejected() public {
        bytes32 uid = registry.issue(CAMPAIGN, BUYER, keccak256("account-5"), uint64(block.timestamp + 1 hours));
        vm.warp(block.timestamp + 1 hours);
        require(!registry.isEligible(uid, BUYER, CAMPAIGN), "expired voucher remained valid");
    }
}
