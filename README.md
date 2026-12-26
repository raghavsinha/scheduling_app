# Scheduling App — notes for Claude

This file is a working memory for future sessions. It explains what the app is meant to be, then describes everything that exists. It describes behaviour in words and points at files; read the files for the code itself. Last updated 2026-12-20.

---

## Part 1 — The plan

### What the app is

A staff-scheduling backend for restaurants and similar shops (the demo seed is a tea shop). One person owns a store, admins build weekly shift schedules for the store, and employees say when they can work and trade shifts with each other after a schedule is published.

### The intended workflow

1. **Set up the store.** An owner creates a store and becomes its first admin. Users are added as ADMIN or EMPLOYEE members. Removing someone archives the membership; history is never deleted.
2. **Describe the work.** Admins define *work types* (roles such as Teamaker or Cashier) and say which members are qualified for which work types. They define *shift types* (Morning, Close…) with a start and end time per weekday.
3. **Describe a typical week.** A *weekly template* says, for each weekday, shift type and work type, how many people are needed. One template per store may be the default.
4. **Collect availability.** Admins open an *availability period* (a date range). Employees submit either exact time ranges per date (TIME mode) or the shift types they would like per weekday (SHIFT mode), plus how many shifts they would like.
5. **Build the schedule.** An admin creates a draft schedule made of one or more Monday-start weeks, each optionally generated from a template. Generation creates seven days per week and one empty slot (an unassigned shift assignment) per required person. Admins fill slots, add extra ones, or edit hours. The schedule builder shows who is eligible for each slot and flags availability and preference mismatches. A validation pass lists blocking errors and advisory warnings.
6. **Publish.** Once published, the schedule is frozen for admins: assignment edits are only allowed on drafts.
7. **Covers and swaps.** On a published schedule, an employee can ask someone to take a shift (COVER) or to trade shifts (SWAP). A request can be open to anyone qualified or directed at one person. The recipient accepts or declines. The requester can redirect, reopen or cancel it. Every step is logged as an event.

### Design principles

- **Every row belongs to a store**, and every query filters by store ID, so stores never see each other's data.
- **Archive, don't delete**, for anything history might refer to: members, work types, shift types, templates. Hard deletes are only allowed when nothing references the record (an empty store, a draft schedule with no cover requests, an availability period with no submissions).
- **Availability is advisory, qualification and overlap are hard rules.** A missing availability submission means "unknown", never "unavailable".
- **Calendar dates are stored as UTC midnight and times of day as times on 1970-01-01 UTC**, so the server's timezone never matters. Overnight shifts (end before start) are not supported anywhere.
- **Transport-agnostic handlers.** Each operation is a plain async function that takes a database client and an input object and returns a view object. The HTTP layer in `src/api/` is a thin shell over them.
- **Target hosting: AWS, mostly serverless.** One Lambda behind API Gateway will run the whole Fastify app, with routing inside Fastify. Cognito will handle sign-in, through API Gateway's JWT authorizer. Where Postgres is hosted is still undecided.

### What is not built yet

- No real authentication yet. The API learns the caller through a development-only header; Cognito will replace it. There is no Lambda entry point yet either.
- No user sign-up or password handling beyond the seed, which writes an Argon2 hash.
- Some statuses exist in the schema but nothing uses them yet: cover request PENDING_ADMIN and EXPIRED, and schedule ARCHIVED.
- No admin approval step for covers, no notifications, no request expiry, no automatic schedule filling.
- Permissions inside the handlers are uneven. Many configuration handlers don't check who is acting; the API layer's route guards supply those checks (see the HTTP API section).

---

## Part 2 — What is built

### Stack and tooling

- Node with TypeScript 6 (strict, compiled to CommonJS), configured in `tsconfig.json`. The build output goes to `dist/`, which git ignores.
- Prisma 7.10 with the `@prisma/adapter-pg` driver adapter on PostgreSQL 17. Prisma settings, including the seed command, live in `prisma.config.ts`. The datasource URL comes from `DATABASE_URL` in `.env`.
- `docker-compose.yml` runs Postgres 17 with user, password and database all named `scheduler`, plus a named volume. The local `.env` currently points at a database called `scheduler_validation`, not `scheduler`.
- Jest 30 with ts-jest. The config is `jest.config.cjs`, and tests are the `*.spec.ts` files under `src/`. Unit tests use `jest-mock-extended` deep mocks of the Prisma client, never a real database.
- npm scripts in `package.json`: dev (local API server), start (the compiled server), build, typecheck, test, test:watch, db:generate, db:migrate, db:seed. The DB smoke scripts in `src/dev/` run directly with tsx.
- State as of the last session: typecheck and build pass, all 122 unit tests pass (102 handler tests and 20 API tests), and the concurrency and API smoke scripts pass against a real Postgres.

### Recovery history

