# Software Requirements Specification: Queue and Service Management System

| Item | Value |
|---|---|
| Course | CPE 334, Group Project, Theme 9 |
| Team | Rattathamnoon Buranapattana (67070501037, TauForge), Lappawat Laohasoot (67070501039, MacOverlorD) |
| Version | 0.4 (Lab 7 change CR-01 over the Deliverable 2 baseline 0.3; Sprint 1 baseline was 0.1) |
| Date | 26 Nov 2026 |
| Status | Current for release candidate `v0.2.0-rc1`. Sprint 1 and Sprint 2 requirements are delivered; Sprint 3 requirements are partly delivered (FR-20) or planned (section 11). |

## 1. Stakeholder problem and context

A university faculty runs a **Student Service Center** with walk-in counters (document requests, registration problems, payment slips). Today students take a paper ticket and wait without knowing their position, staff call numbers by voice, and nobody can tell afterwards how many people were served or skipped.

The faculty wants a web system where a student joins a service queue from a phone or laptop, sees their ticket number and position, and is called in order. Counter staff call, serve and complete entries in a controlled order. A public screen near the counters shows who is being served without revealing personal data.

The central workflow is a **waiting line**. Booking an appointment in advance is not part of this product.

## 2. Actors and responsibilities

| Actor | Role in system | Responsibilities |
|---|---|---|
| Customer | `CUSTOMER` | Logs in, chooses an open service queue, joins it, tracks own ticket and status. Later: cancels own waiting entry. |
| Operator | `OPERATOR` | Counter staff. Logs in, sees entries of the queues assigned to them, calls the next customer, starts and completes service. Later: marks no-shows, opens/closes queues. |
| Public viewer | none (anonymous) | Reads the public display of a queue: current number being served and waiting count. Cannot see any personal data. |
| Seed/maintainer | none (developer) | Creates demo accounts, queues and operator assignments through the documented seed script. There is no admin UI in this product. |

One account has exactly one role. Accounts are seeded; there is no self-registration.

## 3. Scope

### 3.1 In scope (whole product)

- Login, logout and current-user identity with a server-side session.
- Service queues, each representing one service, with operators assigned to specific queues.
- Joining a queue with a safely generated ticket number.
- Customer view of own ticket, status and position in line.
- Operator workflow: call next, start serving, complete; later cancel, no-show, open/close queue.
- Entry history (who changed which status and when).
- Public queue display with limited, non-private information.
- Later sprints: multiple counters per queue, a priority policy, and service summaries.

### 3.2 Exclusions

- Advance appointment booking or time slots.
- Real SMS, email, LINE or push notifications. Status is seen in the app.
- Payments.
- Self-registration, password recovery, email verification, admin user management UI.
- Multiple roles per account.
- Real-time sockets. The UI refreshes by polling.
- Integration with any external university system. All data is synthetic.

## 4. Functional requirements

Sprint column shows where the requirement is first delivered and verified. Detailed acceptance criteria live in the feature contracts under `docs/sprints/`.

| ID | Requirement | Actor | Sprint |
|---|---|---|---|
| FR-01 | The system shall let a seeded user log in with email and password and start a session. | All users | 1 |
| FR-02 | The system shall let a logged-in user log out, ending the session so it can no longer be used. | All users | 1 |
| FR-03 | The system shall return the current user's id, name and role for a valid session. | All users | 1 |
| FR-04 | The system shall list service queues with name, service, open/closed state, waiting count and waiting limit. | Customer | 1 (limit: CR-01) |
| FR-05 | The system shall let a customer join an open queue that is not full (BR-15) and receive a ticket number and `waiting` status. | Customer | 1 (not full: CR-01) |
| FR-06 | The system shall show a customer their own entries with ticket number, status, and number of people ahead while waiting. | Customer | 1 |
| FR-07 | The system shall show an operator the active entries (waiting, called, serving) of each queue assigned to them, in queue order. | Operator | 1 |
| FR-08 | The system shall let an operator call the next waiting entry of an assigned queue, changing it to `called`. | Operator | 1 |
| FR-09 | The system shall let an operator start service on a called entry, changing it to `serving`. | Operator | 1 |
| FR-10 | The system shall let an operator complete a serving entry, changing it to `completed`. | Operator | 1 |
| FR-11 | The system shall record every status change of an entry with old status, new status, acting user and time. | System | 1 |
| FR-12 | The system shall provide a public display for a queue showing queue name, the ticket number currently called or serving, the waiting count, and whether the queue is full. | Public viewer | 1 (API), 2 (screen), full flag: CR-01 |
| FR-13 | The system shall let a customer cancel their own entry while it is waiting. | Customer | 2 |
| FR-14 | The system shall let an operator mark a called entry as no-show. | Operator | 2 |
| FR-15 | The system shall let an operator open and close an assigned queue for new joins, and set or remove its waiting limit. | Operator | 2 (limit: CR-01) |
| FR-16 | The system shall show an operator one console covering all their assigned queues. | Operator | 2 |
| FR-17 | The system shall provide a public display screen that refreshes automatically. | Public viewer | 2 |
| FR-18 | The system shall support several counters serving the same queue at the same time. | Operator | 3 |
| FR-19 | The system shall apply a defined priority policy when choosing the next entry. | System | 3 |
| FR-20 | The system shall show per-queue service summaries for a chosen day: served, cancelled, no-show counts and average waiting time. | Operator | 3 |

