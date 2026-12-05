# BookMyZone (BMZ)
## Business Logic & Functional Requirements Specification

**Version:** 1.0  
**Status:** Draft for engineering implementation  
**Reference:** BookMyZone Simulator v3 and confirmed business requirements  
**Product:** Gaming Café Booking & Management System

---

# 1. Purpose

BookMyZone shall provide a configurable system for managing gaming café resources, customer reservations, gaming sessions, pricing, accessories, games and loyalty programs.

The system shall support cafés with different operating models without requiring changes to application source code whenever a café changes its pricing, equipment, availability or business policies.

# 2. Core System Principles

## 2.1 Configuration-driven architecture

Business-specific values must not be hardcoded into the application.

The system must support administrator-defined:

- Station types and individual stations.
- Player capacities.
- Games and game categories.
- Accessories and inventory quantities.
- Resource compatibility.
- Pricing structures.
- Booking durations and slot intervals.
- Show-up windows.
- Rescheduling policies.
- Loyalty programs and eligibility rules.
- Operating hours and availability restrictions.

Specific equipment names, game titles, prices, reward thresholds and café operating policies shall be stored as configuration data rather than embedded in business logic.

## 2.2 System-level invariants

Regardless of café configuration, the system must enforce the following:

1. A resource cannot be allocated beyond its available capacity.
2. Confirmed bookings cannot overlap on an exclusive station.
3. Incompatible resources cannot be booked together.
4. Invalid or negative pricing configurations cannot be accepted.
5. Booking and shift identifiers must be unique.
6. Failed operations must not corrupt existing bookings.
7. Historical transactions must remain traceable.
8. Rescheduling must not occur automatically.
9. Customers must not receive a shorter reservation through automatic rescheduling.
10. Pricing must not decrease solely because billable duration increases under an unchanged pricing policy.

## 2.3 Current scope

The current release shall support individual station bookings.

Multi-station bundles, combined station packages and bundle-specific pricing are excluded from the current scope.

---

# 3. Configuration Management

## 3.1 General café configuration

The administrator shall be able to manage the following settings.

| Configuration | Purpose |
|---|---|
| Café timezone | Local scheduling and date calculations |
| Currency | Monetary representation |
| Operating hours | Permitted booking periods |
| Slot interval | Valid booking start-time increments |
| Supported durations | Permitted reservation lengths |
| Minimum booking duration | Shortest permitted reservation |
| Maximum booking duration | Longest permitted reservation |
| Advance booking window | How far ahead reservations may be created |
| Show-up window | Permitted arrival delay |
| Maximum accessories | Accessory quantity limit per booking |
| Rescheduling enabled | Whether shifting is permitted |
| Maximum successful shifts | Number of permitted shifts |
| Shift permissions | Roles permitted to initiate shifts |
| Availability search horizon | Future period searched for available slots |

The current product policy permits a maximum of one successful shift per booking. The value shall be maintained through controlled policy configuration rather than duplicated across application logic.

Operating hours, booking limits and search horizons are proposed configuration capabilities beyond the current simulator.

## 3.2 Configuration validation

The system must validate configuration changes before saving them.

- Quantities and player capacities must be valid whole numbers.
- Prices must be finite, non-negative monetary values.
- Loyalty thresholds must be greater than zero.
- Reward quantities must be non-negative.
- Booking durations must be compatible with the configured slot interval.
- Resource references must point to valid entities.
- Pricing configurations must cover all enabled booking durations.
- Changes must not silently invalidate confirmed bookings.

## 3.3 Configuration history

Changes affecting reservations, billing or loyalty shall be versioned.

Historical bookings must retain the applicable configuration and pricing information required to explain their original calculations.

Configuration changes must not silently modify completed transactions.

---

# 4. Station Management

## 4.1 Station types

Station types shall be administrator-defined entities.

Examples include PCs, consoles, racing simulators and virtual reality stations. These examples are not fixed system categories.

Each station type shall have:

- Unique identifier.
- Display name.
- Description, if required.
- Active or inactive status.

## 4.2 Individual stations

Each station shall contain:

| Field | Requirement |
|---|---|
| Station UID | Unique, permanent identifier |
| Station name | Administrator-defined label |
| Station type | Reference to a configured type |
| Maximum players | Supported player capacity |
| Active status | Whether the station accepts bookings |
| Pricing configuration | Rates by supported player count |