The project was rebuilt from 13 recovered ZIP batches. `recovery/` holds each batch's manifest, the original project tree listing and `MERGE_INVENTORY.json`. `RECOVERY_VALIDATION_REPORT.md` records how the batches were merged and what was unverified at the time. Since then the build, the tests and the DB smoke tests have all been run successfully, so the report's "not verified" warnings are out of date. Some modules are reconstructions rather than the original code; the batch manifests say which.

### Repository layout

- `prisma/schema.prisma` holds the full data model. `prisma/migrations/` holds the migrations, and `prisma/seed.ts` holds the demo data.
- `src/database/` holds the Prisma client singleton and the client type aliases.
- `src/common/errors/` holds the three error classes.
- `src/domain/` holds the plain view types that handlers return.
- `src/handlers/<area>/` holds the business operations, one file per operation. Each area also has a mapper (database row to domain view), sometimes a utils or validation file, and a spec file.
- `src/handlers/shared.ts` holds helpers used across areas.
- `src/test/database.mock.ts` holds the mock-database factory for unit tests.
- `src/dev/` holds the DB smoke-test scripts that run against a real database.

### Database model (`prisma/schema.prisma`)

All IDs are UUIDs. Column and table names are snake_case through Prisma mappings. Every store-owned table has a store ID column.

- **Enums.**
  - UserType: ADMIN, EMPLOYEE.
  - DayType: MONDAY to SUNDAY.
  - ScheduleStatus: DRAFT, PUBLISHED, ARCHIVED.
  - CoverRequestStatus: OPEN, PENDING_USER, PENDING_ADMIN, ACCEPTED, DECLINED, CANCELLED, EXPIRED.
  - CoverRequestType: COVER, SWAP.
  - AvailabilityEntryMode: TIME, SHIFT.
- **User.** The global identity: unique username and unique email, a password hash, a name and an optional phone number. Not tied to any store.
- **Store.** A name and an owner user.
- **StoreUser.** A membership. Its primary key is store plus user. It has a user type, a joined date and an archived date; a set archived date means the member was removed.
- **WorkType.** A store-scoped role. Its name is unique per store. It has a description, a display order and an archived flag.
- **StoreUserWorkType.** A qualification: store, user and work type together form the key. A foreign key to the membership (added in the second migration) guarantees a qualification only exists for an existing membership.
- **ShiftType.** A store-scoped shift name, unique per store, with an archived flag.
- **ShiftTypeDayTime.** A shift type's start and end time on one weekday, at most one per shift type per weekday.
- **WeeklyTemplate.** A store-scoped name (unique per store) with a default flag and an archived flag.
- **WeekShiftRequirement.** Belongs to a template. It says how many people a weekday, shift type and work type combination needs, and that combination is unique within the template.
- **Schedule.** Has a status, a creator, an optional publisher and the publish time.
- **ScheduleWeek.** Belongs to a schedule. It has a Monday start date (unique within the schedule) and an optional source template.
- **ScheduleDay.** Belongs to a week. It has a date (unique within the week), its weekday, admin notes and employee notes.
- **ShiftAssignment.** A slot on a day: an optional employee (empty means an unfilled slot), a work type, an optional shift type, exact start and end times, and who assigned it. The shift type is optional so exact hours survive if the template link is broken.
- **AvailabilityPeriod.** A store date range with an entry mode and an open flag. A store plus start and end dates is unique, and the handlers also forbid overlapping periods.
- **UserAvailability.** One employee's submission for one period (unique per period and user), with an optional preferred number of shifts.
- **DayAvailability.** A time range on a date, belonging to a submission.
- **AvailabilityShiftPreference.** A weekday and shift type pair the employee prefers, belonging to a submission and unique within it.
- **CoverRequest.** Has a source assignment, an optional swap-target assignment, a type, the requester, an optional covering user, a status, and created and resolved timestamps. A partial unique index (named `cover_requests_one_active_per_assignment`) allows at most one request per source assignment whose status is OPEN, PENDING_USER or DECLINED. It uses Prisma's `partialIndexes` preview feature, which is enabled in the generator block.
- **CoverRequestEvent.** An audit row with the request, the acting user, a free-text event type (CREATED, DECLINED, REDIRECTED, MADE_OPEN, ACCEPTED, CANCELLED) and a timestamp.

No relation cascades on delete. Handlers that delete things remove child rows themselves, in foreign-key order, inside a transaction.

### Migrations (`prisma/migrations/`)

1. `20260923125309_recovered_baseline`: the whole schema, rebuilt during recovery. The original migration history was lost, so apply it only to an empty database.
2. `20260923130357_add_store_user_work_types_relation`: adds the foreign key from qualifications to memberships.
3. `20261220120000_one_active_cover_request_per_assignment`: adds the partial unique index on cover requests. It fails if a database already holds duplicate unresolved requests; cancel the extras first. It has been applied to the local `scheduler_validation` database.

