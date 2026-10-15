// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SepoliaDemoRegistry} from "../contracts/SepoliaDemoRegistry.sol";

interface VmSepolia {
    function chainId(uint256 newChainId) external;
    function expectRevert() external;
}

contract SepoliaDemoRegistryTest {
    VmSepolia private constant vm = VmSepolia(address(uint160(uint256(keccak256("hevm cheat code")))));
    bytes32 private constant CAMPAIGN = keccak256("imfoodie-uber-one-switch-v1");

    function testDemoIssuanceOnlyOnSepolia() public {
        SepoliaDemoRegistry registry = new SepoliaDemoRegistry(address(this));
        vm.expectRevert();
        registry.issueDemo(CAMPAIGN);

        vm.chainId(11155111);
        bytes32 uid = registry.issueDemo(CAMPAIGN);
        require(registry.isEligible(uid, address(this), CAMPAIGN), "Sepolia voucher missing");
    }
}