## 4.3 Station allocation

An individual station is an exclusive booking resource.

A station supporting multiple players shall still be reserved as one station for the booking.

Unused player capacity must not make an already reserved station available to another independent booking.

## 4.4 Station availability

A station shall be considered bookable only when:

- It is active.
- The requested player count is supported.
- The requested duration is permitted.
- The requested period is within permitted operating hours.
- No conflicting reservation exists.
- All selected games and accessories are compatible.
- Required pricing is configured.

## 4.5 Station modification

Administrators shall be able to create, modify, activate and deactivate stations.

Stations referenced by historical transactions should be archived rather than permanently deleted.

Changes affecting existing reservations must require explicit resolution.

---

# 5. Accessory Management

## 5.1 Accessory configuration

Accessories shall be independently configurable shared resources.

Each accessory shall support:

- Unique accessory identifier.
- Display name.
- Available inventory quantity.
- Compatible stations.
- Pricing mode.
- Duration-based pricing.
- Loyalty eligibility configuration.
- Active or inactive status.

## 5.2 Shared inventory

Accessory inventory shall be shared across compatible stations.

The system must calculate accessory availability across the entire requested reservation period, including overlapping reservations on different stations.

An accessory must not be allocated beyond its configured inventory quantity at any point during the booking.

## 5.3 Accessory quantity validation

The requested quantity must:

- Be a non-negative whole number.
- Not exceed available inventory.
- Not exceed the configured per-booking accessory limit.
- Be compatible with the selected station.

## 5.4 Accessory pricing modes

The system shall support two pricing modes.

### Add-on pricing

The accessory charge is added to the applicable base booking price.

### Own pricing

The accessory provides a replacement base price instead of the standard station price.

Additional eligible add-on charges may still apply.

## 5.5 Inventory changes

Reducing inventory must not silently create overallocated future reservations.

The system shall identify affected bookings and require administrator resolution before accepting a conflicting inventory change.

---

# 6. Game Management

## 6.1 Game configuration

Games shall be administrator-defined entities rather than hardcoded application features.

Each game shall support:

- Unique game identifier.
- Game name.
- Compatible stations.
- Pricing mode.
- Duration-based pricing.
- Associated loyalty program.
- Active or inactive status.

## 6.2 Game availability

A game may only be selected when it is active and compatible with the selected station.

Game availability shall be revalidated during booking creation and rescheduling.

## 6.3 Game pricing

Games shall support:

- Zero additional charge.
- Add-on pricing.
- Own pricing that replaces the applicable base price.

A game with no additional charge shall be represented through a valid zero-price configuration.

A missing price must not be interpreted as a zero price.

## 6.4 Game-specific policies

Special game pricing and loyalty programs shall be implemented through configuration.

Adding a new premium game must not require introducing game-specific conditional logic into the application.

---

# 7. Pricing Engine

## 7.1 Station pricing

Station prices shall be configurable according to player count and supported billing duration.

The administrator must be able to define different prices for different player counts on the same station.

Pricing must not assume that every additional player has a fixed incremental charge.

## 7.2 Duration-based pricing

The system shall support independently configured prices for supported duration units.

A shorter-duration price does not necessarily have to equal the proportional value of a longer-duration price.

Where a required duration price is missing, the system must reject the affected booking or apply an explicitly configured alternative pricing rule.

## 7.3 Pricing precedence

The pricing model represented in the simulator uses the following precedence:

1. A selected game with own pricing replaces the base price.
2. Otherwise, an accessory with own pricing replaces the station price.
3. Otherwise, the configured station price applies.
4. Eligible game and accessory add-on charges are added to the selected base price.

Where multiple own-price accessories are selected, the simulator currently chooses the highest hourly replacement price.

The production pricing engine shall represent precedence through an explicit, deterministic pricing policy rather than game or accessory names.

The treatment of multiple replacement prices across different billing durations requires confirmation.

## 7.4 Price calculation

The final booking quote shall consist of:

Applicable base price  
+ Eligible game add-on charges  
+ Eligible accessory add-on charges  
− Applicable approved discounts or loyalty benefits

The system shall provide an itemized price breakdown.

## 7.5 Sharp-time pricing protection

