;; Stacking Rewards Distribution Smart Contract(Version 2)
;; This contract manages automated distribution of Stacking rewards to delegators

;; Constants
(define-constant contract-owner tx-sender)
(define-constant err-owner-only (err u100))
(define-constant err-not-found (err u101))
(define-constant err-already-exists (err u102))
(define-constant err-insufficient-balance (err u103))
(define-constant err-invalid-amount (err u104))
(define-constant err-unauthorized (err u105))
(define-constant err-pool-not-active (err u106))

;; Data Variables
(define-data-var contract-admin principal contract-owner)
(define-data-var total-pools uint u0)
(define-data-var distribution-fee uint u250) ;; 2.5% in basis points

;; Data Maps
(define-map pools
  { pool-id: uint }
  {
    operator: principal,
    total-delegated: uint,
    total-rewards: uint,
    commission-rate: uint, ;; in basis points (e.g., 1000 = 10%)
    active: bool,
    last-distribution: uint
  }
)

(define-map delegators
  { pool-id: uint, delegator: principal }
  {
    amount-delegated: uint,
    rewards-earned: uint,
    last-claim: uint
  }
)

(define-map pool-operators
  { operator: principal }
  { pools: (list 10 uint) }
)

(define-map reward-snapshots
  { pool-id: uint, cycle: uint }
  {
    total-rewards: uint,
    total-delegated: uint,
    timestamp: uint
  }
)

;; Helper Functions
(define-private (is-contract-admin (user principal))
  (is-eq user (var-get contract-admin))
)

(define-private (calculate-share (delegated uint) (total uint) (rewards uint))
  (if (is-eq total u0)
    u0
    (/ (* delegated rewards) total)
  )
)

(define-private (calculate-commission (amount uint) (rate uint))
  (/ (* amount rate) u10000)
)

;; Public Functions

;; Create a new stacking pool
(define-public (create-pool (commission-rate uint))
  (let
    (
      (new-pool-id (+ (var-get total-pools) u1))
      (operator tx-sender)
    )
    (asserts! (<= commission-rate u5000) err-invalid-amount) ;; Max 50% commission
    
    (map-set pools
      { pool-id: new-pool-id }
      {
        operator: operator,
        total-delegated: u0,
        total-rewards: u0,
        commission-rate: commission-rate,
        active: true,
        last-distribution: block-height
      }
    )
    
    (var-set total-pools new-pool-id)
    
    ;; Add pool to operator's list
    (map-set pool-operators
      { operator: operator }
      { pools: (unwrap! (as-max-len? (append (default-to (list) (get pools (map-get? pool-operators { operator: operator }))) new-pool-id) u10) err-invalid-amount) }
    )
    
    (ok new-pool-id)
  )
)

;; Delegate STX to a pool
(define-public (delegate-to-pool (pool-id uint) (amount uint))
  (let
    (
      (pool (unwrap! (map-get? pools { pool-id: pool-id }) err-not-found))
      (delegator tx-sender)
      (existing-delegation (default-to { amount-delegated: u0, rewards-earned: u0, last-claim: u0 }
                           (map-get? delegators { pool-id: pool-id, delegator: delegator })))
    )
    (asserts! (get active pool) err-pool-not-active)
    (asserts! (> amount u0) err-invalid-amount)
    
    ;; Transfer STX to contract
    (try! (stx-transfer? amount delegator (as-contract tx-sender)))
    
    ;; Update delegator info
    (map-set delegators
      { pool-id: pool-id, delegator: delegator }
      {
        amount-delegated: (+ (get amount-delegated existing-delegation) amount),
        rewards-earned: (get rewards-earned existing-delegation),
        last-claim: (get last-claim existing-delegation)
      }
    )
    
    ;; Update pool total
    (map-set pools
      { pool-id: pool-id }
      (merge pool { total-delegated: (+ (get total-delegated pool) amount) })
    )
    
    (ok true)
  )
)

;; Add rewards to a pool (called by pool operator)
(define-public (add-rewards (pool-id uint) (amount uint))
  (let
    (
      (pool (unwrap! (map-get? pools { pool-id: pool-id }) err-not-found))
    )
    (asserts! (is-eq tx-sender (get operator pool)) err-unauthorized)
    (asserts! (> amount u0) err-invalid-amount)
    
    ;; Transfer STX rewards to contract
    (try! (stx-transfer? amount tx-sender (as-contract tx-sender)))
    
    ;; Update pool rewards
    (map-set pools
      { pool-id: pool-id }
      (merge pool { total-rewards: (+ (get total-rewards pool) amount) })
    )
    
    ;; Create snapshot for this distribution cycle
    (map-set reward-snapshots
      { pool-id: pool-id, cycle: block-height }
      {
        total-rewards: amount,
        total-delegated: (get total-delegated pool),
        timestamp: block-height
      }
    )
    
    (ok true)
  )
)

