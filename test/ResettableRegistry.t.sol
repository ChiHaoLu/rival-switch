// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {RivalSwitchRegistry} from "../contracts/RivalSwitchRegistry.sol";
import {ResettableRegistry} from "../contracts/ResettableRegistry.sol";

contract ResettableRegistryTest is Base {
    ResettableRegistry private resettable;

    function setUp() public {
        vm.chainId(11155111);
        issuer = vm.addr(ISSUER_KEY);
        resettable = new ResettableRegistry(issuer);
        setUpContracts(resettable);
        approve(buyer, REGULAR * 10);
    }

    function reset() private {
        vm.prank(issuer);
        resettable.resetForDemo(CAMPAIGN, NULLIFIER);
    }

    function testSameWalletCanBuyAgainOnlyAfterReset() public {
        RivalSwitchRegistry.Voucher memory first = voucherFor(buyer, NULLIFIER);
        bytes memory firstSignature = signWith(ISSUER_KEY, first);
        vm.prank(buyer);
        checkout.buyWithOffer(first, firstSignature, OFFER);

        reset();
        requireStatus(first, firstSignature, RivalSwitchRegistry.Status.Reset);
        vm.prank(buyer);
        vm.expectRevert(invalid(RivalSwitchRegistry.Status.Reset));
        checkout.buyWithOffer(first, firstSignature, OFFER);

        RivalSwitchRegistry.Voucher memory second = voucherFor(buyer, NULLIFIER);
        bytes memory secondSignature = signWith(ISSUER_KEY, second);
        vm.prank(buyer);
        checkout.buyWithOffer(second, secondSignature, OFFER);
        require(token.balanceOf(MERCHANT) == OFFER * 2, "two purchases not completed");
        requireStatus(second, secondSignature, RivalSwitchRegistry.Status.Used);
    }

    function testResetPermanentlyInvalidatesUnusedVouchers() public {
        RivalSwitchRegistry.Voucher memory first = voucherFor(buyer, NULLIFIER);
        bytes memory firstSignature = signWith(ISSUER_KEY, first);
        reset();
        RivalSwitchRegistry.Voucher memory second = voucherFor(buyer, NULLIFIER);
        bytes memory secondSignature = signWith(ISSUER_KEY, second);
        reset();
        RivalSwitchRegistry.Voucher memory third = voucherFor(buyer, NULLIFIER);
        requireStatus(first, firstSignature, RivalSwitchRegistry.Status.Reset);
        requireStatus(second, secondSignature, RivalSwitchRegistry.Status.Reset);
        requireStatus(third, signWith(ISSUER_KEY, third), RivalSwitchRegistry.Status.Valid);
    }

    function testResetDoesNotAffectOtherNullifiers() public {
        RivalSwitchRegistry.Voucher memory other = voucherFor(buyer, keccak256("other"));
        bytes memory signature = signWith(ISSUER_KEY, other);
        reset();
        requireStatus(other, signature, RivalSwitchRegistry.Status.Valid);
    }

    function testOnlyIssuerCanReset() public {
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(RivalSwitchRegistry.Unauthorized.selector));
        resettable.resetForDemo(CAMPAIGN, NULLIFIER);
    }

    function testCannotDeployOrResetOnMainnet() public {
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(ResettableRegistry.TestnetOnly.selector));
        new ResettableRegistry(issuer);
        vm.prank(issuer);
        vm.expectRevert(abi.encodeWithSelector(ResettableRegistry.TestnetOnly.selector));
        resettable.resetForDemo(CAMPAIGN, NULLIFIER);
    }

    function testZeroCampaignAndNullifierRejected() public {
        vm.prank(issuer);
        vm.expectRevert(abi.encodeWithSelector(ResettableRegistry.InvalidReset.selector));
        resettable.resetForDemo(bytes32(0), NULLIFIER);
        vm.prank(issuer);
        vm.expectRevert(abi.encodeWithSelector(ResettableRegistry.InvalidReset.selector));
        resettable.resetForDemo(CAMPAIGN, bytes32(0));
    }
}