### Seed (`prisma/seed.ts`)

Development-only and idempotent: it uses upserts, so it can be re-run. It creates four users, all with the password `password123` hashed with Argon2:

- alice.admin (Alice Chen), the owner and admin;
- bob (Bob Martinez), carol (Carol Patel) and david (David Kim), employees.

It also creates the store "Sample Tea Shop" with all four as members, a Teamaker work type that Alice, Bob and David are qualified for (the cover smoke tests need two non-admin employees who share a qualification), and a Morning shift type with times on all seven days. Never run it against production.

### Infrastructure files

- `src/database/prisma.client.ts` loads `.env` and exports a single shared Prisma client built on the pg driver adapter. The dev scripts use it; handlers receive a client as a parameter instead.
- `src/database/database-client.type.ts` defines three type aliases: the full client, a transaction client, and an "executor" that accepts either. Helpers that must work both inside and outside a transaction accept the executor.
- `src/common/errors/` has three error classes: ValidationError (bad input or a broken business rule), NotFoundError, and ConflictError (state clash, duplicate, or a lost race). These are meant to become HTTP 400, 404 and 409.
- `src/test/database.mock.ts` builds a deep mock of the Prisma client. Specs usually make the mocked transaction method simply run its callback with the same mock.
- `src/handlers/shared.ts`:
  - Strict date parsing from year-month-day text to UTC midnight, rejecting impossible dates such as February 30.
  - Strict 24-hour time parsing to 1970-01-01 UTC.
  - Formatters back to date and time text.
  - A store-exists check, and an active-membership check that rejects archived members.
  - Three row-lock helpers for use inside transactions:
    - one locks the membership rows of a set of users, sorted by user ID, so all changes to one person's shifts happen one at a time;
    - one takes a share lock on the schedule that owns a given day, which blocks publishing until the transaction ends;
    - one locks a single cover request row.

    The documented lock order is schedule, then cover request, then members sorted by ID, which prevents deadlocks. The member and request locks use Postgres's "no key update" strength, so foreign-key inserts that reference those rows are not blocked.

### Domain models (`src/domain/`)

These are the plain shapes handlers return. IDs are text, dates are year-month-day text, times are hour-minute text, and timestamps are ISO text.

- `common.types.ts`: aliases for UUID, ISO date, ISO timestamp and local time, plus a weekday enum that mirrors the database one.
- `user.model.ts`: a user's public fields. The password hash is never included.
- `store.model.ts`: ID, name, owner and created time.
- `store-user.model.ts`: a membership with its user type, joined and archived times, the embedded user, and the list of work types the member is qualified for.
- `work-type.model.ts`: name, description, display order and archived flag.
- `shift-type.model.ts`: name, description, archived flag, and a list of weekday start and end times.
- `weekly-template.model.ts`: name, default and archived flags, timestamps, and a list of requirements (weekday, shift type, work type, required count).
- `schedule.model.ts`: a schedule with status, creator, publisher and timestamps, containing weeks, which contain days (with notes), which contain assignments. Each assignment embeds its full work type and shift type and has an optional employee ID, times and the assigner.
- `availability.model.ts`: an availability period (dates, entry mode, open flag) and a user availability submission, with days grouped into lists of time ranges, preferred shifts and the preferred number of shifts.
- `cover-request.model.ts`: a cover request with its event list. The cover handlers actually return a richer view defined in `src/handlers/cover-requests/cover-request.types.ts`, which also embeds the requester and the covering user's contact details.

Mappers keep results in a stable order: schedule weeks by start date, days by date, and assignments by start time; shift type day-times by weekday; template requirements by weekday, then shift type, then work type; availability days by date and time; cover events oldest first.

### Handlers (`src/handlers/`)

Every handler takes the database client first and an input object second. "Store-scoped lookup" means a record is only found if it belongs to the given store; otherwise the handler raises not-found.

#### Stores (`stores/`)
- **create-store.** Trims and requires a name, and requires the owner user to exist. In one transaction it creates the store and an ADMIN membership for the owner.
- **get-store.** Looks a store up by ID.
- **list-stores.** Lists every store the user owns or is an active member of, sorted by name.
- **update-store.** Renames the store. Only the owner may do this, and the name may not be empty.
- **delete-store.** Only the owner may delete. It refuses with a conflict if the store has any work types, shift types, templates, schedules, availability periods, cover requests or non-owner members. Otherwise it removes the owner's membership and the store in one transaction.
- **store.mapper.** Turns a row into the store view.

