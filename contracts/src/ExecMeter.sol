// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ExecMeter — the only stateful part of the envelope
/// @notice action[0] of every agent batch. Counting cannot live in a view condition,
///         so the condition recomputes the notional and refuses any batch that does not
///         declare at least that much; this contract then enforces the rolling budget.
///         A revert here reverts the whole batch because the condition forces allowFailureMap == 0.
contract ExecMeter {
    error OnlyDao();
    error Cooldown(uint256 readyAt);
    error OverBudget(uint256 spent, uint256 cap);
    error TooManyExecs(uint256 execs, uint256 cap);
    error BadTag();

    /// @dev Held by the DAO (the constructor also fixes `dao`). `consume` enforces `msg.sender == dao`
    ///      directly; the id exists so `setBudget` is a §2.6 matrix row and can carry a condition.
    bytes32 public constant SET_BUDGET_PERMISSION_ID = keccak256("SET_BUDGET_PERMISSION");

    address public immutable dao;
    uint64 public window = 1 days;
    uint32 public maxExecs = 3;
    uint256 public maxNotionalWei;
    uint64 public minGap = 1 hours;

    uint64 public windowStart;
    uint32 public execs;
    uint256 public spent;
    uint64 public lastExec;
    bytes32 public lastTag;

    event Consumed(uint256 notionalWei, bytes32 indexed tag, uint32 execs, uint256 spent);
    event BudgetSet(uint64 window, uint32 maxExecs, uint256 maxNotionalWei, uint64 minGap);

    constructor(address dao_, uint256 maxNotionalWei_, uint32 maxExecs_, uint64 minGap_) {
        dao = dao_;
        maxNotionalWei = maxNotionalWei_;
        maxExecs = maxExecs_;
        minGap = minGap_;
    }

    modifier onlyDao() {
        if (msg.sender != dao) revert OnlyDao();
        _;
    }

    function consume(uint256 notionalWei, bytes32 tag) external onlyDao {
        if (tag == bytes32(0)) revert BadTag();
        if (block.timestamp >= windowStart + window) {
            windowStart = uint64(block.timestamp);
            execs = 0;
            spent = 0;
        }
        if (lastExec != 0 && block.timestamp < lastExec + minGap) revert Cooldown(lastExec + minGap);
        if (++execs > maxExecs) revert TooManyExecs(execs, maxExecs);
        spent += notionalWei;
        if (spent > maxNotionalWei) revert OverBudget(spent, maxNotionalWei);
        lastExec = uint64(block.timestamp);
        lastTag = tag;
        emit Consumed(notionalWei, tag, execs, spent);
    }

    function remaining() external view returns (uint256) {
        if (block.timestamp >= windowStart + window) return maxNotionalWei;
        return spent >= maxNotionalWei ? 0 : maxNotionalWei - spent;
    }

    function setBudget(uint64 window_, uint32 maxExecs_, uint256 maxNotionalWei_, uint64 minGap_) external onlyDao {
        window = window_;
        maxExecs = maxExecs_;
        maxNotionalWei = maxNotionalWei_;
        minGap = minGap_;
        emit BudgetSet(window_, maxExecs_, maxNotionalWei_, minGap_);
    }
}
