// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SepoliaResettableRegistry} from "../contracts/SepoliaResettableRegistry.sol";
import {ImFoodieCheckout} from "../contracts/ImFoodieCheckout.sol";
import {MockUSDC} from "../contracts/MockUSDC.sol";

interface VmReset {
    function chainId(uint256 id) external;
    function prank(address sender) external;
    function expectRevert() external;
}

contract SepoliaResettableRegistryTest {
    VmReset private constant vm = VmReset(address(uint160(uint256(keccak256("hevm cheat code")))));
    bytes32 private constant CAMPAIGN = keccak256("campaign");
    bytes32 private constant NULLIFIER = keccak256("wallet-nullifier");
    address private constant BUYER = address(0xB0B);
    address private constant MERCHANT = address(0xBEEF);
    SepoliaResettableRegistry private registry;
    MockUSDC private token;
    ImFoodieCheckout private checkout;

    function setUp() public {
        vm.chainId(11155111);
        registry = new SepoliaResettableRegistry(address(this));
        token = new MockUSDC();
        checkout = new ImFoodieCheckout(address(registry), address(token), MERCHANT, CAMPAIGN, 150_000, 100_000);
        registry.setAuthorizedCheckout(address(checkout), true);
        vm.prank(BUYER);
        token.faucet();
    }

    function issue() private returns (bytes32) {
        return registry.issue(CAMPAIGN, BUYER, NULLIFIER, uint64(block.timestamp + 1 hours));
    }

    function purchase(bytes32 uid) private {
        vm.prank(BUYER);
        token.approve(address(checkout), 100_000);
        vm.prank(BUYER);
        checkout.buyWithOffer(uid);
    }

    function testSameWalletCanCompleteTwoRoundsOnlyAfterAdminReset() public {
        bytes32 first = issue();
        bytes32 duplicate = issue();
        purchase(first);
        require(registry.usedNullifiers(CAMPAIGN, NULLIFIER), "not consumed");

        registry.resetForDemo(CAMPAIGN, NULLIFIER);
        require(!registry.usedNullifiers(CAMPAIGN, NULLIFIER), "consumption not reset");
        require(registry.isReset(first) && registry.isReset(duplicate), "old vouchers not reset");
        require(!registry.isEligible(first, BUYER, CAMPAIGN), "old consumed voucher revived");
        require(!registry.isEligible(duplicate, BUYER, CAMPAIGN), "old duplicate revived");

        vm.prank(BUYER);
        vm.expectRevert();
        checkout.buyWithOffer(duplicate);

        bytes32 second = issue();
        require(registry.isEligible(second, BUYER, CAMPAIGN), "new voucher rejected");
        purchase(second);
        require(token.balanceOf(MERCHANT) == 200_000, "two purchases not completed");
        require(!registry.isEligible(second, BUYER, CAMPAIGN), "second voucher reusable");
    }

    function testResetAlsoInvalidatesUnconsumedVouchersPermanently() public {
        bytes32 first = issue();
        registry.resetForDemo(CAMPAIGN, NULLIFIER);
        bytes32 second = issue();
        registry.resetForDemo(CAMPAIGN, NULLIFIER);
        bytes32 third = issue();
        require(!registry.isEligible(first, BUYER, CAMPAIGN), "first revived");
        require(!registry.isEligible(second, BUYER, CAMPAIGN), "second revived");
        require(registry.isEligible(third, BUYER, CAMPAIGN), "third invalid");
    }

    function testResetDoesNotAffectOtherCampaignsOrWalletNullifiers() public {
        bytes32 otherCampaign = keccak256("other-campaign");
        bytes32 otherNullifier = keccak256("other-wallet");
        bytes32 a = registry.issue(otherCampaign, BUYER, NULLIFIER, uint64(block.timestamp + 1 hours));
        bytes32 b = registry.issue(CAMPAIGN, BUYER, otherNullifier, uint64(block.timestamp + 1 hours));
        registry.resetForDemo(CAMPAIGN, NULLIFIER);
        require(registry.isEligible(a, BUYER, otherCampaign), "other campaign affected");
        require(registry.isEligible(b, BUYER, CAMPAIGN), "other nullifier affected");
    }

    function testOnlyIssuerCanResetOrIssue() public {
        vm.prank(BUYER);
        vm.expectRevert();
        registry.resetForDemo(CAMPAIGN, NULLIFIER);
        vm.prank(BUYER);
        vm.expectRevert();
        registry.issue(CAMPAIGN, BUYER, NULLIFIER, uint64(block.timestamp + 1 hours));
    }

    function testCannotDeployOrResetOutsideSepolia() public {
        vm.chainId(1);
        vm.expectRevert();
        new SepoliaResettableRegistry(address(this));
        vm.expectRevert();
        registry.resetForDemo(CAMPAIGN, NULLIFIER);
    }

    function testZeroCampaignAndNullifierRejected() public {
        vm.expectRevert();
        registry.resetForDemo(bytes32(0), NULLIFIER);
        vm.expectRevert();
        registry.resetForDemo(CAMPAIGN, bytes32(0));
    }
}