The pricing engine must prevent inconsistent charges at duration boundaries.

The simulator currently combines custom duration prices with proportional hourly calculations. This can cause the charge to decrease when actual playing time increases.

The production pricing engine must use a consistent billing policy that prevents such behaviour.

Supported policy design may include:

- Billing by reserved duration.
- Billing by rounded duration units.
- Continuous time-based billing using a consistent tariff.

The final billing policy requires product approval.

## 7.6 Price snapshots

Each confirmed booking shall retain its applicable price quotation and pricing configuration version.

Subsequent changes to café pricing must not silently alter an existing confirmed booking.

Whether rescheduling preserves the original price or requires repricing remains a pending policy decision.

## 7.7 Monetary accuracy

Monetary calculations shall use precise decimal arithmetic or integer minor currency units.

The system shall apply an explicitly defined rounding policy and avoid floating-point inconsistencies.

---

# 8. Booking Management

## 8.1 Booking information

Each booking shall contain:

- Unique booking UID.
- Human-readable booking reference.
- Customer identifier.
- Selected station.
- Number of players.
- Selected game.
- Selected accessories and quantities.
- Scheduled start time.
- Scheduled end time.
- Reserved duration.
- Applicable price quotation.
- Loyalty redemption preference.
- Booking status.
- Creation timestamp.
- Rescheduling history.

## 8.2 Booking validation

Before confirming a booking, the system must validate:

1. Customer identity.
2. Valid station selection.
3. Supported player count.
4. Valid start time.
5. Permitted booking duration.
6. Station availability.
7. Game compatibility.
8. Accessory compatibility and inventory.
9. Applicable pricing configuration.
10. Relevant café operating policies.

All validations must succeed before the booking is confirmed.

## 8.3 Booking time boundaries

Reservations shall use a start-inclusive and end-exclusive time interval.

A reservation ending at a particular time shall not conflict with another reservation starting at that same time.

Any additional preparation or turnover buffer must be explicitly configured if introduced.

## 8.4 Booking states

| State | Meaning |
|---|---|
| Confirmed | Reservation created and resources allocated |
| Live | Customer has checked in and the session has started |
| Completed | Session has ended and final billing is recorded |
| Cancelled | Reservation has been cancelled |
| No-show | Customer did not attend the reservation |

Rescheduling shall be represented as an operation and historical event, not as a replacement for the booking's primary lifecycle status.

## 8.5 State transitions

Permitted primary transitions shall include:

- Confirmed → Live.
- Confirmed → Cancelled.
- Confirmed → No-show.
- Live → Completed.

Any exceptional cancellation or termination of a live session must follow a defined operational and billing policy.

Completed, cancelled and no-show bookings must not be silently reopened.

---

# 9. Show-up and Check-in Management

## 9.1 Show-up window

The show-up window defines the permitted arrival delay relative to the scheduled booking start.

The duration shall be administrator-configurable.

## 9.2 Check-in eligibility

A customer may check in when:

- The booking is confirmed.
- The permitted arrival window has not expired.
- The reservation has not ended.
- The required resources are available.

The actual arrival and session start timestamps shall be recorded separately from the scheduled booking start.

## 9.3 Late arrival

When a customer arrives outside the permitted show-up window, the system shall identify the booking as requiring resolution.

The system may display available actions, including:

- Manual rescheduling.
- Waiting for a suitable future slot.
- Cancellation.
- No-show resolution.

The system must not automatically shift the reservation.

## 9.4 Show-up window expiry

Expiry of the show-up window does not independently authorize automatic rescheduling.

Whether an unattended reservation is automatically released, retained until administrator action or marked as a no-show shall be governed by an explicitly approved policy.

---

# 10. Rescheduling and Shifting

## 10.1 Definition

A shift is a manual change to the scheduled start and end times of an existing confirmed booking.

A successful shift shall retain the original booking identity.

## 10.2 Shift initiation

A shift may be initiated by:

- An authorized café administrator.
- The customer who owns the booking, when customer shifting is enabled and eligibility requirements are satisfied.

The system shall not initiate or confirm a shift automatically.

## 10.3 Maximum shift limit

The current policy permits one successful shift per booking.

The shift limit is shared between administrators and customers.