## 5. Business rules

| ID | Rule | Sprint |
|---|---|---|
| BR-01 | A customer may hold at most one active entry (`waiting`, `called` or `serving`) in the same queue. A second join is rejected. | 1 |
| BR-02 | Ticket numbers are unique within a queue, increase by one per join, and are never reused, including under concurrent joins. | 1 |
| BR-03 | "Call next" always selects the waiting entry with the lowest ticket number. An operator cannot call a specific entry out of order. | 1 |
| BR-04 | Only these transitions are allowed: `waiting -> called`, `called -> serving`, `serving -> completed`. Sprint 2 adds `waiting -> cancelled` and `called -> no_show`. Any other transition is rejected and the entry is unchanged. | 1 (2) |
| BR-05 | A counter may have at most one entry in `called` or `serving` at a time; a queue with several counters may have one per counter. Calling next to a busy counter is rejected (`COUNTER_BUSY`) and PostgreSQL enforces it with a partial unique index. (Sprint 1 and 2: one per queue. Revised per counter by F-12a.) | 1 |
| BR-06 | An operator may view and act only on queues assigned to them. | 1 |
| BR-07 | A customer may view only their own entries. Another customer's entry is not returned. | 1 |
| BR-08 | The public display never returns customer names, emails or ids. | 1 |
| BR-09 | Only customers can join queues. Only operators can call, start, complete, mark no-show or open/close queues. | 1 |
| BR-10 | A closed queue rejects new joins. Entries already in it can still be served. | 1 |
| BR-11 | `completed`, `cancelled` and `no_show` are final. A final entry cannot change status. After a final status, the customer may join the same queue again. | 1 |
| BR-12 | Only the owner can cancel, and only while the entry is `waiting`. | 2 |
| BR-13 | No-show can be marked only on a `called` entry, only by an operator assigned to its queue. | 2 |
| BR-14 | Only an operator assigned to the queue may mark a waiting entry as priority (customers cannot). Call next takes waiting priority entries before normal ones; within the same class, BR-03 order applies. After 3 consecutive priority calls in a queue, the next call takes the head normal entry if one is waiting. (Team decision 25 Nov 2026, Q-04; contract F-12.) | 3 |
| BR-15 | A queue may have a waiting limit from 1 to 200, or none. When the number of `waiting` entries equals the limit, a join is rejected (`QUEUE_FULL`) and uses no ticket number. Only `waiting` entries count; a place opens when one is called or cancelled. A closed queue gives `QUEUE_CLOSED` first, and a duplicate active entry gives `DUPLICATE_ACTIVE_ENTRY` before `QUEUE_FULL`. Lowering the limit removes no entry. Only an operator assigned to the queue sets the limit. (Lab 7 change request CR-01, #82, approved by both team members on 26 Nov 2026.) | CR-01 |

## 6. Non-functional requirements

| ID | Requirement and measurable target | Verification | Sprint |
|---|---|---|---|
| NFR-01 | Security: every protected endpoint returns 401 to an unauthenticated request and the body contains no private data. | API tests on each protected route | 1 |
| NFR-02 | Security: passwords are stored only as bcrypt hashes (cost 10 or more) and no endpoint returns a hash. | DB test on seeded users, API response tests | 1 |
| NFR-03 | Integrity under concurrency: 50 simultaneous joins to one queue produce 50 entries with 50 distinct consecutive numbers. | Integration test against PostgreSQL | 1 |
| NFR-04 | Integrity: the database itself rejects a second active entry for the same customer and queue, even if application checks are bypassed. | DB-level test inserting directly | 1 |
| NFR-05 | Session: a session expires 8 hours after login, and after logout the old cookie gets 401. | API tests | 1 |
| NFR-06 | Persistence: queue data survives an API restart (and, from Lab 5, a redeployment). | Integration test that restarts the app; Lab 5 deployment check | 1 (5) |
| NFR-07 | Configuration: no real secret is committed; all settings come from environment variables listed in `.env.example`. | PR review checklist, secret scan before release | 1 |
| NFR-08 | Usability: every screen shows loading, empty and error states; a customer's status view refreshes at least every 10 seconds. | E2E test and manual check | 1 |
| NFR-09 | Deployability: the app builds into Docker images and runs on GCP with a managed PostgreSQL database. | Lab 5 pipeline evidence | 2 (Lab 5) |
| NFR-10 | Performance: queue operations respond in under 500 ms at the 95th percentile with 200 active entries on the deployed environment. | Scripted timing test | 3 |
| NFR-11 | Test quality: server domain and service modules reach at least 80% line coverage. | Coverage report in CI | 3 |

## 7. Assumptions

- A-01: Demo data is enough: about 4 customers, 2 operators, 2 to 3 queues, seeded by script.
- A-02: All times are stored in UTC and shown in Asia/Bangkok time.
- A-03: Customers use a modern browser; no native mobile app.
- A-04: Queue and operator assignments change rarely, so the seed script is enough to manage them in Sprints 1 and 2.
- A-05: Ticket numbers restart only when a new queue is created; there is no daily reset in Sprint 1.

## 8. Decisions

Recorded in `CLAUDE.md` section 3 and repeated here as the requirement baseline.

| ID | Decision | Affects |
|---|---|---|
| D-01 | Stack: React + TypeScript + Vite, Express + TypeScript, Prisma, PostgreSQL. | All |
| D-02 | Two roles, seeded accounts only. | FR-01, BR-09 |
| D-03 | First come first served by ticket number. | BR-03 |
| D-04 | One queue is one service; operators are assigned to queues. | BR-06 |
| D-05 | One active entry per customer per queue. | BR-01 |
| D-06 | Status flow `waiting -> called -> serving -> completed`; cancel and no-show in Sprint 2. | BR-04 |
| D-07 | Call next takes the head of the line only. | BR-03 |
| D-08 | One called or serving entry per queue (single counter) until Sprint 3. **Retired by F-12a**: one per counter (BR-05). | BR-05 |
| D-09 | Ticket numbers per queue, atomic, never reused. | BR-02 |
| D-10 | bcrypt hashes, DB-stored session, httpOnly cookie, 8 h expiry, logout deletes session. | FR-01..03, NFR-02, NFR-05 |
| D-11 | Public display shows queue name, current number, waiting count only. | FR-12, BR-08 |
| D-12 | Atomic counter on the queue row plus `UNIQUE(queueId, number)`. | BR-02, NFR-03 |
| D-13 | Partial unique index for active entries, raw SQL in the migration, proven by a DB test. Every later migration must be checked for an accidental `DROP INDEX` (Mac's review on PR #14). | BR-01, NFR-04 |
| D-14 | At most one open PR per student; merge in planned order. | Process |

### 8.1 Decisions added in Sprint 2 and Sprint 3

Made while writing the Sprint 2 and Sprint 3 contracts; each is stated in the contract named in the last column.

| ID | Decision | Affects | Contract |
|---|---|---|---|
| D-15 | Cancel is owner-only and only while `waiting`. Another customer's entry, a missing id and a malformed id all return 404, so existence is not revealed. Wrong status is 409 `INVALID_TRANSITION`. | FR-13, BR-07, BR-12 | F-09 |
| D-16 | No-show frees the counter (BR-05) so Call next works again. Cancel and call-next on the same entry are serialized by a queue-row lock, so exactly one wins. | FR-14, BR-05, BR-13 | F-09 |
| D-17 | Closing a queue only blocks new joins; entries inside stay and can be served, cancelled or marked no-show. The console keeps the selected queue in the URL (`?queue=<id>`). | FR-15, FR-16, BR-10, Lab 6 #55 | F-10 |
| D-18 | The public display screen is a page `/display/:queueId` that polls the F-07 API every 10 s. It shows only the F-07 fields. | FR-17, BR-08 | F-11 |
| D-19 | A service summary day is a calendar day in Asia/Bangkok (UTC+07:00), end exclusive. Average waiting time is the mean of (called time minus join time) over entries called that day, in whole seconds. | FR-20 | F-13 |
| D-20 | Priority policy (Q-04, decided by the team, the TA was not asked): operator-marked priority, priority first, at most 3 priority calls in a row. | FR-19, BR-14 | F-12b |
| D-21 | Counters (built in F-12a): BR-05 is enforced per counter by a partial unique index; `QUEUE_BUSY` is replaced by `COUNTER_BUSY`; the second seeded counter is on Student Affairs. | FR-18, BR-05 | F-12 (planned) |
| D-22 | Waiting limit (CR-01): `Queue.maxWaiting` nullable with a database check 1..200; the join checks it after the insert under the same queue-row lock (D-12), so concurrent joins never exceed it and a refused join rolls back its number; set through the existing F-10 PATCH. | FR-04, FR-05, FR-15, BR-15 | `docs/maintenance/cr-01-queue-capacity.md` |

## 9. Open questions

| ID | Question | Proposed answer | Status |
|---|---|---|---|
| Q-01 | Is the Student Service Center context acceptable for Theme 9? | Yes, it is a service counter with a waiting line. | Accepted by the team; used in Deliverable 1 and Lab 6 without objection. The TA was never asked a direct question. |
| Q-02 | Counter field name: `nextNumber` (number to hand out next) or `lastNumber` (last number handed out)? Prisma `increment` returns the value after the update (Mac's review on PR #14). | Use `lastNumber`; the returned value is the new ticket number. | Closed: `lastNumber` confirmed in the F-04 contract |
| Q-03 | Should the public display need login? | No, it is public but returns no private data (BR-08). | Resolved: implemented in F-07 and F-11, tested (TEST-F07-02, TEST-F11-03) |
| Q-04 | Priority policy for Sprint 3 (for example accessibility needs)? | Operator-marked priority, priority first, at most 3 priority calls in a row (BR-14). Decided by both team members on 25 Nov 2026 (the TA was not asked): the Theme 9 brief (`group_work_specs_v1.pdf`, Theme 9, "Later sprints") lists "priority policy if applicable"; operator marking prevents customers from self-declaring priority. See F-12 contract section 9. | Resolved 25 Nov 2026 (team decision) |
| Q-05 | Should ticket numbers reset daily? | No. Numbers never reset (BR-02). Summaries group by the day of the status-change events, not by ticket number (D-19). | Resolved 25 Nov 2026 |

## 10. Revision history

| Version | Date | Change | Author |
|---|---|---|---|
| 0.1 | 5 Nov 2026 | First baseline for Deliverable 1 | TauForge |
| 0.2 | 25 Nov 2026 | BR-14 priority policy defined and Q-04 resolved by team decision (was "to be defined with the TA"); see F-12 contract section 3 | MacOverlorD |
| 0.3 | 25 Nov 2026 | Deliverable 2 baseline: status of every requirement (section 11), decisions D-15..D-21, Q-01, Q-03 and Q-05 settled, D-08 marked for retirement. Requirement text unchanged except BR-14 (0.2). | TauForge |
| 0.4 | 26 Nov 2026 | Lab 7 change request CR-01 (#82): FR-04, FR-05, FR-12 and FR-15 revised, BR-15 and D-22 added; section 11 row added. Written and reviewed before the code change. | TauForge |

## 11. Requirement status at Deliverable 2 (release candidate `v0.2.0-rc1`)

"Delivered" means implemented on `main` at the tag and verified by executed tests (results in `docs/traceability.md`). "Planned" means a contract exists but no code or test has run.

| Status | Requirements |
|---|---|
| Delivered in Sprint 1 | FR-01..FR-12 (FR-12 as the API), BR-01..BR-11 (BR-05 per queue), NFR-01..NFR-07 |
| Delivered in Sprint 2 | FR-12 (screen), FR-13..FR-17, BR-04 (Sprint 2 transitions), BR-12, BR-13 |
| Delivered in Lab 5 | NFR-09, NFR-06 (redeployment part) |
| Delivered early from Sprint 3 | FR-20 (service summaries API; the summary screen is planned) |
| Built in F-12a and F-12b (Final Delivery, tests pass on the feature branches; final version pending the release) | FR-18, FR-19, BR-05 (per counter), BR-14 |
| Planned (Sprint 3, contract written) | NFR-10, NFR-11, and the hardening items in `docs/sprints/sprint-3/hardening.md` |
| Changed by Lab 7 CR-01 (approved 26 Nov 2026; planned until the CR-01 code PR merges) | FR-04, FR-05, FR-12, FR-15 (revised text), BR-15 (new) |
| Partial (its own status, not repeated above) | NFR-08: the end-to-end checks pass; the manual loading-state check is not yet recorded |