#### Store users (`store-users/`)
- **add-store-user.** Requires the store and user to exist and refuses a duplicate membership, even an archived one. Creates the membership with the given type and returns it with its work types.
- **get-store-user.** Returns one membership with its user and work types. Archived memberships are returned too.
- **list-store-users.** Lists active memberships by join date. An option includes archived ones.
- **update-store-user.** Changes ADMIN or EMPLOYEE. The owner must stay an admin.
- **remove-store-user.** Archives a membership by setting the archived time. The owner cannot be removed.
- **set-store-user-work-types.** Replaces a member's qualifications with the given set after removing repeats. Every work type must belong to the store; archived work types are allowed. Runs as delete-then-insert in one transaction.
- **store-user.mapper.** Builds the membership view with its embedded user and its work types, flattened out of the qualification rows.

#### Work types (`work-types/`)
- **create-work-type.** Trims and requires a name, requires the display order to be a whole number, requires the store, and refuses a duplicate name within the store. An empty description is stored as missing.
- **get-work-type.** A store-scoped lookup.
- **list-work-types.** Hides archived work types unless asked. Sorted by display order, then name.
- **update-work-type.** Partly updates the name (checking for duplicates), description, display order and archived flag.
- **delete-work-type.** Archives instead of deleting. Does nothing if already archived.
- **work-type.mapper.** Turns a row into the work type view.

#### Shift types (`shift-types/`)
- **shift-type-validation.utils.** Parses hour-minute times. Checks that day-time lists use only real weekdays, list each weekday at most once, and end after they start.
- **create-shift-type.** Requires a name, valid day-times, the store, and a name unique within the store. Creates the shift type together with its day-times.
- **get-shift-type** and **list-shift-types.** A store-scoped lookup, and a list sorted by name that hides archived shift types unless asked. Both include day-times.
- **update-shift-type.** Partly updates the name (checking for duplicates), description and archived flag. If a day-time list is given, it replaces all of the shift type's day-times in the same transaction.
- **delete-shift-type.** Archives instead of deleting. Does nothing if already archived.
- **shift-type.mapper.** Builds the view with day-times as hour-minute text.

#### Weekly templates (`weekly-templates/`)
- **weekly-template-validation.utils.** Checks requirements: real weekdays, required counts that are whole numbers of zero or more, and no repeated weekday, shift type and work type combination. A separate check confirms every referenced shift type and work type exists in the store and is not archived.
- **create-weekly-template.** Requires a name unique within the store, valid requirements and the store. If the new template is marked default, it first clears the store's other default, all in one transaction.
- **get-weekly-template** and **list-weekly-templates.** A store-scoped lookup, and a list (default template first, then by name) that hides archived templates unless asked.
- **update-weekly-template.** Archived templates cannot be edited. Can rename (checking for duplicates). Setting it as the default clears the other default. If a requirements list is given, it replaces all requirements. Done in one transaction.
- **delete-weekly-template.** Archives the template. Refuses if it is the default.
- **weekly-template.mapper.** Builds the view with requirements in a stable order.

#### Availability periods (`availability-periods/`)
- **availability-period.utils.** Strict date parsing, a start-on-or-before-end check, a store-exists check, and a store-scoped period lookup. These duplicate helpers in `shared.ts`.
- **create-availability-period.** Requires the store and valid dates, and refuses any date overlap with another period in the store. Periods start open unless told otherwise.
- **get-availability-period.** A store-scoped lookup.
- **list-availability-periods.** Newest start date first. An option shows only open periods.
- **update-availability-period.** Can change dates, entry mode and the open flag. Once any employee has submitted, dates and entry mode are locked; only opening and closing are allowed. Changed dates are re-checked for overlap.
- **open-availability-period** and **close-availability-period.** Flip the open flag. Submissions are kept.
- **delete-availability-period.** Deletes the period. Refuses if any submissions exist.
- **availability-period.mapper.** Turns a row into the period view.

#### User availability (`user-availability/`)
- **user-availability.utils.**
  - Time parsing, an active-member check, and a store-scoped period lookup.
  - Day validation: dates must fall inside the period, each range must start before it ends, and ranges on the same date must not overlap. Ranges are returned sorted.
  - Preference validation: real weekdays, no repeated weekday and shift type pair, shift types that exist in the store and are not archived, and the shift type must have hours set on each chosen weekday.
- **submit-user-availability.**
  - Requires the period to exist and be open, and the user to be an active member.
  - The preferred number of shifts, if given, must be a whole number from 0 to 31.
  - A TIME period rejects shift preferences, and a SHIFT period rejects time ranges.
  - Replaces the employee's previous submission for the period completely: one transaction upserts the submission, deletes the old day ranges and preferences, and inserts the new ones.
- **get-user-availability.** Fetches one employee's submission for a period.
- **list-user-availability.** Lists all submissions for a period by creation time, optionally for one user. Requires the period to exist.
- **delete-user-availability.** Requires the period to be open and the user to be an active member. Deletes the submission and its child rows in one transaction.
- **user-availability.mapper.** Groups the flat day-range rows into one entry per date with a list of ranges.

