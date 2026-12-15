// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IERC20 {
    function approve(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}

/// @title RouteSimulator
/// @notice Never deployed. FlowFi's app places this code at a throwaway address inside an eth_call (state override)
/// to run a FlowFi route on live Arc state before showing it: it approves the router, calls it, and reports what
/// really moved. Nothing is signed or sent. The router's own balances are reported before and after, so a route is
/// judged by whether it changed them (it must not), not by whether they are zero (anyone can send the router dust). Bytecode: src/components/flowfiRoute.ts (SIMULATOR_CODE), built with
/// solc 0.8.28 --optimize --via-ir --evm-version cancun --bin-runtime.
contract RouteSimulator {
    function run(address router, address tin, address tout, uint256 amt, bytes calldata data)
        external
        returns (
            bool ok, bytes memory ret,
            uint256 inBefore, uint256 inAfter, uint256 outBefore, uint256 outAfter,
            uint256 rInBefore, uint256 rInAfter, uint256 rOutBefore, uint256 rOutAfter
        )
    {
        inBefore = IERC20(tin).balanceOf(address(this));
        outBefore = IERC20(tout).balanceOf(address(this));
        rInBefore = IERC20(tin).balanceOf(router);
        rOutBefore = IERC20(tout).balanceOf(router);
        IERC20(tin).approve(router, amt);
        (ok, ret) = router.call(data);
        inAfter = IERC20(tin).balanceOf(address(this));
        outAfter = IERC20(tout).balanceOf(address(this));
        rInAfter = IERC20(tin).balanceOf(router);
        rOutAfter = IERC20(tout).balanceOf(router);
    }
}