An administrator-initiated shift shall consume the same allowance as a customer-initiated shift.

Failed attempts, availability searches and unconfirmed selections shall not consume the allowance.

## 10.4 Shift eligibility

A booking may be shifted only when:

- Its status is confirmed.
- Rescheduling is enabled.
- The initiating actor is authorized.
- The successful shift limit has not been reached.
- The requested new time is valid.
- The entire original duration is available.
- All required resources remain compatible and available.

The current simulator supports shifting to a later start time. Earlier-time rescheduling is not part of the confirmed requirements.

## 10.5 Duration preservation
A shift must preserve the complete original reserved duration.

The system must not automatically shorten a booking to fit a partially available period.

Partial availability may be displayed for informational purposes.

## 10.6 Availability search

The system shall allow the initiating actor to search for available reservation periods from a selected date and time.

The search must not be restricted to the immediate next available slot.

The initiating actor shall be able to choose a suitable later slot within the permitted booking horizon.

Availability results shall distinguish between:

- Full-duration availability.
- Partial-duration availability.
- Unavailable periods.

Only full-duration results may be selected for a standard shift.

## 10.7 Shift resource validation

Before confirming a shift, the system shall revalidate:

- Station availability.
- Original player capacity.
- Selected game availability.
- Accessory compatibility.
- Accessory inventory throughout the new period.
- Booking duration.
- Applicable scheduling policies.

The original booking must be excluded from its own conflict check.

The current shift operation preserves the original station, game, player count and accessories. Resource transfers are not included in the confirmed shifting scope.

## 10.8 Shift confirmation

A shift shall be completed only after explicit confirmation by the initiating actor.

The system must revalidate availability at the time of confirmation.

Updating the reservation and releasing its original time allocation must occur as one indivisible operation.

If the shift fails, the original booking shall remain unchanged.

## 10.9 Shift identification

Every successful shift shall generate a unique shift UID.

Each shift record shall contain:

| Field | Requirement |
|---|---|
| Shift UID | Unique identifier for the shift event |
| Booking UID | Reference to the original booking |
| Previous start | Original scheduled start |
| Previous end | Original scheduled end |
| Updated start | New scheduled start |
| Updated end | New scheduled end |
| Initiator type | Administrator or customer |
| Initiator UID | Identity of the initiating actor |
| Timestamp | Time at which the shift was confirmed |
| Reason | Optional explanation |

The original booking UID must remain unchanged.

## 10.10 Unavailable full-duration slots

If the full duration is not available at the requested time, the system shall allow the initiating actor to:

- Search for another time.
- Select a suitable later full-duration slot.
- Wait until an appropriate slot becomes available.
- Cancel the booking.

The system must not automatically select an alternative slot or modify another customer's confirmed reservation.

Waiting does not itself reserve a future slot.

---

# 11. Session Management

## 11.1 Session information

The system shall distinguish between:

- Scheduled reservation start.
- Scheduled reservation end.
- Actual check-in time.
- Actual gaming start.
- Actual gaming end.
- Actual playing duration.
- Billable duration.

These values must not be treated as interchangeable.

## 11.2 Session completion

An authorized completion operation shall record the actual session end and calculate the final bill according to the applicable billing policy.

The completion operation must not be processed more than once for the same session.

Invalid duration inputs must be rejected rather than silently interpreted as a no-show.

## 11.3 Session overruns

A session exceeding its scheduled reservation must not interfere with another confirmed booking.

An extension may be considered as a future capability requiring availability validation, explicit confirmation and applicable pricing.

Automatic extensions are not part of the current confirmed scope.

## 11.4 Early departure

The system shall record actual playing duration when a customer leaves early.

The amount payable shall depend on the approved billing policy.

Early departure must not automatically imply a refund.

---

# 12. Cancellation and No-show Management

## 12.1 Cancellation

An authorized cancellation operation shall:

- Change the booking status.
- Release future resource allocations.
- Record the cancellation timestamp.
- Record the initiating actor.
- Preserve the booking history.
- Apply the relevant financial policy.

## 12.2 Cancellation configuration

The configuration system should support:

- Customer cancellation eligibility.
- Cancellation deadlines.
- Administrator cancellation permissions.
- Cancellation charges.
- Refund eligibility.
- No-show treatment.

Specific charges and refund percentages are not yet approved.