#### Schedules (`schedules/`)
- **schedule-generation.utils.** The internal week generator, always run inside a transaction:
  - creates the week;
  - loads the template's requirements and the day-times of the shift types they use;
  - checks the template first: counts must be whole numbers of zero or more, and every requirement with a count above zero needs a valid day-time on its weekday;
  - then creates seven days from Monday to Sunday;
  - for each day, creates one unassigned slot per required person, using the shift type's hours for that weekday.

  A week without a template gets empty days.
- **create-schedule.**
  - The creator must be an active admin.
  - At least one week is required, every week must start on a Monday, and no week may repeat.
  - Any templates used must belong to the store and not be archived.
  - Creates the DRAFT schedule and generates every week in one transaction.
- **add-schedule-week.** Draft only. Requires a Monday, refuses a week already in the schedule, and checks the template if one is given. Generates the week in a transaction.
- **remove-schedule-week.** Draft only, and the last remaining week cannot be removed. Refuses if any assignment in the week is used by a cover request. Otherwise it deletes the week's assignments, days and the week itself, in one transaction.
- **delete-schedule.** Draft only, and refuses if any of its assignments is used by a cover request. Deletes assignments, days, weeks and the schedule in foreign-key order, in one transaction.
- **publish-schedule.** The publisher must be an active admin. Moves a DRAFT schedule to PUBLISHED and records who published it and when. Anything other than a draft is refused.
- **get-schedule** and **list-schedules.** A store-scoped lookup of the full nested schedule, and a list (newest first) with an optional status filter.
- **schedule.mapper.** Builds the nested schedule view with stable ordering.

#### Assignments (`assignments/`)
- **assignment-validation.utils.**
  - A time-range check that also rejects overnight shifts.
  - A check that the schedule day exists in the store and its schedule is a DRAFT.
  - An admin check for the acting user.
  - Checks that the work type and shift type exist in the store and are not archived. The shift type is optional.
  - A check that the employee is an active member qualified for the work type.
  - A check that the employee has no overlapping assignment on the same date in the same schedule.
- **create-assignment.** Runs in a transaction. It locks the schedule (so a publish cannot interleave) and the employee's membership (so two admins cannot double-book them), then validates everything above and creates the slot, which may be left unassigned.
- **update-assignment.** Runs in a transaction. It loads the current row and merges the changed fields over it. It locks the schedule and the employee the slot will end up with, re-validates, and saves. When two admins edit the same slot at once, the last save wins.
- **delete-assignment.** Runs in a transaction with the schedule locked. Draft only and admin only. Refuses if a cover request references the slot.
- **get-assignment.** A store-scoped lookup with the work type and shift type.
- **assignment.mapper.** Builds the assignment view with embedded work type and shift type and hour-minute times.

#### Schedule builder (`schedule-builder/`)
- **schedule-builder.utils.**
  - Date and minute helpers, and a check for whether two time ranges overlap.
  - A loader for the nested schedule without mapping.
  - An availability loader that finds the employee's submission for the period that covers a given date. It never uses a period that does not cover that date.
  - A function that turns a submission into signals for one shift:
    - available: some range that day fully contains the shift;
    - preferred: true when the shift has no shift type, there are no preferences, or a matching weekday and shift type pair exists;
    - whether a submission exists at all.

    With no submission, the shift counts as both available and preferred.
- **schedule-builder.types.** Shapes for an eligibility candidate (flags plus reason codes), the builder view, and validation issues and results.
- **get-schedule-builder.** Returns the full schedule plus all active members with their contact details and user type.
- **get-assignment-eligibility.** For one slot, returns every active member with flags: qualified, available, preferred, overlapping and eligible. Eligible means qualified and not overlapping. A member outside their availability is still eligible but gets a reason code; availability never blocks.
- **validate-schedule.** Goes through every assignment.
  - Errors: unfilled slot, employee not an active member, not qualified, or an overlapping shift on the same day.
  - Warnings: outside submitted availability, or not a preferred shift. Warnings are only raised when the employee has a submission.
  - The schedule is valid when there are no errors.

  Publishing does not call this; that is left to whoever calls the handlers.

#### Cover requests (`cover-requests/`)
- **cover-request.types.** Shapes for warnings, the same-day assignment summary, the validation result (allowed or not, whether a SWAP is required, reasons, warnings, same-day assignments) and the full request view.
- **cover-request.utils.**
  - Active-member and admin checks.
  - A lookup that only finds assignments on PUBLISHED schedules.
  - A qualification check.
  - A query for a user's published assignments on a date, with optional exclusions, and a check that a new shift would not overlap them.
  - A check that no unresolved request exists for an assignment. "Unresolved" means OPEN, PENDING_USER or DECLINED; this list must stay identical to the partial unique index.
  - An event writer, and a check that the requester owns the assignment.
