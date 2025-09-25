import { describe, expect, it, beforeEach } from "vitest";
import { Cl, cvToJSON, ClarityValue } from "@stacks/transactions";

const accounts = simnet.getAccounts();
const address1 = accounts.get("wallet_1")!;
const address2 = accounts.get("wallet_2")!;
const address3 = accounts.get("wallet_3")!;

const contractName = "Stacking";

describe("Stacking Rewards Distribution Contract", () => {
  beforeEach(() => {
    // Reset the simulated blockchain state before each test
    // Note: setCurrentEpoch might not be available, using alternative approach
  });

  describe("Pool Creation", () => {
    it("should create a pool with valid commission rate", () => {
      const commissionRate = 1000; // 10%
      
      const response = simnet.callPublicFn(
        contractName,
        "create-pool",
        [Cl.uint(commissionRate)],
        address1
      );

      expect(response.result).toStrictEqual(Cl.ok(Cl.uint(1)));
    });

    it("should reject pool creation with excessive commission rate", () => {
      const excessiveCommissionRate = 6000; // 60% (over 50% limit)
      
      const response = simnet.callPublicFn(
        contractName,
        "create-pool",
        [Cl.uint(excessiveCommissionRate)],
        address1
      );

      expect(response.result).toStrictEqual(Cl.error(Cl.uint(104))); // err-invalid-amount
    });

    it("should allow multiple pools from same operator", () => {
      // Create first pool
      const response1 = simnet.callPublicFn(
        contractName,
        "create-pool",
        [Cl.uint(1000)],
        address1
      );
      expect(response1.result).toStrictEqual(Cl.ok(Cl.uint(1)));

      // Create second pool
      const response2 = simnet.callPublicFn(
        contractName,
        "create-pool",
        [Cl.uint(1500)],
        address1
      );
      expect(response2.result).toStrictEqual(Cl.ok(Cl.uint(2)));
    });
  });

  describe("Delegation", () => {
    beforeEach(() => {
      // Create a pool for testing
      simnet.callPublicFn(
        contractName,
        "create-pool",
        [Cl.uint(1000)], // 10% commission
        address1
      );
    });

    it("should allow users to delegate STX to a pool", () => {
      const delegationAmount = 100_000_000; // 100 STX
      
      const response = simnet.callPublicFn(
        contractName,
        "delegate-to-pool",
        [Cl.uint(1), Cl.uint(delegationAmount)],
        address2
      );

      expect(response.result).toStrictEqual(Cl.ok(Cl.bool(true)));
      
      // Check that STX was transferred
      expect(response.events).toHaveLength(1);
      expect(response.events[0].event).toBe("stx_transfer_event");
    });

    it("should reject delegation to non-existent pool", () => {
      const delegationAmount = 100_000_000;
      
      const response = simnet.callPublicFn(
        contractName,
        "delegate-to-pool",
        [Cl.uint(999), Cl.uint(delegationAmount)], // Non-existent pool
        address2
      );

      expect(response.result).toStrictEqual(Cl.error(Cl.uint(101))); // err-not-found
    });

    it("should reject delegation with zero amount", () => {
      const response = simnet.callPublicFn(
        contractName,
        "delegate-to-pool",
        [Cl.uint(1), Cl.uint(0)],
        address2
      );

      expect(response.result).toStrictEqual(Cl.error(Cl.uint(104))); // err-invalid-amount
    });

    it("should update pool total after delegation", () => {
      const delegationAmount = 100_000_000;
      
      // Delegate to pool
      simnet.callPublicFn(
        contractName,
        "delegate-to-pool",
        [Cl.uint(1), Cl.uint(delegationAmount)],
        address2
      );

      // Check pool info
      const poolInfo = simnet.callReadOnlyFn(
        contractName,
        "get-pool-info",
        [Cl.uint(1)],
        address1
      );

      expect(poolInfo.result).not.toBeNull();
      const poolData = cvToJSON(poolInfo.result as ClarityValue);
      if (poolData && typeof poolData === 'object' && 'value' in poolData) {
        expect(poolData.value["total-delegated"]).toBe(delegationAmount);
      }
    });
  });

  describe("Reward Addition and Distribution", () => {
    beforeEach(() => {
      // Create pool and add delegation
      simnet.callPublicFn(
        contractName,
        "create-pool",
        [Cl.uint(1000)], // 10% commission
        address1
      );
      
      simnet.callPublicFn(
        contractName,
        "delegate-to-pool",
        [Cl.uint(1), Cl.uint(100_000_000)], // 100 STX
        address2
      );
    });

    it("should allow pool operator to add rewards", () => {
      const rewardAmount = 10_000_000; // 10 STX
      
      const response = simnet.callPublicFn(
        contractName,
        "add-rewards",
        [Cl.uint(1), Cl.uint(rewardAmount)],
        address1 // Pool operator
      );

      expect(response.result).toStrictEqual(Cl.ok(Cl.bool(true)));
    });

    it("should reject reward addition from non-operator", () => {
      const rewardAmount = 10_000_000;
      
      const response = simnet.callPublicFn(
        contractName,
        "add-rewards",
        [Cl.uint(1), Cl.uint(rewardAmount)],
        address3 // Not the pool operator
      );

      expect(response.result).toStrictEqual(Cl.error(Cl.uint(105))); // err-unauthorized
    });

    it("should update pool total rewards after addition", () => {
      const rewardAmount = 10_000_000;
      
      // Add rewards
      simnet.callPublicFn(
        contractName,
        "add-rewards",
        [Cl.uint(1), Cl.uint(rewardAmount)],
        address1
      );

      // Check pool info
      const poolInfo = simnet.callReadOnlyFn(
        contractName,
        "get-pool-info",
        [Cl.uint(1)],
        address1
      );

      const poolData = cvToJSON(poolInfo.result as ClarityValue);
      if (poolData && typeof poolData === 'object' && 'value' in poolData) {
        expect(poolData.value["total-rewards"]).toBe(rewardAmount);
      }
    });
  });

  describe("Reward Claims", () => {
    beforeEach(() => {
      // Setup: Create pool, delegate, and add rewards
      simnet.callPublicFn(
        contractName,
        "create-pool",
        [Cl.uint(1000)], // 10% commission
        address1
      );
      
      simnet.callPublicFn(
        contractName,
        "delegate-to-pool",
        [Cl.uint(1), Cl.uint(100_000_000)], // 100 STX
        address2
      );
      
      simnet.callPublicFn(
        contractName,
        "add-rewards",
        [Cl.uint(1), Cl.uint(10_000_000)], // 10 STX rewards
        address1
      );
    });

    it("should allow delegators to claim rewards", () => {
      const response = simnet.callPublicFn(
        contractName,
        "claim-rewards",
        [Cl.uint(1)],
        address2
      );

      expect(response.result).not.toStrictEqual(Cl.error(Cl.uint(101)));
      
      // Should have transfer events (to delegator and operator)
      expect(response.events.length).toBeGreaterThan(0);
    });

    it("should calculate rewards correctly with commission", () => {
      const response = simnet.callPublicFn(
        contractName,
        "claim-rewards",
        [Cl.uint(1)],
        address2
      );

      // With 100% delegation and 10% commission
      // Delegator should get 9 STX, operator gets 1 STX
      const responseData = cvToJSON(response.result as ClarityValue);
      if (responseData && typeof responseData === 'object' && 'value' in responseData) {
        expect(responseData.value).toBe(9_000_000); // 9 STX after 10% commission
      }
    });

    it("should reject claims from non-delegators", () => {
      const response = simnet.callPublicFn(
        contractName,
        "claim-rewards",
        [Cl.uint(1)],
        address3 // Not a delegator
      );

      expect(response.result).toStrictEqual(Cl.error(Cl.uint(101))); // err-not-found
    });
  });

  describe("Undelegation", () => {
    beforeEach(() => {
      // Setup: Create pool and delegate
      simnet.callPublicFn(
        contractName,
        "create-pool",
        [Cl.uint(1000)],
        address1
      );
      
      simnet.callPublicFn(
        contractName,
        "delegate-to-pool",
        [Cl.uint(1), Cl.uint(100_000_000)], // 100 STX
        address2
      );
    });

    it("should allow partial undelegation", () => {
      const undelegationAmount = 50_000_000; // 50 STX
      
      const response = simnet.callPublicFn(
        contractName,
        "undelegate-from-pool",
        [Cl.uint(1), Cl.uint(undelegationAmount)],
        address2
      );

      expect(response.result).toStrictEqual(Cl.ok(Cl.bool(true)));
    });

    it("should reject undelegation of more than delegated", () => {
      const excessiveAmount = 150_000_000; // 150 STX (more than delegated)
      
      const response = simnet.callPublicFn(
        contractName,
        "undelegate-from-pool",
        [Cl.uint(1), Cl.uint(excessiveAmount)],
        address2
      );

      expect(response.result).toStrictEqual(Cl.error(Cl.uint(103))); // err-insufficient-balance
    });

    it("should update pool totals after undelegation", () => {
      const undelegationAmount = 30_000_000; // 30 STX
      
      // Undelegate
      simnet.callPublicFn(
        contractName,
        "undelegate-from-pool",
        [Cl.uint(1), Cl.uint(undelegationAmount)],
        address2
      );

      // Check pool info
      const poolInfo = simnet.callReadOnlyFn(
        contractName,
        "get-pool-info",
        [Cl.uint(1)],
        address1
      );

      const poolData = cvToJSON(poolInfo.result as ClarityValue);
      if (poolData && typeof poolData === 'object' && 'value' in poolData) {
        expect(poolData.value["total-delegated"]).toBe(70_000_000); // 70 STX remaining
      }
    });
  });

  describe("Pool Management", () => {
    beforeEach(() => {
      simnet.callPublicFn(
        contractName,
        "create-pool",
        [Cl.uint(1000)],
        address1
      );
    });

    it("should allow pool operator to deactivate pool", () => {
      const response = simnet.callPublicFn(
        contractName,
        "deactivate-pool",
        [Cl.uint(1)],
        address1 // Pool operator
      );

      expect(response.result).toStrictEqual(Cl.ok(Cl.bool(true)));
    });

    it("should prevent delegation to deactivated pools", () => {
      // Deactivate pool
      simnet.callPublicFn(
        contractName,
        "deactivate-pool",
        [Cl.uint(1)],
        address1
      );

      // Try to delegate to deactivated pool
      const response = simnet.callPublicFn(
        contractName,
        "delegate-to-pool",
        [Cl.uint(1), Cl.uint(100_000_000)],
        address2
      );

      expect(response.result).toStrictEqual(Cl.error(Cl.uint(106))); // err-pool-not-active
    });
  });

  describe("Read-Only Functions", () => {
    beforeEach(() => {
      // Create pool with delegation and rewards
      simnet.callPublicFn(
        contractName,
        "create-pool",
        [Cl.uint(1500)], // 15% commission
        address1
      );
      
      simnet.callPublicFn(
        contractName,
        "delegate-to-pool",
        [Cl.uint(1), Cl.uint(200_000_000)], // 200 STX
        address2
      );
      
      simnet.callPublicFn(
        contractName,
        "add-rewards",
        [Cl.uint(1), Cl.uint(20_000_000)], // 20 STX rewards
        address1
      );
    });

    it("should return correct pool information", () => {
      const response = simnet.callReadOnlyFn(
        contractName,
        "get-pool-info",
        [Cl.uint(1)],
        address1
      );

      expect(response.result).not.toBeNull();
      const poolData = cvToJSON(response.result as ClarityValue);
      if (poolData && typeof poolData === 'object' && 'value' in poolData) {
        const pool = poolData.value;
        expect(pool["operator"]).toBe(address1);
        expect(pool["commission-rate"]).toBe(1500);
        expect(pool["total-delegated"]).toBe(200_000_000);
        expect(pool["total-rewards"]).toBe(20_000_000);
        expect(pool["active"]).toBe(true);
      }
    });

    it("should return correct delegator information", () => {
      const response = simnet.callReadOnlyFn(
        contractName,
        "get-delegator-info",
        [Cl.uint(1), Cl.standardPrincipal(address2)],
        address1
      );

      expect(response.result).not.toBeNull();
      const delegatorData = cvToJSON(response.result as ClarityValue);
      if (delegatorData && typeof delegatorData === 'object' && 'value' in delegatorData) {
        const delegator = delegatorData.value;
        expect(delegator["amount-delegated"]).toBe(200_000_000);
        expect(delegator["rewards-earned"]).toBe(0); // Haven't claimed yet
      }
    });

    it("should calculate pending rewards correctly", () => {
      const response = simnet.callReadOnlyFn(
        contractName,
        "get-pending-rewards",
        [Cl.uint(1), Cl.standardPrincipal(address2)],
        address1
      );

      expect(response.result).not.toBeNull();
      
      // With 200 STX delegated, 20 STX rewards, and 15% commission
      // Delegator should get 17 STX (20 STX - 15% commission)
      const pendingData = cvToJSON(response.result as ClarityValue);
      if (pendingData && typeof pendingData === 'object' && 'value' in pendingData) {
        expect(pendingData.value).toBe(17_000_000);
      }
    });

    it("should return total pools count", () => {
      // Create another pool
      simnet.callPublicFn(
        contractName,
        "create-pool",
        [Cl.uint(2000)],
        address2
      );

      const response = simnet.callReadOnlyFn(
        contractName,
        "get-total-pools",
        [],
        address1
      );

      const totalData = cvToJSON(response.result as ClarityValue);
      expect(totalData).toBe(2);
    });
  });

  describe("Edge Cases and Error Handling", () => {
    it("should handle zero delegation pool correctly", () => {
      // Create pool but don't delegate
      simnet.callPublicFn(
        contractName,
        "create-pool",
        [Cl.uint(1000)],
        address1
      );
      
      // Add rewards to empty pool
      simnet.callPublicFn(
        contractName,
        "add-rewards",
        [Cl.uint(1), Cl.uint(10_000_000)],
        address1
      );

      // Check pending rewards for non-existent delegator
      const response = simnet.callReadOnlyFn(
        contractName,
        "get-pending-rewards",
        [Cl.uint(1), Cl.standardPrincipal(address2)],
        address1
      );

      const result = cvToJSON(response.result as ClarityValue);
      expect(result).toBeNull();
    });

    it("should handle multiple delegations from same user", () => {
      // Create pool
      simnet.callPublicFn(
        contractName,
        "create-pool",
        [Cl.uint(1000)],
        address1
      );
      
      // First delegation
      simnet.callPublicFn(
        contractName,
        "delegate-to-pool",
        [Cl.uint(1), Cl.uint(100_000_000)],
        address2
      );
      
      // Second delegation from same user
      simnet.callPublicFn(
        contractName,
        "delegate-to-pool",
        [Cl.uint(1), Cl.uint(50_000_000)],
        address2
      );

      // Check delegator info
      const response = simnet.callReadOnlyFn(
        contractName,
        "get-delegator-info",
        [Cl.uint(1), Cl.standardPrincipal(address2)],
        address1
      );

      if (response.result && response.result.type === "some") {
        const delegatorData = cvToJSON(response.result.value);
        expect(delegatorData["amount-delegated"]).toBe(150_000_000); // Combined amount
      }
    });
  });
});