## 12.3 No-show

A no-show shall be recorded as a distinct outcome rather than as a completed gaming session.

No-show bookings shall not earn playing-time-based loyalty rewards.

The financial consequences of a no-show shall depend on the approved cancellation and payment policies.

---

# 13. Loyalty Management

## 13.1 Configurable loyalty programs

Loyalty programs shall be independently configurable entities.

The system must not be restricted to a fixed normal program and a specific premium-game program.

Administrators shall be able to configure multiple independent loyalty programs without modifying application source code.

## 13.2 Loyalty program configuration

Each program shall support:

| Configuration | Purpose |
|---|---|
| Program UID | Unique program identifier |
| Program name | Customer-facing label |
| Active status | Whether the program is enabled |
| Earning threshold | Eligible paid duration required |
| Reward quantity | Free duration awarded |
| Repeatability | Whether rewards can be earned repeatedly |
| Reward period | Period used for accumulation |
| Expiry policy | Validity of earned rewards |
| Eligible games | Games participating in the program |
| Eligible station types | Permitted station categories |
| Excluded resources | Resources excluded from eligibility |
| Redemption restrictions | Where rewards may be redeemed |

Monthly accumulation is the model represented in the current simulator. Other reward periods are proposed configuration capabilities.

## 13.3 Loyalty earning

Loyalty shall be earned from eligible completed paid gaming duration.

The following must not generate playing-time rewards:

- Cancelled bookings.
- No-show bookings.
- Waiting time.
- Free redeemed duration.
- Sessions excluded by the applicable loyalty program.

## 13.4 Repeatable rewards

A repeatable loyalty program shall issue rewards whenever the configured earning threshold is reached, subject to the applicable program rules.

A non-repeatable program shall issue its reward only once during the applicable reward period.

## 13.5 Independent loyalty balances

Each customer shall maintain a separate balance for each applicable loyalty program.

Paid duration and rewards from different programs must not be combined unless an explicit policy permits it.

## 13.6 Customer identity

Loyalty balances shall be associated with a permanent customer UID.

Customer names must not be used as unique loyalty identifiers.

## 13.7 Loyalty redemption

Before redeeming rewards, the system must validate:

- Customer ownership.
- Available reward balance.
- Reward validity.
- Applicable loyalty program.
- Resource eligibility.
- Redemption restrictions.

The system must prevent the same reward balance from being consumed more than once.

## 13.8 Loyalty ledger

Loyalty transactions shall be recorded as individual ledger events.

Supported event types should include:

- Reward earning.
- Reward redemption.
- Reward expiry.
- Reward release.
- Authorized adjustment.

Historical balances must not be recalculated solely from the current version of a loyalty configuration.
## 13.9 Loyalty and rescheduling

A shift must not independently earn or consume loyalty rewards.

If the updated reservation crosses a reward expiry or eligibility boundary, the applicable loyalty redemption must be revalidated.

## 13.10 Loyalty pricing restrictions

The following policies require explicit approval:

- Whether rewards earned on lower-priced stations may be redeemed on higher-priced stations.
- Whether free gaming duration covers accessory charges.
- Whether free gaming duration covers premium game charges.
- Whether game-specific programs override station or accessory exclusions.
- Whether reward balances are reserved at booking or consumed at session completion.
- Whether earning is based on actual paid playing duration or billable reserved duration.

---

# 14. Availability Engine

## 14.1 Centralized availability validation

Booking creation and rescheduling shall use a common availability engine.

Availability logic must not be implemented independently with inconsistent rules across different interfaces.

## 14.2 Availability calculation

The engine shall evaluate:

- Resource activation status.
- Station capacity.
- Reservation conflicts.
- Shared accessory inventory.
- Game compatibility.
- Operating hours.
- Booking duration restrictions.
- Applicable scheduling configuration.

## 14.3 Continuous availability

A resource must remain available throughout the entire requested reservation period.

Availability at the requested start time alone is insufficient.

## 14.4 Partial availability

The engine shall identify the continuous available duration beginning at a requested start time.

Partial availability may be returned for display purposes but shall not authorize a shift that requires a longer duration.

## 14.5 Concurrent operations

The final reservation operation must prevent two simultaneous requests from allocating the same exclusive resource or exceeding shared inventory.