- **validate-cover-request.** A preflight check that returns a result instead of throwing for rule failures.
  - The source assignment must be on a published schedule and owned by the requester.
  - An open request (no recipient) must be a COVER without a swap target.
  - A directed COVER is refused if the recipient works any other published shift that day, even one that only touches it. The result then says a SWAP is required.
  - A SWAP needs a target assignment owned by the recipient. Each person must be qualified for the other's work type, and neither may end up with overlapping shifts.
  - Adds advisory warnings when the shift falls outside the recipient's availability or is not one of their preferred shifts.
  - Accepts either a transaction or a plain client.
- **create-cover-request.** Checks there is no unresolved request, runs the preflight, then in a transaction re-checks and creates the request. Status is PENDING_USER if directed and OPEN otherwise. Writes a CREATED event. If two creates race, the partial unique index rejects the loser, and the handler turns that duplicate-key error into a conflict.
- **accept-cover-request.** Runs in a transaction.
  1. Lock the request row.
  2. Re-read the request. It must be OPEN or PENDING_USER, the actor must not be the requester, and a directed request can only be accepted by its recipient.
  3. Lock the memberships of both the actor and the requester, then read shifts.
  4. Re-check that the source is published and still owned by the requester, and that the actor is qualified.
  5. COVER: the actor must not work that day at all and must not end up with an overlap. The request is claimed with a conditional update on its status and recipient, and the shift moves to the actor.
  6. SWAP: the request must be directed and PENDING_USER, and the target shift must still belong to the actor. Both qualifications and both overlap checks are re-run, the request is claimed, and the two shifts swap owners.
  7. Write an ACCEPTED event.

  A failed claim raises a conflict.
- **decline-cover-request.** Only the recipient may decline, and only while PENDING_USER. Sets DECLINED, which still counts as unresolved, and writes an event.
- **redirect-cover-request.** Runs in a transaction with the request locked. Only the requester may redirect, and only from PENDING_USER or DECLINED. Re-runs the preflight inside the transaction for the new recipient and type, then sets PENDING_USER with the new recipient. Writes a REDIRECTED event.
- **make-cover-request-open.** Only the requester, from PENDING_USER or DECLINED. Turns the request into an open COVER, clears the recipient and swap target, and writes a MADE_OPEN event.
- **cancel-cover-request.** Only the requester, from any unresolved status. Sets CANCELLED with a resolved time and writes an event.
- **get-cover-request.** The actor must be an active member. Admins can view any request. Others can view requests they made or received, plus any OPEN request.
- **list-cover-requests.** Three modes:
  - my requests: ones the actor made or received;
  - available: OPEN covers made by someone else;
  - admin: everything, admins only.

  Optional status and type filters. Newest first.
- **cover-request.mapper.** Builds the full view with the requester, the covering user and the event list.

### Unit tests (`src/handlers/*/*.spec.ts`)

All of them use the mocked Prisma client, so they test handler logic and error types, not SQL or locking. 102 tests in 11 files.

- **stores.spec:** atomic create with the owner as admin; empty name and unknown owner rejected; get, including the missing case; listing visible stores; owner rename allowed and non-owner rename rejected; deleting an empty store in one transaction; deletion refused when configuration exists.
- **store-users.spec:** adding a member, rejecting a duplicate and an unknown user; get with work types and the missing case; listing active members by default; changing the user type and stopping the owner from being demoted; archiving on removal and refusing to remove the owner; replacing qualifications and rejecting work types from another store.
- **work-types.spec:** scoped create with a trimmed name; empty name, missing store and duplicate name rejected; scoped get and an unknown ID; listing that hides archived items and sorts by display order and name, with the include-archived option; updating name and order, rejecting a duplicate rename and a fractional order; archiving instead of deleting, and doing nothing when already archived.
- **shift-types.spec:** create with day-time mapping; duplicate name, empty name, repeated weekday and bad time range rejected; get and list; the missing case; day-times replaced inside a transaction; archiving instead of deleting.
- **weekly-templates.spec:** create clears the old default inside the transaction; repeated requirement and duplicate name rejected; scoped get and the missing case; listing non-archived templates; replacing requirements; refusing to archive the default; archiving a non-default.
- **availability-periods.spec:** create with date-only fields; impossible dates and overlaps rejected; get; newest-first listing; dates locked after submissions; close keeps submissions; reopen; delete refused when submissions exist.
- **user-availability.spec:** a submission replaces the old one and groups ranges by day; overlapping ranges rejected before any write; closed periods rejected; shift preferences checked against configured day-times; get and the missing case; listing; deleting with child rows.
- **schedules.spec:** non-Monday weeks, repeated weeks and non-admin creators rejected; generating seven dates and empty slots from a template; adding a duplicate week rejected; the last week cannot be removed; non-drafts cannot be published; published schedules cannot be deleted.
- **assignments.spec:** creating an unassigned slot; overlap rejected for an assigned employee; editing blocked on a published schedule; deletion refused when a cover request references the slot.
- **schedule-builder.spec:** eligibility for an unknown assignment rejected; an unqualified member is ineligible, and missing availability does not block anyone; an unfilled slot is an error; an availability mismatch is only a warning.
- **cover-requests.spec:**
  - preflight: a directed COVER is refused when the recipient works an adjacent shift that day; a directed COVER is allowed with no other shifts and no submission; a same-day SWAP is allowed when both are qualified;
  - create: a directed request and its CREATED event are created atomically; a lost race on the unique index becomes a conflict;
  - accept: takes the request lock, then both member locks, before reading shifts; claims conditionally before moving the shift; a SWAP switches both owners; a stale claim and an already-resolved request are both conflicts;
  - other transitions: decline still allows a later redirect; reopening clears the old recipient; redirecting a declined request; requester cancel;
  - viewing: admins can view any request; the admin list is restricted to admins and works for them.

