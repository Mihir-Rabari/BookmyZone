# Logical ERD
See database-schema.md for fields and constraints. Relationships are logical; polymorphic targets require explicit checked FKs.
```mermaid
erDiagram
 ORGANIZATION ||--o{ VENUE : owns
 VENUE ||--o{ STATION : contains
 STATION_TYPE ||--o{ STATION : classifies
 VENUE ||--o{ CUSTOMER : serves
 CUSTOMER ||--o{ BOOKING : reserves
 STATION ||--o{ BOOKING : assigned
 GAME ||--o{ BOOKING : selected
 ACCESSORY o|--o{ BOOKING : selected
 BOOKING ||--|| QUOTE : snapshots
 QUOTE ||--o{ QUOTE_LINE : itemizes
 BOOKING ||--o{ STATION_ALLOCATION : locks
 BOOKING ||--o{ ACCESSORY_ALLOCATION : locks
 BOOKING ||--o{ HOLD : holds
 BOOKING ||--o| SHIFT : shifts
 BOOKING ||--o{ ADJUSTMENT : adjusts
 BOOKING ||--o| SESSION : plays
 BOOKING ||--o{ ATTENTION_CASE : flags
 CUSTOMER ||--o{ CUSTOMER_MEMBERSHIP : owns
 MEMBERSHIP_PLAN ||--o{ MEMBERSHIP_VERSION : versions
 MEMBERSHIP_VERSION ||--o{ MEMBERSHIP_RULE : defines
 MEMBERSHIP_VERSION ||--o{ CUSTOMER_MEMBERSHIP : applies
 CUSTOMER ||--o{ REWARD_GRANT : earns
 REWARD_GRANT ||--o{ REWARD_RESERVATION : reserves
 BOOKING ||--o{ REWARD_RESERVATION : uses
 REWARD_GRANT ||--o{ BENEFIT_LEDGER : records
 BOOKING ||--o{ PAYMENT : collects
 PAYMENT ||--o{ REFUND : reverses
 VENUE ||--o{ ASSET : owns
 VENUE ||--o{ DAILY_CLOSING : closes
```