An availability result displayed earlier must not be treated as a guaranteed reservation.

---

# 15. Roles and Permissions

## 15.1 Administrator

An authorized administrator shall be able to:

- Manage café configurations.
- Manage stations, accessories and games.
- Configure pricing.
- Configure loyalty programs.
- Create and manage reservations.
- Perform check-in and session completion.
- Initiate eligible shifts.
- Cancel reservations.
- Review booking and shift history.

## 15.2 Customer

A customer shall be able to:

- View available stations.
- View applicable pricing.
- Create eligible bookings.
- View their own reservations.
- View their own loyalty balances.
- Search alternative reservation times.
- Initiate an eligible shift when permitted.
- Cancel bookings when permitted.

Customers must not modify café configuration or another customer's reservations.

## 15.3 Permission enforcement

Permissions must be enforced by the application backend.

Hiding an interface control is not sufficient authorization enforcement.

Administrator permissions must not bypass resource integrity or the applicable successful shift limit.

---

# 16. Data and Audit Requirements

The system shall maintain independently identifiable records for:

| Entity | Purpose |
|---|---|
| Customer | Customer identity and ownership |
| Station type | Configurable equipment category |
| Station | Individual bookable resource |
| Accessory | Shared inventory resource |
| Game | Configurable gaming offering |
| Pricing policy | Applicable pricing rules |
| Booking | Original reservation identity |
| Shift event | Rescheduling history |
| Session | Actual gaming activity |
| Loyalty program | Reward configuration |
| Loyalty ledger entry | Reward transaction history |
| Configuration version | Historical policy reference |
| Audit event | Operational change history |

All significant operations shall record the initiating actor and timestamp.

Historical records must remain accessible after related resources are renamed, deactivated or archived.

---

# 17. Functional Interface Requirements

## 17.1 Configuration interface

The configuration interface shall provide management controls for:

- General café policies.
- Station types and stations.
- Accessories and inventory.
- Games and compatibility.
- Pricing configurations.
- Booking and rescheduling policies.
- Show-up windows.
- Loyalty programs.

## 17.2 Booking interface

The booking interface shall display:

- Available stations.
- Supported player counts.
- Compatible games.
- Compatible accessories.
- Available reservation periods.
- Itemized price quotation.
- Applicable loyalty benefits.
- Booking confirmation controls.

## 17.3 Booking management interface

The management interface shall display:

- Booking UID and reference.
- Customer information.
- Reserved resources.
- Scheduled duration.
- Current status.
- Show-up eligibility.
- Remaining shift allowance.
- Shift history.
- Permitted operational actions.

## 17.4 Rescheduling interface

The rescheduling interface shall provide:

- Original reservation details.
- Original reserved duration.
- Date and time selection.
- Future availability search.
- Full and partial availability indicators.
- Manual selection of an eligible slot.
- Explicit shift confirmation.
- Shift UID after successful completion.

Unavailable actions shall provide meaningful explanations.

## 17.5 Loyalty interface

The loyalty interface shall display:

- Active loyalty programs.
- Eligible paid duration.
- Progress toward the next reward.
- Earned rewards.
- Redeemed rewards.
- Available balance.
- Expiry information.
- Transaction history.

---

# 18. Acceptance Criteria

The implementation shall satisfy the following minimum business logic tests.

