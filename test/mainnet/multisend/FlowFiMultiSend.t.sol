// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {FlowFiMultiSend} from "../../../contracts/mainnet/FlowFiMultiSend.sol";
import {MockToken, FeeToken, NoReturnToken, FalseReturnToken} from "../mocks/MainnetMocks.sol";

/// FlowFiMultiSend as deployed on Arc Mainnet (0xE1aec7Af5dA3b981a8e627FFaDC9b980C499b761):
/// solc 0.8.24, paris, optimizer 200, OpenZeppelin 5.4.0 (see foundry.toml, profile "multisend").
contract FlowFiMultiSendTest is Test {
    FlowFiMultiSend internal ms;
    MockToken internal usdc;
    address internal sender = makeAddr("sender");
    address internal attacker = makeAddr("attacker");

    event MultiSent(address indexed sender, address indexed token, uint256 recipients, uint256 total);

    function setUp() public {
        ms = new FlowFiMultiSend();
        usdc = new MockToken("USD Coin", "USDC", 6);
        usdc.mint(sender, 1_000_000e6);
        vm.prank(sender);
        usdc.approve(address(ms), type(uint256).max);
    }

    function _batch(uint256 n, uint256 amount)
        internal
        pure
        returns (address[] memory to, uint256[] memory amounts)
    {
        to = new address[](n);
        amounts = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            to[i] = address(uint160(0x10000 + i));
            amounts[i] = amount + i;
        }
    }

    function _send(address[] memory to, uint256[] memory amounts) internal {
        vm.prank(sender);
        ms.multiSend(IERC20(address(usdc)), to, amounts);
    }

    function test_MaxRecipients() public view {
        assertEq(ms.MAX_RECIPIENTS(), 200);
    }

    function test_SingleRecipient() public {
        (address[] memory to, uint256[] memory amounts) = _batch(1, 5e6);
        vm.expectEmit(true, true, false, true, address(ms));
        emit MultiSent(sender, address(usdc), 1, 5e6);
        _send(to, amounts);
        assertEq(usdc.balanceOf(to[0]), 5e6);
        assertEq(usdc.balanceOf(sender), 1_000_000e6 - 5e6);
        assertEq(usdc.balanceOf(address(ms)), 0);
    }

    function test_FullBatchOf200_AndGas() public {
        (address[] memory to, uint256[] memory amounts) = _batch(200, 1e6);
        uint256 total;
        for (uint256 i; i < 200; ++i) total += amounts[i];
        vm.expectEmit(true, true, false, true, address(ms));
        emit MultiSent(sender, address(usdc), 200, total);
        uint256 g = gasleft();
        _send(to, amounts);
        emit log_named_uint("gas for 200 recipients (fresh balances)", g - gasleft());
        for (uint256 i; i < 200; ++i) assertEq(usdc.balanceOf(to[i]), amounts[i]);
        assertEq(usdc.balanceOf(sender), 1_000_000e6 - total);
        assertEq(usdc.balanceOf(address(ms)), 0);
    }

    function test_DuplicateRecipientsAreSummed() public {
        address[] memory to = new address[](3);
        uint256[] memory amounts = new uint256[](3);
        to[0] = to[1] = to[2] = makeAddr("same");
        amounts[0] = 1e6;
        amounts[1] = 2e6;
        amounts[2] = 3e6;
        _send(to, amounts);
        assertEq(usdc.balanceOf(to[0]), 6e6);
    }

    function test_Revert_EmptyBatch() public {
        vm.prank(sender);
        vm.expectRevert(FlowFiMultiSend.EmptyBatch.selector);
        ms.multiSend(IERC20(address(usdc)), new address[](0), new uint256[](0));
    }

    function test_Revert_LengthMismatch() public {
        (address[] memory to,) = _batch(3, 1e6);
        (, uint256[] memory amounts) = _batch(2, 1e6);
        vm.prank(sender);
        vm.expectRevert(FlowFiMultiSend.LengthMismatch.selector);
        ms.multiSend(IERC20(address(usdc)), to, amounts);
    }

    function test_Revert_TooManyRecipients() public {
        (address[] memory to, uint256[] memory amounts) = _batch(201, 1);
        vm.prank(sender);
        vm.expectRevert(FlowFiMultiSend.TooManyRecipients.selector);
        ms.multiSend(IERC20(address(usdc)), to, amounts);
    }

    /// A bad entry anywhere reverts the whole batch: no partial payouts.
    function test_Revert_ZeroAddressRollsBackEverything() public {
        (address[] memory to, uint256[] memory amounts) = _batch(5, 1e6);
        to[4] = address(0);
        vm.prank(sender);
        vm.expectRevert(FlowFiMultiSend.ZeroAddress.selector);
        ms.multiSend(IERC20(address(usdc)), to, amounts);
        for (uint256 i; i < 4; ++i) assertEq(usdc.balanceOf(to[i]), 0);
        assertEq(usdc.balanceOf(sender), 1_000_000e6);
    }

    function test_Revert_ZeroAmount() public {
        (address[] memory to, uint256[] memory amounts) = _batch(5, 1e6);
        amounts[2] = 0;
        vm.prank(sender);
        vm.expectRevert(FlowFiMultiSend.ZeroAmount.selector);
        ms.multiSend(IERC20(address(usdc)), to, amounts);
        assertEq(usdc.balanceOf(sender), 1_000_000e6);
    }

    function test_Revert_InsufficientAllowanceRollsBack() public {
        (address[] memory to, uint256[] memory amounts) = _batch(3, 10e6);
        vm.prank(sender);
        usdc.approve(address(ms), 15e6); // covers the first transfer only
        vm.prank(sender);
        vm.expectRevert(bytes("MockToken: allowance"));
        ms.multiSend(IERC20(address(usdc)), to, amounts);
        assertEq(usdc.balanceOf(to[0]), 0);
        assertEq(usdc.balanceOf(sender), 1_000_000e6);
    }

    function test_Revert_InsufficientBalance() public {
        (address[] memory to, uint256[] memory amounts) = _batch(2, 600_000e6);
        vm.prank(sender);
        vm.expectRevert(bytes("MockToken: balance"));
        ms.multiSend(IERC20(address(usdc)), to, amounts);
        assertEq(usdc.balanceOf(sender), 1_000_000e6);
    }

    /// Only the caller's own tokens can move: an approval from someone else is useless.
    function test_CallerCannotSpendSomeoneElsesApproval() public {
        address[] memory to = new address[](1);
        uint256[] memory amounts = new uint256[](1);
        to[0] = attacker;
        amounts[0] = 100e6;
        vm.prank(attacker);
        vm.expectRevert(bytes("MockToken: allowance"));
        ms.multiSend(IERC20(address(usdc)), to, amounts);
        assertEq(usdc.balanceOf(sender), 1_000_000e6);
        assertEq(usdc.balanceOf(attacker), 0);
    }

    function test_NoReturnTokenWorks() public {
        NoReturnToken usdt = new NoReturnToken();
        usdt.mint(sender, 100e6);
        vm.prank(sender);
        usdt.approve(address(ms), type(uint256).max);
        (address[] memory to, uint256[] memory amounts) = _batch(3, 10e6);
        vm.prank(sender);
        ms.multiSend(IERC20(address(usdt)), to, amounts);
        assertEq(usdt.balanceOf(to[2]), 10e6 + 2);
        assertEq(usdt.balanceOf(sender), 100e6 - (30e6 + 3));
    }

    function test_Revert_FalseReturningToken() public {
        FalseReturnToken bad = new FalseReturnToken();
        (address[] memory to, uint256[] memory amounts) = _batch(1, 1e6);
        vm.prank(sender);
        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(bad)));
        ms.multiSend(IERC20(address(bad)), to, amounts);
    }

    /// Documented behaviour: `total` in the event is what the sender sent; a fee-on-transfer
    /// token delivers less to each recipient.
    function test_FeeOnTransferToken_EventReportsSentAmount() public {
        FeeToken fee = new FeeToken();
        fee.mint(sender, 1000e18);
        vm.prank(sender);
        fee.approve(address(ms), type(uint256).max);
        address[] memory to = new address[](1);
        uint256[] memory amounts = new uint256[](1);
        to[0] = makeAddr("r");
        amounts[0] = 100e18;
        vm.expectEmit(true, true, false, true, address(ms));
        emit MultiSent(sender, address(fee), 1, 100e18);
        vm.prank(sender);
        ms.multiSend(IERC20(address(fee)), to, amounts);
        assertEq(fee.balanceOf(to[0]), 99e18);
    }

    function testFuzz_BatchConservesFunds(uint8 nSeed, uint256 seed) public {
        uint256 n = bound(nSeed, 1, 200);
        address[] memory to = new address[](n);
        uint256[] memory amounts = new uint256[](n);
        uint256 total;
        for (uint256 i; i < n; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            to[i] = address(uint160(bound(r, 1, 50) + 0x20000)); // repeats on purpose
            amounts[i] = bound(r >> 96, 1, 5_000e6);
            total += amounts[i];
        }
        uint256 before = usdc.balanceOf(sender);
        _send(to, amounts);
        assertEq(before - usdc.balanceOf(sender), total);
        uint256 received;
        for (uint256 k = 1; k <= 50; ++k) received += usdc.balanceOf(address(uint160(k + 0x20000)));
        assertEq(received, total);
        assertEq(usdc.balanceOf(address(ms)), 0);
    }
}