### DB smoke scripts (`src/dev/`)

These run against the real database in `.env` with tsx, after the seed. Each one creates its own data (usually far in the future so it cannot collide with real data) and cleans up after itself. They print PASS lines, or throw on failure.

- **test-stores:** create, get, list, rename and delete an empty store.
- **test-store-users:** list the seeded members, get one, change a member's type and qualifications, then restore them.
- **test-work-types:** create, update and archive a work type.
- **test-shift-types:** create a shift type, replace its day-times, archive it.
- **test-weekly-templates:** template create, update and archive round trip.
- **test-availability-periods:** period lifecycle in a far-future week that overlaps nothing.
- **test-user-availability:** submit, replace, get and delete an availability submission in a new far-future period.
- **test-schedules:** create a two-week draft (14 days), add and remove weeks, get it, publish it, and delete a draft.
- **test-assignments:** assignment create, update and delete on a draft.
- **test-schedule-builder:** builder view loads weeks, days and employees; an unfilled slot is detected; a qualified employee is eligible; a fully assigned schedule validates.
- **test-cover-requests:** directed cover, then decline, then reopen, then accept; a same-day one-way cover requires a swap; a same-day swap with its persisted event trail.
- **test-cover-concurrency:** three rounds of two employees accepting the same OPEN request at once. Exactly one wins, the shift and the ACCEPTED event match the winner.
- **test-concurrency-gaps:** five rounds each of:
  - three simultaneous creates for one assignment, giving exactly one request and conflicts for the rest;
  - one employee accepting two OPEN covers for overlapping shifts at once, where exactly one succeeds;
  - two admins assigning one employee to overlapping draft slots at once, where exactly one succeeds.

  Running the second and third scenarios against the code from before the locking change made them double-book every time, so this script proves the locks matter.

Running these scripts prints a harmless pg deprecation warning about overlapping client queries; an earlier commit checked it and judged it negligible.

### HTTP API (`src/api/`)

Fastify 5 with Zod 4, through `fastify-type-provider-zod`. Zod checks only the request's shape and types; business rules stay in the handlers, so each rule lives in one place.

- **`app.ts`:** the app factory. It takes the database client, the function that identifies the caller, and an optional logger. It never listens, so the local server and the future Lambda entry point can both wrap it. It holds no per-process state.
  - Every route except the health check requires a caller. If none is found, the response is 401.
  - Every route under a store's path requires the caller to be an active member of that store, and stores the membership on the request. Otherwise the response is 403, with the same message whether or not the store exists.
  - The store routes for create and list are outside that check; get, rename and delete are inside it.
- **`auth.ts`:** defines the caller (always a row in the users table) and the pluggable function that identifies them.
  - The development implementation trusts a header naming a user ID and checks that the user exists. It must never be deployed.
  - It also provides the admin-only route guard, a self-or-admin check, and the request type additions.
  - Cognito plan: the identity function will read the claims API Gateway has already verified and map them to a user. The users table will need a column for the Cognito user ID.
- **`errors.ts`:** maps errors to status codes. Every error response has an error code and a message, plus details for schema failures.
  - Zod failures give 400 with details. Handler validation errors give 400.
  - Login and access failures give 401 and 403. Not-found errors give 404.
  - Conflicts give 409, and so do database duplicate-key and foreign-key errors. A database record-not-found error gives 404.
  - Fastify's own client errors, such as malformed JSON, keep their status.
  - Anything else gives a generic 500 that hides the real message, and is logged.
  - Unknown routes get a JSON 404.
- **`responses.ts`:** the output contract. There is one strict Zod schema per view (store, member, work type, shift type, template, availability period and submission, assignment, schedule, builder view, eligibility, schedule validation, cover request, cover preflight, health), mirroring the domain models.
  - Every route declares a schema for each success status, with 204 routes declaring an empty body.
  - TypeScript checks that each route's return value matches its schema.
  - Fastify validates each response while serializing it. Because the objects are strict, an added, missing or renamed field fails as a logged 500 rather than silently reaching clients.
  - The app refuses to start if any route is registered without response schemas.
  - The cover preflight's same-day assignment times are full ISO timestamps, unlike the hour-minute text used elsewhere.