| ID | Test scenario | Expected behaviour |
|---|---|---|
| BK-01 | Valid station reservation | Booking confirmed |
| BK-02 | Overlapping station reservation | Rejected |
| BK-03 | Adjacent non-overlapping reservations | Allowed |
| BK-04 | Player count exceeds capacity | Rejected |
| BK-05 | Inactive station selected | Rejected |
| BK-06 | Invalid booking duration | Rejected |
| BK-07 | Missing required price | Rejected |
| AC-01 | Compatible accessory available | Allowed |
| AC-02 | Incompatible accessory selected | Rejected |
| AC-03 | Shared inventory exhausted | Rejected |
| AC-04 | Inventory exhausted midway through reservation | Rejected |
| GM-01 | Compatible active game | Allowed |
| GM-02 | Incompatible game | Rejected |
| PR-01 | Add-on pricing | Correctly added |
| PR-02 | Replacement pricing | Correct base price selected |
| PR-03 | Negative pricing configuration | Rejected |
| PR-04 | Increased billable duration under unchanged tariff | No unintended price decrease |
| PR-05 | Pricing changed after confirmation | Historical quote preserved |
| SU-01 | Arrival within show-up window | Check-in permitted |
| SU-02 | Arrival outside show-up window | Manual resolution required |
| SH-01 | Immediate full-duration slot available | Manual shift permitted |
| SH-02 | Only partial duration available | Shift rejected |
| SH-03 | Later full-duration slot selected | Shift permitted |
| SH-04 | Earlier eligible alternative exists | Later selection still permitted |
| SH-05 | Accessory unavailable during shifted period | Shift rejected |
| SH-06 | Shift overlaps its own original reservation | Own reservation excluded from conflict check |
| SH-07 | Failed shift attempt | Original booking preserved |
| SH-08 | Successful shift | Unique shift UID generated |
| SH-09 | Second successful shift attempted | Rejected |
| SH-10 | Customer shifts after administrator has shifted | Rejected |
| SH-11 | Availability search without confirmation | Booking unchanged |
| SH-12 | Slot becomes unavailable before confirmation | Shift rejected |
| SH-13 | Show-up window expires | No automatic shift |
| LY-01 | Eligible paid session completed | Loyalty progress recorded |
| LY-02 | Cancelled booking | No playing-time reward |
| LY-03 | Free redeemed duration | No additional earning |
| LY-04 | Separate loyalty programs | Independent balances |
| LY-05 | Expired reward redemption | Rejected |
| LY-06 | Duplicate reward redemption | Rejected |
| CF-01 | New station type configured | No source-code change required |
| CF-02 | New premium game configured | No source-code change required |
| CF-03 | New loyalty program configured | No source-code change required |
| CF-04 | Invalid configuration submitted | Rejected |
| CF-05 | Configuration change conflicts with reservation | Explicit resolution required |
| AU-01 | Resource renamed | Historical records preserved |
| AU-02 | Unauthorized customer shift | Rejected |

---

# 19. Pending Business Policy Decisions

The following decisions must be finalized before the affected functionality is released.

| Policy | Decision required |
|---|---|
| Billing basis | Reserved duration or actual playing duration |
| Billing increments | Applicable rounding and duration charging rules |
| Late check-in | Full duration or remaining scheduled duration within show-up window |
| Show-up expiry | Automatic release or manual resolution |
| Customer shifting | Eligibility, deadlines and permission conditions |
| Shift pricing | Preserve original quotation or reprice |
| Cancellation | Charges, refund rules and eligibility |
| No-show | Financial consequences |
| Session extensions | Availability, permissions and pricing |
| Loyalty redemption | Cross-station and cross-price eligibility |
| Loyalty add-ons | Whether rewards cover games and accessories |
| Loyalty timing | Reservation or consumption of reward balances |
| Loyalty precedence | Treatment of conflicting program eligibility rules |
| Multiple replacement prices | Deterministic precedence across billing durations |
| Configuration changes | Effective dates and treatment of existing reservations |

Pending policies must not be silently resolved through arbitrary hardcoded defaults.

---

# 20. Implementation Boundaries

The current specification excludes:

- Multi-station bundles.
- Automatic booking rescheduling.
- Automatic selection of alternative reservation slots.
- Automatic shortening of shifted reservations.
- Multiple successful shifts under the current policy.
- Hardcoded game-specific pricing or loyalty logic.

Payment gateway implementation, accounting integrations, multi-branch operations and infrastructure architecture require separate specifications.

---

# 21. Definition of Done

The business logic implementation shall be considered complete when:

1. Administrators can configure supported café resources and policies without source-code modifications.
2. Booking and rescheduling operations enforce continuous resource availability.
3. Pricing calculations are deterministic and explainable.
4. Every successful shift is manually confirmed, uniquely identified and historically traceable.
5. The configured shift limit is consistently enforced across all authorized actors.
6. Loyalty programs operate independently through configurable eligibility and reward rules.
7. Historical bookings and transactions remain intact after configuration changes.
8. All applicable acceptance criteria pass.
9. Pending business policies affecting the release have been explicitly approved.
10. No unresolved configuration or billing ambiguity is silently replaced by hardcoded assumptions.

**End of specification.**