;; Distribute rewards to all delegators in a pool
(define-public (distribute-rewards (pool-id uint))
  (let
    (
      (pool (unwrap! (map-get? pools { pool-id: pool-id }) err-not-found))
    )
    (asserts! (is-eq tx-sender (get operator pool)) err-unauthorized)
    (asserts! (get active pool) err-pool-not-active)
    (asserts! (> (get total-rewards pool) u0) err-insufficient-balance)
    
    ;; Update last distribution block
    (map-set pools
      { pool-id: pool-id }
      (merge pool { last-distribution: block-height })
    )
    
    (ok true)
  )
)

;; Claim rewards for a specific delegator
(define-public (claim-rewards (pool-id uint))
  (let
    (
      (pool (unwrap! (map-get? pools { pool-id: pool-id }) err-not-found))
      (delegator tx-sender)
      (delegation (unwrap! (map-get? delegators { pool-id: pool-id, delegator: delegator }) err-not-found))
      (total-pool-rewards (get total-rewards pool))
      (total-delegated (get total-delegated pool))
      (delegator-share (calculate-share (get amount-delegated delegation) total-delegated total-pool-rewards))
      (commission (calculate-commission delegator-share (get commission-rate pool)))
      (net-rewards (- delegator-share commission))
    )
    (asserts! (> delegator-share u0) err-insufficient-balance)
    
    ;; Transfer rewards to delegator
    (try! (as-contract (stx-transfer? net-rewards tx-sender delegator)))
    
    ;; Transfer commission to operator
    (try! (as-contract (stx-transfer? commission tx-sender (get operator pool))))
    
    ;; Update delegator record
    (map-set delegators
      { pool-id: pool-id, delegator: delegator }
      (merge delegation {
        rewards-earned: (+ (get rewards-earned delegation) net-rewards),
        last-claim: block-height
      })
    )
    
    ;; Update pool rewards
    (map-set pools
      { pool-id: pool-id }
      (merge pool { total-rewards: (- (get total-rewards pool) delegator-share) })
    )
    
    (ok net-rewards)
  )
)

;; Undelegate STX from a pool
(define-public (undelegate-from-pool (pool-id uint) (amount uint))
  (let
    (
      (pool (unwrap! (map-get? pools { pool-id: pool-id }) err-not-found))
      (delegator tx-sender)
      (delegation (unwrap! (map-get? delegators { pool-id: pool-id, delegator: delegator }) err-not-found))
    )
    (asserts! (<= amount (get amount-delegated delegation)) err-insufficient-balance)
    (asserts! (> amount u0) err-invalid-amount)
    
    ;; Transfer STX back to delegator
    (try! (as-contract (stx-transfer? amount tx-sender delegator)))
    
    ;; Update delegator record
    (map-set delegators
      { pool-id: pool-id, delegator: delegator }
      (merge delegation { amount-delegated: (- (get amount-delegated delegation) amount) })
    )
    
    ;; Update pool total
    (map-set pools
      { pool-id: pool-id }
      (merge pool { total-delegated: (- (get total-delegated pool) amount) })
    )
    
    (ok true)
  )
)

;; Admin function to deactivate a pool
(define-public (deactivate-pool (pool-id uint))
  (let
    (
      (pool (unwrap! (map-get? pools { pool-id: pool-id }) err-not-found))
    )
    (asserts! (or (is-contract-admin tx-sender) (is-eq tx-sender (get operator pool))) err-unauthorized)
    
    (map-set pools
      { pool-id: pool-id }
      (merge pool { active: false })
    )
    
    (ok true)
  )
)

;; Read-only functions

;; Get pool information
(define-read-only (get-pool-info (pool-id uint))
  (map-get? pools { pool-id: pool-id })
)

;; Get delegator information
(define-read-only (get-delegator-info (pool-id uint) (delegator principal))
  (map-get? delegators { pool-id: pool-id, delegator: delegator })
)

;; Get total number of pools
(define-read-only (get-total-pools)
  (var-get total-pools)
)

;; Calculate pending rewards for a delegator
(define-read-only (get-pending-rewards (pool-id uint) (delegator principal))
  (match (map-get? pools { pool-id: pool-id })
    pool
    (match (map-get? delegators { pool-id: pool-id, delegator: delegator })
      delegation
      (let
        (
          (delegator-share (calculate-share 
                           (get amount-delegated delegation)
                           (get total-delegated pool)
                           (get total-rewards pool)))
          (commission (calculate-commission delegator-share (get commission-rate pool)))
        )
        (some (- delegator-share commission))
      )
      none
    )
    none
  )
)

;; Get pool operator's pools
(define-read-only (get-operator-pools (operator principal))
  (get pools (map-get? pool-operators { operator: operator }))
)