- **`schemas.ts`:** shared request schemas for IDs, dates, times, weekdays, optional text, query-string booleans and the store path parameters.
- **`server.ts`:** the local server. It uses the dev header, listens on 127.0.0.1 at the port from the environment (default 3000), and shuts down cleanly. Run it with `npm run dev`, which uses tsx in watch mode.
- **`routes/`:** one file per area. All paths below are under a store's path unless noted. Creates return 201 and deletes return 204.
  - **stores:** create (the caller becomes owner) and list the caller's stores, outside the store path. Get, rename and delete inside it; the handlers allow rename and delete only for the owner.
  - **members:** members can list and get, with archived members on request. Admins add, change type, remove (archive) and replace qualifications.
  - **work types** and **shift types:** members can read, admins write. Delete archives.
  - **weekly templates:** admin only, including reads.
  - **availability periods:** members read, admins create, update, open, close and delete.
  - **availability submissions:** employees can only list their own (the list is filtered to them). Get, replace and delete are allowed for yourself, or for anyone if you're an admin.
  - **schedules:** admins list everything; employees never see drafts (left out of lists, and not found when fetched). Admins create, add and remove weeks, publish, delete, and use the builder and validation views.
  - **assignments:** admins create a slot on a schedule day, update, delete, and view eligibility. Members can fetch a single assignment.
  - **cover requests:** any member. List (my requests by default, or available, or admin), get, preflight check, create, and the actions accept, decline, open, cancel and redirect. The requester and actor always come from the caller, never from the request body.
- **Tests.** `src/api/api.spec.ts` has 20 tests that inject requests against a mocked database. They cover login, store access, admin guards, the status-code mapping, the response contract (startup rejects a route without a schema; a response that breaks its schema becomes a 500), hidden drafts, the availability self-or-admin rule, and that the cover requester can't be spoofed.
  - The Jest config compiles the ESM-only `cookie` package, which Fastify's inject helper needs. Its patterns match both path separators so they work on Windows.
  - `src/dev/test-api.ts` covers every route over real HTTP against a running server (the API_URL setting defaults to port 3000). It sends 92 requests through a realistic scenario:
    - create, rename and delete a store;
    - member management;
    - create, update and archive for each kind of configuration;
    - the availability period lifecycle and submissions;
    - building a schedule from a template, adding and removing weeks, filling slots, validating, publishing and deleting a draft;
    - every cover-request transition, including a swap;
    - permission refusals, conflicts and validation failures along the way.

    It then builds the app's route table in-process and fails if any route was never called; all 61 currently are. Because the server validates every response against its schema, a passing run also confirms every response shape. It creates its own records far in the future and deletes them, so it can be re-run.

### Concurrency model

- The default Postgres isolation level (READ COMMITTED) is used everywhere. Correctness comes from explicit row locks plus conditional updates, not from SERIALIZABLE transactions.
- Every cover state change uses a conditional update that only succeeds if the status (and, for accepts, the recipient) is still what was read; zero rows updated means a conflict.
- Accept and redirect lock the request row first. Accept and admin assignment edits lock the affected employees' membership rows in sorted order, so concurrent changes to one person's shifts happen one at a time. Assignment edits also take a share lock on the schedule, so publishing waits for them.
- Known remaining gaps:
  - concurrent edits of the same assignment: the last write wins;
  - add-week and remove-week are not locked against a concurrent publish (they check the draft status, then write);
  - most configuration handlers do read-then-write without locks, so duplicate-name races are caught only by the database's unique constraints, which surface as raw Prisma errors rather than conflicts.

### Local setup notes

- Start Docker Desktop. Its install path on this machine is under the user's local programs folder, not Program Files. Then bring up the compose Postgres service.
- Then install dependencies, generate the Prisma client, apply migrations (use migrate deploy on an existing database; migrate dev may want to reset), seed, typecheck and run the tests. All of these are npm scripts or Prisma CLI commands listed in `package.json`.
- The baseline migration is only safe on an empty database.

### Suggested next steps

1. Add the Lambda entry point (an API Gateway adapter around the app factory) and Cognito: an identity function that reads JWT claims, plus a Cognito user ID column on users.
2. Generate an OpenAPI document from the existing request and response schemas (`@fastify/swagger` with the type provider's transform), then generate a typed client for the frontend.
3. Decide on admin approval of covers (PENDING_ADMIN), request expiry (EXPIRED) and schedule archiving.
4. Optionally run validate-schedule as a gate inside publish-schedule.
5. Close the remaining concurrency gaps listed above.
