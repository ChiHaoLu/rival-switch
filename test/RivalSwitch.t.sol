// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {RivalSwitchRegistry} from "../contracts/RivalSwitchRegistry.sol";
import {ImFoodieCheckout} from "../contracts/ImFoodieCheckout.sol";

contract RivalSwitchTest is Base {
    address private constant STRANGER = address(0xCAFE);

    function setUp() public {
        issuer = vm.addr(ISSUER_KEY);
        setUpContracts(new RivalSwitchRegistry(issuer));
    }

    function testDiscountPurchaseIsAtomicAndOneTime() public {
        RivalSwitchRegistry.Voucher memory voucher = voucherFor(buyer, NULLIFIER);
        bytes memory signature = signWith(ISSUER_KEY, voucher);
        requireStatus(voucher, signature, RivalSwitchRegistry.Status.Valid);
        approve(buyer, REGULAR);

        vm.prank(buyer);
        checkout.buyWithOffer(voucher, signature, OFFER);
        require(token.balanceOf(MERCHANT) == OFFER, "merchant did not receive offer price");
        requireStatus(voucher, signature, RivalSwitchRegistry.Status.Used);

        vm.prank(buyer);
        vm.expectRevert(invalid(RivalSwitchRegistry.Status.Used));
        checkout.buyWithOffer(voucher, signature, OFFER);
    }

    function testPaymentFailureKeepsVoucherValid() public {
        RivalSwitchRegistry.Voucher memory voucher = voucherFor(buyer, NULLIFIER);
        bytes memory signature = signWith(ISSUER_KEY, voucher);
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSignature("InsufficientAllowance()"));
        checkout.buyWithOffer(voucher, signature, OFFER);
        requireStatus(voucher, signature, RivalSwitchRegistry.Status.Valid);
    }

    function testVoucherCannotBeUsedByAnotherWallet() public {
        RivalSwitchRegistry.Voucher memory voucher = voucherFor(buyer, NULLIFIER);
        bytes memory signature = signWith(ISSUER_KEY, voucher);
        vm.prank(STRANGER);
        vm.expectRevert(abi.encodeWithSelector(ImFoodieCheckout.NotRecipient.selector));
        checkout.buyWithOffer(voucher, signature, OFFER);
    }

    function testSameAccountCannotRedeemFromTwoWallets() public {
        RivalSwitchRegistry.Voucher memory first = voucherFor(buyer, NULLIFIER);
        RivalSwitchRegistry.Voucher memory second = voucherFor(STRANGER, NULLIFIER);
        bytes memory firstSignature = signWith(ISSUER_KEY, first);
        bytes memory secondSignature = signWith(ISSUER_KEY, second);
        approve(buyer, OFFER);
        vm.prank(buyer);
        checkout.buyWithOffer(first, firstSignature, OFFER);
        requireStatus(second, secondSignature, RivalSwitchRegistry.Status.Used);
    }

    function testExpiredVoucherIsRejected() public {
        RivalSwitchRegistry.Voucher memory voucher = voucherFor(buyer, NULLIFIER);
        bytes memory signature = signWith(ISSUER_KEY, voucher);
        vm.warp(voucher.expiresAt);
        requireStatus(voucher, signature, RivalSwitchRegistry.Status.Expired);
    }

    function testForgedOrAlteredVouchersAreRejected() public {
        RivalSwitchRegistry.Voucher memory voucher = voucherFor(buyer, NULLIFIER);
        requireStatus(voucher, signWith(BUYER_KEY, voucher), RivalSwitchRegistry.Status.InvalidSignature);
        requireStatus(voucher, "", RivalSwitchRegistry.Status.InvalidSignature);
        requireStatus(voucher, new bytes(65), RivalSwitchRegistry.Status.InvalidSignature);

        bytes memory signature = signWith(ISSUER_KEY, voucher);
        voucher.expiresAt += 1;
        requireStatus(voucher, signature, RivalSwitchRegistry.Status.InvalidSignature);
    }

    function testHighSSignatureIsRejected() public {
        RivalSwitchRegistry.Voucher memory voucher = voucherFor(buyer, NULLIFIER);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ISSUER_KEY, registry.hashVoucher(voucher));
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes memory flipped = abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
        requireStatus(voucher, flipped, RivalSwitchRegistry.Status.InvalidSignature);
    }

    function testSignatureIsBoundToChainAndRegistry() public {
        RivalSwitchRegistry.Voucher memory voucher = voucherFor(buyer, NULLIFIER);
        bytes memory signature = signWith(ISSUER_KEY, voucher);
        RivalSwitchRegistry other = new RivalSwitchRegistry(issuer);
        require(
            other.voucherStatus(voucher, signature) == RivalSwitchRegistry.Status.InvalidSignature, "valid elsewhere"
        );
        vm.chainId(block.chainid + 1);
        requireStatus(voucher, signature, RivalSwitchRegistry.Status.InvalidSignature);
    }

    function testOnlyAuthorizedCheckoutCanRedeem() public {
        RivalSwitchRegistry.Voucher memory voucher = voucherFor(buyer, NULLIFIER);
        bytes memory signature = signWith(ISSUER_KEY, voucher);
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(RivalSwitchRegistry.Unauthorized.selector));
        registry.redeem(voucher, signature);

        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(RivalSwitchRegistry.Unauthorized.selector));
        registry.setAuthorizedCheckout(buyer, true);
    }

    function signPermit(uint256 value) private returns (ImFoodieCheckout.Permit memory) {
        uint256 deadline = block.timestamp + 10 minutes;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                buyer,
                address(checkout),
                value,
                token.nonces(buyer),
                deadline
            )
        );
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(BUYER_KEY, keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash)));
        return ImFoodieCheckout.Permit(deadline, v, r, s);
    }

    function testPermitBuysInOneTransaction() public {
        RivalSwitchRegistry.Voucher memory voucher = voucherFor(buyer, NULLIFIER);
        bytes memory signature = signWith(ISSUER_KEY, voucher);
        ImFoodieCheckout.Permit memory permit = signPermit(OFFER);
        vm.prank(buyer);
        checkout.buyWithOfferAndPermit(voucher, signature, OFFER, permit);
        require(token.balanceOf(MERCHANT) == OFFER, "merchant did not receive offer price");
        require(token.allowance(buyer, address(checkout)) == 0, "allowance left over");
    }

    function testPermitSubmittedByAnotherPartyDoesNotBlockPurchase() public {
        RivalSwitchRegistry.Voucher memory voucher = voucherFor(buyer, NULLIFIER);
        bytes memory signature = signWith(ISSUER_KEY, voucher);
        ImFoodieCheckout.Permit memory permit = signPermit(OFFER);
        vm.prank(STRANGER);
        token.permit(buyer, address(checkout), OFFER, permit.deadline, permit.v, permit.r, permit.s);
        vm.prank(buyer);
        checkout.buyWithOfferAndPermit(voucher, signature, OFFER, permit);
        require(token.balanceOf(MERCHANT) == OFFER, "front-run permit blocked purchase");
    }

    function testInvalidPermitCannotPay() public {
        RivalSwitchRegistry.Voucher memory voucher = voucherFor(buyer, NULLIFIER);
        bytes memory signature = signWith(ISSUER_KEY, voucher);
        ImFoodieCheckout.Permit memory permit = signPermit(OFFER - 1);
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSignature("InsufficientAllowance()"));
        checkout.buyWithOfferAndPermit(voucher, signature, OFFER, permit);
    }

    function testCampaignsHaveSeparatePricesAndCanClose() public {
        bytes32 other = keccak256("other-campaign");
        vm.prank(MERCHANT);
        checkout.setOffer(other, 50_000);
        approve(buyer, REGULAR);

        RivalSwitchRegistry.Voucher memory voucher = voucherFor(buyer, NULLIFIER);
        voucher.campaignId = other;
        bytes memory signature = signWith(ISSUER_KEY, voucher);
        vm.prank(buyer);
        checkout.buyWithOffer(voucher, signature, 50_000);
        require(token.balanceOf(MERCHANT) == 50_000, "wrong campaign price");

        // The same nullifier is still unused in the first campaign.
        voucher = voucherFor(buyer, NULLIFIER);
        signature = signWith(ISSUER_KEY, voucher);
        requireStatus(voucher, signature, RivalSwitchRegistry.Status.Valid);
        vm.prank(MERCHANT);
        checkout.setOffer(CAMPAIGN, 0);
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(ImFoodieCheckout.CampaignClosed.selector));
        checkout.buyWithOffer(voucher, signature, OFFER);
    }

    function testBuyerIsProtectedFromPriceIncrease() public {
        RivalSwitchRegistry.Voucher memory voucher = voucherFor(buyer, NULLIFIER);
        bytes memory signature = signWith(ISSUER_KEY, voucher);
        approve(buyer, REGULAR);
        vm.prank(MERCHANT);
        checkout.setOffer(CAMPAIGN, OFFER + 1);
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(ImFoodieCheckout.PriceChanged.selector));
        checkout.buyWithOffer(voucher, signature, OFFER);
    }

    function testOfferAccessAndLimits() public {
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(ImFoodieCheckout.Unauthorized.selector));
        checkout.setOffer(CAMPAIGN, 1);
        vm.prank(MERCHANT);
        vm.expectRevert(abi.encodeWithSelector(ImFoodieCheckout.InvalidConfiguration.selector));
        checkout.setOffer(CAMPAIGN, REGULAR);
    }

    function testRegularPurchase() public {
        approve(buyer, REGULAR);
        vm.prank(buyer);
        checkout.buyRegular();
        require(token.balanceOf(MERCHANT) == REGULAR, "wrong regular price");
    }
}
