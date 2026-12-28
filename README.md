# Scheduling App — notes for Claude

This file is a working memory for future sessions. It explains what the app is meant to be, then describes everything that exists. It describes behaviour in words and points at files; read the files for the code itself. Last updated 2026-12-26.

---

## Part 1 — The plan

### What the app is

A staff-scheduling backend for restaurants and similar shops (the demo seed is a tea shop). One person owns a store, admins build weekly shift schedules for the store, and employees say when they can work and trade shifts with each other after a schedule is published.

### The intended workflow

1. **Set up the store.** An owner creates a store and becomes its first admin. Users are added as ADMIN or EMPLOYEE members. Removing someone archives the membership; history is never deleted.
2. **Describe the work.** Admins define *work types* (roles such as Teamaker or Cashier) and say which members are qualified for which work types. They define *shift types* (Morning, Close…) with a start and end time per weekday, and which work types may staff each one (at least one).
3. **Describe a typical week.** A *weekly template* says, for each weekday, shift type and work type, how many people are needed. One template per store may be the default.
4. **Collect availability.** Admins open an *availability period* (a date range). Employees submit either exact time ranges per date (TIME mode) or the shift types they would like per weekday (SHIFT mode), plus how many shifts they would like and any whole days they can't work. Employees can only pick shifts they're qualified for.
5. **Build the schedule.** An admin creates a draft schedule made of one or more Monday-start weeks, each optionally generated from a template. Generation creates seven days per week and one empty slot (an unassigned shift assignment) per required person. Admins fill slots, add extra ones, or edit hours. The schedule builder shows who is eligible for each slot and flags availability and preference mismatches. A validation pass lists blocking errors and advisory warnings.
6. **Publish.** Publishing releases the working copy to non-admins as the next numbered revision, with its own note. The schedule stays editable; employees keep seeing the latest released revision until the next publish. Validation warnings never block it.
7. **Covers and swaps.** On a published schedule, an employee can ask someone to take a shift (COVER) or to trade shifts (SWAP). A request can be open to anyone qualified or directed at one person. The recipient accepts or declines. The requester can redirect, reopen or cancel it. Every step is logged as an event.

### Design principles

- **Every row belongs to a store**, and every query filters by store ID, so stores never see each other's data.
- **Archive, don't delete**, for anything history might refer to: members, work types, shift types, templates. Hard deletes are only allowed when nothing references the record (an empty store, a draft schedule with no cover requests, an availability period with no submissions).
- **Availability is advisory, qualification and overlap are hard rules.** A missing availability submission means "unknown", never "unavailable".
- **Calendar dates are stored as UTC midnight and times of day as times on 1970-01-01 UTC**, so the server's timezone never matters. Overnight shifts (end before start) are not supported anywhere.
- **Transport-agnostic handlers.** Each operation is a plain async function that takes a database client and an input object and returns a view object. The HTTP layer in `src/api/` is a thin shell over them.
- **Target hosting: AWS, mostly serverless.** One Lambda behind an API Gateway HTTP API runs the whole Fastify app (`src/api/lambda.ts`), with routing inside Fastify. Cognito handles sign-in, and API Gateway's JWT authorizer verifies the token before the Lambda sees it.
- **Scale and cost.** One small store: about 30 users, with a read spike roughly once a week when a schedule is published. Every piece should cost as little as possible and stay serverless.
- **Database: Neon free tier (live).** Project in us-east-1, Postgres 17, all migrations applied. Serverless Postgres that scales to zero when idle. The Lambda connects through Neon's built-in pooled endpoint with the existing pg driver, keeps only 1–2 connections per instance, and runs outside a VPC (no NAT gateway or VPC endpoint costs). Migrations use Neon's direct, unpooled connection string. Lambda reserved concurrency (about 10) caps instances and therefore connections. RDS, RDS Proxy and Aurora were rejected for cost or slow wake-up; Supabase's free tier pauses after about a week of inactivity, which suits a weekly app badly.
- **Backups: a daily backup of the database to S3 (live),** because the free tier's own restore history is short and the database is tiny. See the Backups section.

### Product decisions (made 2026-12-26; the backend for all of them is built, the frontend is not; wireframes linked under Suggested next steps)

- **Admin approval of covers** is a per-store setting the store's admin can turn on or off. When on, accepted covers go to PENDING_ADMIN.
- **Unresolved cover requests expire at the end of the day of the shift they're for** (not the start), becoming EXPIRED.
- **Schedules are archived only when an admin asks.**
  - In the frontend, schedules older than some number of months get an Archive button.
  - Store settings get a "quick archive" that archives every published schedule before a date the admin enters (drafts are left alone).
  - Nothing is archived automatically.
- **Publishing is never blocked by validation errors.** Real schedules are rarely perfect; validation only warns the scheduler. Don't add a publish gate.
- **New schedules** can start from a template, from a copy of an existing week, or empty. The copy picker lists schedules newest first and marks the last published one.
- **Builder slot panel:** who can take a slot (with notes) and who can't (with reasons). The best fits get a star, from availability preference plus history in past schedules.
- **Builder saving:** autosave, a manual Save, and "Save and publish".
- **The builder has two tabs.**
  - Build: drag and drop into the template grid.
  - Review: the week as text ("Monday: / Morning: / Audrey - 11:00 AM to 3:00 PM"), where edits may go outside the template: add or remove people, change hours.
- **Revision notes** are saved at each publish and stack per publish. The schedule keeps only its current state; the notes record what changed between publishes.
- **The weekly template editor looks like the builder:** draggable role tiles go into slots per day, with "+ add slot".
- **An admin rejecting a cover makes it DECLINED.** The requester has to make a new request to reopen it.
- **Each store has one time zone**, set in store settings. Cover expiry ("end of the shift's day") depends on it.
- **Publishing doesn't freeze a schedule; it releases it to non-admins.**
  - Published schedules stay editable.
  - Employees keep seeing the currently published revision until the next one is released.
  - Each revision has its own note.
  - Each revision stores a full snapshot of the schedule as released.
- **An admin edit closes a cover request only if it changes the requester's own shift** (its hours, person, role or shift type, or deletes it). The requester (and the person asked, if any) is notified: "Your cover request for … was closed as a store admin has updated the affected schedule."
- **Notifications and alerts.**
  - Every alert is also an in-app notification, with states unread, read and dismissed (deleted).
  - Email is a sidecar that sends an email for a notification.
  - The design is modular: a creator service writes notifications and queues them on SQS, and a separate sender Lambda delivers them through SES. The sender can be swapped.
  - Strict alert types:
    - Admins: schedule published (revision number, the schedule's text summary, and every revision note as a list); cover request sent, denied or accepted (even when approval is off).
    - Non-admins: cover request sent, denied or accepted; availability requested by an admin (including manual reminders to people who haven't answered); schedule published (revision number).
  - Plus a **blank** type that admins write and send themselves.

### What is not built yet

- Most of the frontend: the shell, sign-in, the store picker, notifications, the Schedules list, Team, Setup and both Availability screens are built (see Web app); the rest follow `FRONTEND_PLAN.md`.
- One environment only (production on AWS and Neon); local Docker is the dev environment.
- The app stores no passwords or usernames: Cognito owns sign-in, email and phone number. The app owns the name after first sign-in (Settings → Your name).
- No automatic schedule filling.
- No endpoint edits a day's admin or employee notes (the columns exist and are shown).
- Emails are plain text, one per notification, with no per-person opt-out. The invite (MEMBER_ADDED) also has an HTML version with an Accept invite button.
- Alert emails only reach SES-verified addresses until the AWS account leaves the SES sandbox, and the sending address must be verified (see Deployment).
- Many configuration handlers don't check who is acting; the route guards do, and a unit test enforces that every store change is admin-only unless it is on an explicit list of member routes whose handlers check the caller (see the HTTP API section).

---

## Part 2 — What is built

### Stack and tooling

- Node with TypeScript 6 (strict, compiled to CommonJS), configured in `tsconfig.json`. The build output goes to `dist/`, which git ignores.
- Fastify 5 and Zod 4 for the HTTP layer, `@fastify/aws-lambda` to run it on Lambda, `@aws-sdk/client-s3` for the backup upload and `@aws-sdk/client-ssm` to read the database URL.
- AWS CDK 2 (TypeScript) for infrastructure, with esbuild bundling the Lambdas. The Cognito and Lambda SDK clients are dev dependencies used only by the smoke test. `argon2` was removed when passwords moved to Cognito.
- Prisma 7.10 with the `@prisma/adapter-pg` driver adapter on PostgreSQL 17. Prisma settings, including the seed command, live in `prisma.config.ts`. The datasource URL comes from `DATABASE_URL` in `.env`.
- `docker-compose.yml` runs Postgres 17 with user, password and database all named `scheduler`, plus a named volume. The local `.env` currently points at a database called `scheduler_validation`, not `scheduler`.
- Jest 30 with ts-jest. The config is `jest.config.cjs`, and tests are the `*.spec.ts` files under `src/`. Unit tests use `jest-mock-extended` deep mocks of the Prisma client, never a real database.
- npm scripts in `package.json`: dev (local API server), start (the compiled server), build, typecheck, test, test:watch, db:generate, db:migrate, db:seed, db:backup, db:restore, deploy, cdk. The typecheck script also checks `infra/`. The DB smoke scripts in `src/dev/` run directly with tsx.
- State as of the last session: typecheck and build pass, all 214 unit tests pass (124 handler, 25 API, 14 Cognito identity, 11 notification, 11 backup, 5 database-URL, 5 deploy-secrets and 5 typed-client tests; Jest looks in `src/`, `infra/` and `client/`). Every DB smoke script (including test-revisions-alerts), the full-route HTTP test (81 routes), the Lambda test and the backup round trip pass against local Postgres, and the deployed-stack smoke test passes against AWS and Neon.

### Recovery history

The project was rebuilt from 13 recovered ZIP batches. `recovery/` holds each batch's manifest, the original project tree listing and `MERGE_INVENTORY.json`. `RECOVERY_VALIDATION_REPORT.md` records how the batches were merged and what was unverified at the time. Since then the build, the tests and the DB smoke tests have all been run successfully, so the report's "not verified" warnings are out of date. Some modules are reconstructions rather than the original code; the batch manifests say which.

### Repository layout

- `prisma/schema.prisma` holds the full data model. `prisma/migrations/` holds the migrations, and `prisma/seed.ts` holds the demo data.
- `src/database/` holds the Prisma client singleton and the client type aliases.
- `src/common/errors/` holds the three error classes.
- `src/domain/` holds the plain view types that handlers return.
- `src/handlers/<area>/` holds the business operations, one file per operation. Each area also has a mapper (database row to domain view), sometimes a utils or validation file, and a spec file.
- `src/handlers/shared.ts` holds helpers used across areas (dates, the store's "today", time-zone checks, row locks).
- `src/notifications/` holds the alert system: the creator (`notify.ts`, `alerts.ts`), the email outbox (`outbox.ts`), the queue interface and its SQS implementation (`queue.ts`), and the SES sender and its Lambda entry point (`sender.ts`, `sender.lambda.ts`).
- `src/test/database.mock.ts` holds the mock-database factory for unit tests.
- `src/api/` holds the HTTP layer: the app factory, identity (dev header and Cognito), error mapping, request and response schemas, the local server, the Lambda handler, and `routes/` with one file per area.
- `infra/` holds the AWS CDK app, the two stacks and the deploy script (see Deployment).
- `.github/workflows/ci.yml` is the CI/CD pipeline (see CI/CD).
- `src/backup/` holds the backup and restore logic, the daily backup Lambda and the backup CLI.
- `client/` holds the generated API contract (`openapi.json`, `schema.d.ts`), its generator and the typed client for the frontend (see API contract and typed client).
- `src/dev/` holds the DB smoke-test scripts, the full-route HTTP test, the Lambda test and the backup round trip, all run against a real database.

### Database model (`prisma/schema.prisma`)

All IDs are UUIDs. Column and table names are snake_case through Prisma mappings. Every store-owned table has a store ID column.

- **Enums.**
  - UserType: ADMIN, EMPLOYEE.
  - DayType: MONDAY to SUNDAY.
  - ScheduleStatus: DRAFT, PUBLISHED, ARCHIVED.
  - CoverRequestStatus: OPEN, PENDING_USER, PENDING_ADMIN, ACCEPTED, DECLINED, CANCELLED, EXPIRED.
  - CoverRequestType: COVER, SWAP.
  - AvailabilityEntryMode: TIME, SHIFT.
  - NotificationType: SCHEDULE_PUBLISHED, COVER_REQUEST_SENT, COVER_REQUEST_ACCEPTED, COVER_REQUEST_APPROVED, COVER_REQUEST_DECLINED, COVER_REQUEST_CLOSED, AVAILABILITY_REQUESTED, AVAILABILITY_REMINDER, MESSAGE, MEMBER_ADDED.
  - NotificationState: UNREAD, READ, DISMISSED. EmailStatus: PENDING, QUEUED.
- **User.** The global identity: a unique email (always stored lowercase) and a name, both kept in sync from Cognito, an optional phone number, and an optional unique Cognito user ID (`cognito_sub`). The Cognito ID is empty until the person first signs in; an admin can add someone by email before that. There are no usernames or passwords. Not tied to any store.
- **Store.** A name, an owner user, an IANA time zone (default UTC) and whether covers need admin approval.
- **StoreUser.** A membership. Its primary key is store plus user. It has a user type, a joined date and an archived date; a set archived date means the member was removed.
- **WorkType.** A store-scoped role. Its name is unique per store. It has a description, a display order and an archived flag.
- **StoreUserWorkType.** A qualification: store, user and work type together form the key. A foreign key to the membership (added in the second migration) guarantees a qualification only exists for an existing membership.
- **ShiftType.** A store-scoped shift name, unique per store, with an archived flag.
- **ShiftTypeDayTime.** A shift type's start and end time on one weekday, at most one per shift type per weekday.
- **WeeklyTemplate.** A store-scoped name (unique per store) with a default flag and an archived flag.
- **WeekShiftRequirement.** Belongs to a template. It says how many people a weekday, shift type and work type combination needs, and that combination is unique within the template.
- **Schedule.** Has a status, a creator, the latest publisher and publish time, and a draft note (the note for the next revision, autosaved). DRAFT means never published, PUBLISHED means at least one revision is released, ARCHIVED means read-only and hidden.
- **ScheduleRevision.** One per publish: a number (unique per schedule), a note, the publisher, the time, and a JSON snapshot of the whole schedule as released. Non-admins are served the latest snapshot.
- **ScheduleWeek.** Belongs to a schedule. It has a Monday start date (unique within the schedule) and an optional source template.
- **ScheduleDay.** Belongs to a week. It has a date (unique within the week), its weekday, admin notes and employee notes.
- **ShiftAssignment.** A slot on a day: an optional employee (empty means an unfilled slot), a work type, an optional shift type, exact start and end times, and who assigned it. The shift type is optional so exact hours survive if the template link is broken.
- **AvailabilityPeriod.** A store date range with an entry mode and an open flag. A store plus start and end dates is unique, and the handlers also forbid overlapping periods.
- **UserAvailability.** One employee's submission for one period (unique per period and user), with an optional preferred range of shifts a week (fewest and most, either end optional).
- **DayAvailability.** A time range on a date, belonging to a submission.
- **AvailabilityShiftPreference.** A weekday and shift type pair the employee prefers, belonging to a submission and unique within it.
- **CoverRequest.** Has a source assignment (set to null if an admin deletes the shift, so the history stays), an optional swap-target assignment, a type, the requester, an optional covering user, a status, and created and resolved timestamps. A partial unique index (named `cover_requests_one_active_per_assignment`) allows at most one request per source assignment whose status is OPEN, PENDING_USER, PENDING_ADMIN or DECLINED. It uses Prisma's `partialIndexes` preview feature, which is enabled in the generator block.
- **CoverRequestEvent.** An audit row with the request, the acting user, a free-text event type (CREATED, DECLINED, REDIRECTED, MADE_OPEN, ACCEPTED, ACCEPTED_PENDING_APPROVAL, APPROVED, REJECTED, CANCELLED, CLOSED_BY_ADMIN_EDIT) and a timestamp. Expiry writes no event (there is no acting user).
- **Notification.** One per recipient per alert: store, recipient, type, title, body, optional JSON data (IDs the app can link to), optional message, state, email status, and created, read and dismissed times.
- **Message.** An admin-written message (the blank alert type): sender, subject, body and audience (ALL, ADMINS, EMPLOYEES, USERS or WORK_TYPES) and, for the last two, the chosen people or work types (`audienceIds`). Its recipients' notifications point at it.

No relation cascades on delete, except that deleting a shift sets its cover requests' assignment references to null. Handlers that delete things remove child rows themselves, in foreign-key order, inside a transaction.

### Migrations (`prisma/migrations/`)

1. `20260923125309_recovered_baseline`: the whole schema, rebuilt during recovery. The original migration history was lost, so apply it only to an empty database.
2. `20260923130357_add_store_user_work_types_relation`: adds the foreign key from qualifications to memberships.
3. `20261220120000_one_active_cover_request_per_assignment`: adds the partial unique index on cover requests. It fails if a database already holds duplicate unresolved requests; cancel the extras first. It has been applied to the local `scheduler_validation` database.
4. `20261225120000_cognito_identity`: drops the username and password-hash columns (and the username index), lowercases every email, and adds the nullable, unique `cognito_sub` column. Destructive for the dropped columns. Applied to the local `scheduler_validation` database. All four migrations are also applied to Neon. When diffing the database against the schema afterwards, Prisma still prints the cover-request partial index; that is only a difference in how the WHERE clause is written, not real drift.
5. `20261226120000_revisions_notifications_store_settings`: adds the store's time zone and cover-approval setting, the schedule's draft note, the schedule_revisions, notifications and messages tables with their enums, makes cover requests' assignment nullable with ON DELETE SET NULL, and adds PENDING_ADMIN to the partial unique index. Non-destructive. Applied locally; Neon gets it on the next deploy.
6. `20261227120000_shift_type_work_types_and_unavailable_dates`: adds which work types may staff each shift type (backfilled with every current work type) and the dates a person can't work in an availability period.
7. `20261228120000_message_audience_ids`: adds `audience_ids` to messages, the chosen people or work types a message went to (empty for the whole-store audiences).
8. `20261228130000_member_added_notification`: adds MEMBER_ADDED to NotificationType, for invites.

### Seed (`prisma/seed.ts`)

Development-only and idempotent: it upserts by email, so it can be re-run. It creates four users with no Cognito ID and no password. Each row links to a Cognito account the first time someone signs in with that verified email:

- alice@example.com (Alice Chen), the owner and admin;
- bob@example.com (Bob Martinez), carol@example.com (Carol Patel) and david@example.com (David Kim), employees.

Locally, the dev header identifies users by their row ID, so the seed works without Cognito. Scripts look up seed users by email.

It also creates the store "Sample Tea Shop" with all four as members, a Teamaker work type that Alice, Bob and David are qualified for (the cover smoke tests need two non-admin employees who share a qualification), and a Morning shift type with times on all seven days. Never run it against production.

### Infrastructure files

- `src/database/prisma.client.ts` loads `.env` and exports a single shared Prisma client built on the pg driver adapter, connecting with `DATABASE_URL` (Neon's pooled endpoint when deployed). Every client waits up to 10 s to start a transaction, instead of Prisma's default of 2 s. Neon scales to zero, and waking it plus a TLS connect took longer than 2 s, which failed the first CI pre-deploy backup with "Unable to start a transaction in the given time". Taking and restoring a backup waits up to 30 s. The pool size comes from `DATABASE_POOL_MAX` (1–2 on Lambda; unset means pg's default of 10, and a bad value fails at startup). It also exports a factory for clients on other URLs, which the backup test uses. The dev scripts use the shared client; handlers receive a client as a parameter instead.
- `src/database/database-url.ts` resolves a Lambda's database URL: `DATABASE_URL` if set (local runs and tests), otherwise it decrypts the SSM SecureString named by `DATABASE_URL_PARAMETER`. It also has a run-once helper that builds each Lambda's app a single time per instance, but forgets a failed attempt so a temporary SSM or network error doesn't break the instance for good. `database-url.spec.ts` has 5 tests.
- `prisma.config.ts` gives the Prisma CLI (migrate, seed) `DIRECT_DATABASE_URL` when set, otherwise `DATABASE_URL`. On Neon, migrations must use the direct endpoint because the pooler doesn't keep a session. In Prisma 7 the CLI reads only this file and the app connects only through the adapter, so the two never mix.
- `.env.example` documents the Neon variables (pooled and direct URLs, pool size) and the backup bucket.
- `src/database/database-client.type.ts` defines three type aliases: the full client, a transaction client, and an "executor" that accepts either. Helpers that must work both inside and outside a transaction accept the executor.
- `src/common/errors/` has three error classes: ValidationError (bad input or a broken business rule), NotFoundError, and ConflictError (state clash, duplicate, or a lost race). The API maps them to HTTP 400, 404 and 409.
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
- `user.model.ts`: a user's public fields: ID, name, email, phone and creation time. The Cognito ID is internal and never returned.
- `store.model.ts`: ID, name, owner and created time.
- `store-user.model.ts`: a membership with its user type, joined and archived times, the embedded user, and the list of work types the member is qualified for.
- `work-type.model.ts`: name, description, display order and archived flag.
- `shift-type.model.ts`: name, description, archived flag, and a list of weekday start and end times.
- `weekly-template.model.ts`: name, default and archived flags, timestamps, and a list of requirements (weekday, shift type, work type, required count).
- `schedule.model.ts`: a schedule with status, creator, publisher and timestamps, containing weeks, which contain days (with notes), which contain assignments. Each assignment embeds its full work type and shift type and has an optional employee ID, times and the assigner.
- `availability.model.ts`: an availability period (dates, entry mode, open flag) and a user availability submission, with days grouped into lists of time ranges, preferred shifts and the preferred range of shifts a week (`preferredMinShifts`, `preferredMaxShifts`).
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
- **add-store-user.** Adds a person by email, not by user ID, because admins don't know other users' IDs. Requires the store to exist. The email is matched case-insensitively. If no user has it, a new invited user is created (named from the optional name, or the email's local part) and links to Cognito on first sign-in. Refuses a duplicate membership, even an archived one. Creates the membership with the given type and returns it with its work types.
- **get-store-user.** Returns one membership with its user and work types. Archived memberships are returned too.
- **list-store-users.** Lists active memberships by join date. An option includes archived ones.
- **update-store-user.** Changes ADMIN or EMPLOYEE. The owner must stay an admin.
- **remove-store-user.** Archives a membership by setting the archived time. The owner cannot be removed. The user row and their Cognito account are untouched.
- **restore-store-user** (`POST /stores/:storeId/members/:userId/restore`). Unarchives it with the old role and qualifications and sends a "Welcome back" MEMBER_ADDED. add-store-user does the same, with the role given, when the email belongs to someone removed.
- **set-store-user-work-types.** Replaces a member's qualifications with the given set after removing repeats. Every work type must belong to the store; archived work types are allowed. Runs as delete-then-insert in one transaction.
- **store-user.mapper.** Builds the membership view with its embedded user and its work types, flattened out of the qualification rows.

#### Users (`users/`)
- **get-me.** Returns the caller's public user fields and their active memberships, each with the store, user type and joined time, sorted by store name.
- **user.utils.** Email normalization (trim and lowercase), shared by member invites and Cognito sign-in.

#### Work types (`work-types/`)
- **create-work-type.** Trims and requires a name, requires the display order to be a whole number, requires the store, and refuses a duplicate name within the store. An empty description is stored as missing.
- **get-work-type.** A store-scoped lookup.
- **list-work-types.** Hides archived work types unless asked. Sorted by display order, then name.
- **update-work-type.** Partly updates the name (checking for duplicates), description, display order and archived flag.
- **delete-work-type.** Archives instead of deleting. Does nothing if already archived.
- **work-type.mapper.** Turns a row into the work type view.

#### Shift types (`shift-types/`)
- **shift-type-validation.utils.** Parses hour-minute times. Checks that day-time lists use only real weekdays, list each weekday at most once, and end after they start.
- **create-shift-type.** Requires a name, valid day-times, the store, a name unique within the store, and at least one allowed work type (this store's, not archived). Creates the shift type together with its day-times and allowed work types.
- **Allowed work types** (`shift_type_work_types`). Which work types may staff a shift type. They limit availability picks (the person must be qualified for one of them) and template slots; on schedule slots a role the shift doesn't allow is saved but reported by validation. A copied week drops the shift type from a slot whose role is no longer allowed, keeping the hours. The shift-type endpoints return `workTypeIds`; shift types inside schedules and revision snapshots keep the plain shape. The migration gave existing shift types every unarchived work type of their store.
- **get-shift-type** and **list-shift-types.** A store-scoped lookup, and a list sorted by name that hides archived shift types unless asked. Both include day-times.
- **update-shift-type.** Partly updates the name (checking for duplicates), description and archived flag. If a day-time list is given, it replaces all of the shift type's day-times in the same transaction. A new allowed-work-type list replaces the old one, but is refused (409) while an unarchived template still has slots for a removed work type on that shift.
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
  - Preference validation: real weekdays, no repeated weekday and shift type pair, shift types that exist in the store and are not archived, and the shift type must have hours set on each chosen weekday. The person must be qualified for one of each chosen shift type's allowed work types.
  - Days off (`unavailableDates`, a date array on the submission): inside the period, no repeats, and never a date that also has time ranges.
- **submit-user-availability.**
  - Requires the period to exist and be open, and the user to be an active member.
  - The fewest and most shifts a week, if given, must be whole numbers from 0 to 31, and the fewest can't be more than the most.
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
  - **Copy a week** instead (`copyFromWeekId`, never together with a template): copies every shift weekday by weekday, keeping people, hours, roles and shift types. Anyone no longer active or qualified for the role becomes an empty slot; shifts in archived roles are skipped; archived shift types are dropped but the hours stay. Day notes are not copied.
- **create-schedule.**
  - The creator must be an active admin.
  - At least one week is required, every week must start on a Monday, and no week may repeat.
  - Each week comes from a template, a copied week, or neither; templates must be live and copied weeks must be in the store.
  - Creates the DRAFT schedule and generates every week in one transaction.
- **add-schedule-week.** Drafts and published schedules, not archived ones. Requires a Monday, refuses a week already in the schedule, checks the template or copy source. Takes a share lock on the schedule so a publish can't snapshot half a week.
- **remove-schedule-week.** Drafts and published, not archived; the last week can't be removed. Closes any unresolved cover request on the week's shifts (and tells the requester), then deletes the week's assignments, days and the week, in one transaction.
- **delete-schedule.** Draft only (published ones are archived instead), and refuses if any of its assignments is used by a cover request.
- **publish-schedule.** The publisher must be an active admin; archived schedules can't be published. Takes the schedule's update lock (waits for in-flight edits), stores the working copy as the next revision with its note (the body's note, else the draft note), marks the schedule PUBLISHED, clears the draft note, and creates the SCHEDULE_PUBLISHED notifications. Never runs validation.
- **revision.utils.** Creating a revision; `ensureReleased`, which snapshots a schedule published before revisions existed as revision 1 before its first edit; `releaseHandover`, which applies a cover handover to the latest snapshot as well as the working copy; and `releasedAssignment`, which finds a shift in the latest snapshot.
- **get-schedule.** view 'admin' returns the working copy; view 'released' (non-admins) returns the latest snapshot with admin notes removed, and 404 for anything not published. Also lists revisions and returns one past revision's snapshot.
- **list-schedules.** Sorted by first week, newest first. Archived schedules are left out unless the status filter asks for them. The released view lists only published schedules. Admins get it too with `?released=true` (on the detail route as well), for their own My shifts screen.
- **archive-schedule.** Archive or unarchive one schedule (unarchiving restores PUBLISHED if it was ever published, else DRAFT); bulk-archive every published schedule (never a draft) whose last day is before a date; and save the draft note.
- **my-shifts.** The caller's released shifts from a date (default: today in the store's time zone) across published schedules, each with its unresolved cover request if any.
- **schedule.mapper.** The working-copy body (also what snapshots store), the admin view (adds the draft note, the latest revision and whether the working copy differs from it: who works when, in which role, plus day notes, ignoring timestamps), and the released view.

#### Assignments (`assignments/`)
- **assignment-validation.utils.**
  - A time-range check that also rejects overnight shifts.
  - A check that the schedule day exists in the store and its schedule is not archived (it runs `ensureReleased` for published ones).
  - A version check: callers may send the `updatedAt` they last saw; a mismatch is a 409.
  - An admin check for the acting user.
  - Checks that the work type and shift type exist in the store and are not archived. The shift type is optional.
  - A check that the employee is an active member. That's all: qualification, overlapping shifts, a role the shift type doesn't allow and availability are **not** refused. Admins may break scheduling rules on purpose; validation reports them instead (see validate-schedule).
- Each handler has an `…InTx` body that runs inside a caller's transaction, used by the batch.
- **create-assignment.** Locks the schedule (so a publish cannot interleave) and the employee's membership, then validates everything above and creates the slot, which may be left unassigned.
- **update-assignment.** Locks the schedule, re-reads the row under the lock, applies the version check, and merges the changed fields. If anything actually changes, the shift's unresolved cover request is closed first (CLOSED_BY_ADMIN_EDIT, requester notified). Then it locks the resulting employee, re-checks membership and types, and saves with a conditional update on the `updatedAt` it read, so of two concurrent edits the second gets a 409.
- **delete-assignment.** Same locking and version check; closes the shift's unresolved cover request, then deletes conditionally. Past cover requests keep their history (their reference becomes null).
- **batch-assignments.** Deletes, then updates, then creates, in one transaction: all or nothing. Every change must belong to the schedule. A create may carry its own id (chosen by the builder, so it can keep editing and undo a slot before the save returns). Locks the schedule, the affected cover requests, then all employees involved in one sorted pass.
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
  - **Best-fit score (0–3 stars)**, only for eligible and available members: one for a stated preference for this shift on this weekday, one for working this weekday and shift type at least twice in published schedules in the previous 8 weeks, one for being under the most shifts they asked for that week (or the fewest, if they set only that).
- **validate-schedule.** Goes through every assignment.
  - Errors: unfilled slot, a work type the slot's shift type doesn't allow, employee not an active member, not qualified, or an overlapping shift on the same day. Errors never block saving or publishing; the builder shows them on the way to Review and to Publish, and the admin may carry on.
  - Warnings: outside submitted availability, or not a preferred shift. Warnings are only raised when the employee has a submission. A day off is never available; in a SHIFT period (no time ranges) any other day counts as available, and in a TIME period the shift must fit inside a range.
  - The schedule is valid when there are no errors.

  Publishing does not call this; that is left to whoever calls the handlers.

#### Cover requests (`cover-requests/`)
- **cover-request.types.** Shapes for warnings, the same-day assignment summary, the validation result (allowed or not, whether a SWAP is required, reasons, warnings, same-day assignments) and the full request view.
- **cover-request.utils.**
  - Active-member and admin checks.
  - A lookup that only finds assignments on PUBLISHED schedules that are released and unchanged since: the shift must be in the latest snapshot with the same person, date and hours.
  - A qualification check.
  - A query for a user's published assignments on a date, with optional exclusions, and a check that a new shift would not overlap them.
  - A check that no unresolved request exists for an assignment. "Unresolved" means OPEN, PENDING_USER, PENDING_ADMIN or DECLINED; this list must stay identical to the partial unique index (and to the SQL in the expiry sweep and the batch lock).
  - **closeCoverRequestsForShifts:** used by admin edits; cancels unresolved requests whose own shift is changing, writes CLOSED_BY_ADMIN_EDIT, and sends the CLOSED alert.
  - **expireCoverRequests:** one UPDATE that marks unresolved requests EXPIRED once the shift's date is before today in the store's time zone. It runs before every cover-request route and in my-shifts, instead of a scheduled job that would keep the database awake.
  - An event writer, and a check that the requester owns the assignment.
- **validate-cover-request.** A preflight check that returns a result instead of throwing for rule failures.
  - The source assignment must be released (see above) and owned by the requester, and its day must not be over in the store's time zone.
  - An open request (no recipient) must be a COVER without a swap target.
  - A directed COVER is refused if the recipient works any other published shift that day, even one that only touches it. The result then says a SWAP is required.
  - A SWAP needs a target assignment owned by the recipient. Each person must be qualified for the other's work type, and neither may end up with overlapping shifts.
  - Adds advisory warnings when the shift falls outside the recipient's availability or is not one of their preferred shifts.
  - Accepts either a transaction or a plain client.
- **create-cover-request.** Checks there is no unresolved request, runs the preflight, then in a transaction re-checks and creates the request. Status is PENDING_USER if directed and OPEN otherwise. Writes a CREATED event. If two creates race, the partial unique index rejects the loser, and the handler turns that duplicate-key error into a conflict.
- **cover-handover.utils.** Locks the schedules of a request's shifts, then the request (`lockForHandover`); re-checks that a person can take the shift (`validateHandover`, the old accept checks); and moves the shift(s) in the working copy and the latest snapshot at once (`applyHandover`).
- **accept-cover-request.** Runs in a transaction. If the store requires approval, the request becomes PENDING_ADMIN with the accepter as covering user, and nothing moves yet (ACCEPTED_PENDING_APPROVAL event, admins notified). Otherwise:
  1. Lock the schedules, then the request row.
  2. Re-read the request. It must be OPEN or PENDING_USER, the actor must not be the requester, and a directed request can only be accepted by its recipient.
  3. Lock the memberships of both the actor and the requester, then read shifts.
  4. Re-check that the source is published and still owned by the requester, and that the actor is qualified.
  5. COVER: the actor must not work that day at all and must not end up with an overlap. The request is claimed with a conditional update on its status and recipient, and the shift moves to the actor.
  6. SWAP: the request must be directed and PENDING_USER, and the target shift must still belong to the actor. Both qualifications and both overlap checks are re-run, the request is claimed, and the two shifts swap owners.
  7. Write an ACCEPTED event.

  A failed claim raises a conflict.
- **review-cover-request.** Admin approve: re-runs every handover check, then moves the shift (APPROVED). Admin reject: PENDING_ADMIN becomes DECLINED (REJECTED event), so the requester can redirect, reopen or cancel it.
- Every transition sends its alert (see Notifications).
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

#### Notifications (`notifications/` and `src/notifications/`)
- **The creator** (`src/notifications/notify.ts`, `alerts.ts`): `notify` writes one notification per distinct active recipient, skipping the actor, inside the caller's transaction (a rolled-back change notifies nobody). `alerts.ts` has one function per strict type:
  - cover requests: SENT to the person asked (or, for an open request, every active member qualified for the role) and the admins; ACCEPTED (or accepted-waiting-for-approval) and DECLINED to the requester and admins; APPROVED and admin-DECLINED to the requester, the person covering and the admins; CLOSED to the requester and the person asked;
  - SCHEDULE_PUBLISHED: admins get the revision number, every revision note (newest first) and the schedule as text in the Review tab's layout; everyone else gets the revision number and their own shifts;
  - AVAILABILITY_REQUESTED when a period is created open or opened, to every active member; AVAILABILITY_REMINDER to the people chosen.
- **notification.handlers:** list (unread and read; dismissed ones are gone), unread count, mark one read, mark all read, dismiss. Each person only ever touches their own.
- MEMBER_ADDED (store-users/add-store-user): the invite, to the person added, naming the admin who added them. The outbox turns it into an email with a button (`inviteHtml`): **Accept invite** (`/stores/{id}?invite=1&email=…`, which opens Create an account with the email filled in) for someone with no Cognito account yet, otherwise **Open {store}**. No APP_URL means no button. `POST /stores/:storeId/members/:userId/invite` (admin) sends it again to an active member who hasn't signed up (`signedUp: false` on members), at most once every 5 minutes.
- **message.handlers:** the blank type. An admin sends a subject and body to everyone, admins, employees, chosen people or everyone qualified for chosen work types (unarchived, in the store); each gets a MESSAGE notification and email, with replies going to the admin. The list shows recipients, read and dismissed counts.
- **The email sidecar:** every notification starts with email status PENDING. After each successful non-GET request, `app.ts` runs `flushEmails`, which claims PENDING rows (SKIP LOCKED), turns them into ready-to-send emails, hands them to the queue and marks them QUEUED in one transaction. A queue failure leaves them PENDING for the next change and never fails the request. Nothing polls the database.
- **The sender** (`sender.ts`, `sender.lambda.ts`): consumes the queue and sends each email through SES; it needs no database. Failed records are returned to SQS for retry, and after 3 tries they go to the dead-letter queue. Both sides are interfaces (`AlertQueue`, `EmailSender`), so either can be replaced. SES's permanent rejections (`MessageRejected`, `BadRequestException`, such as an unverified recipient in the sandbox) are logged and dropped, not retried, so the dead-letter alarm means a real outage. Only notifications from the last day are emailed, so re-enabling email never sends a burst of stale alerts.

### Unit tests (`src/handlers/*/*.spec.ts`)

All of them use the mocked Prisma client, so they test handler logic and error types, not SQL or locking. 108 tests in 11 files, plus 10 in `src/notifications/notifications.spec.ts` (alert text, recipients, outbox, sender retries, time zones, unpublished-change detection).

- **stores.spec:** atomic create with the owner as admin; empty name and unknown owner rejected; get, including the missing case; listing visible stores; owner rename allowed and non-owner rename rejected; deleting an empty store in one transaction; deletion refused when configuration exists.
- **store-users.spec:** adding an existing user by email (case-insensitive), creating an invited user with a default or given name, rejecting a duplicate membership, and rejecting an unknown store before touching users; get with work types and the missing case; listing active members by default; changing the user type and stopping the owner from being demoted; archiving on removal and refusing to remove the owner; replacing qualifications and rejecting work types from another store.
- **work-types.spec:** scoped create with a trimmed name; empty name, missing store and duplicate name rejected; scoped get and an unknown ID; listing that hides archived items and sorts by display order and name, with the include-archived option; updating name and order, rejecting a duplicate rename and a fractional order; archiving instead of deleting, and doing nothing when already archived.
- **shift-types.spec:** create with day-time mapping; duplicate name, empty name, repeated weekday and bad time range rejected; get and list; the missing case; day-times replaced inside a transaction; archiving instead of deleting.
- **weekly-templates.spec:** create clears the old default inside the transaction; repeated requirement and duplicate name rejected; scoped get and the missing case; listing non-archived templates; replacing requirements; refusing to archive the default; archiving a non-default.
- **availability-periods.spec:** create with date-only fields; impossible dates and overlaps rejected; get; newest-first listing; dates locked after submissions; close keeps submissions; reopen; delete refused when submissions exist.
- **user-availability.spec:** a submission replaces the old one and groups ranges by day; overlapping ranges rejected before any write; closed periods rejected; shift preferences checked against configured day-times; get and the missing case; listing; deleting with child rows.
- **schedules.spec:** non-Monday weeks, repeated weeks and non-admin creators rejected; generating seven dates and empty slots from a template; adding a duplicate week rejected; the last week cannot be removed; archived schedules cannot be published; published schedules cannot be deleted; a schedule with an unfilled slot and an unqualified person still publishes (revision 1 with its note) without reading qualifications or availability: validation never gates publishing.
- **assignments.spec:** creating an unassigned slot; an unqualified, overlapping assignment is saved (validation reports it); a non-member is refused; editing blocked on an archived schedule; a stale version is a conflict; deleting a slot first closes its cover request and notifies the requester.
- **schedule-builder.spec:** eligibility for an unknown assignment rejected; an unqualified member is ineligible, and missing availability does not block anyone; an unfilled slot is an error; an availability mismatch is only a warning.
- **cover-requests.spec:**
  - preflight: a directed COVER is refused when the recipient works an adjacent shift that day; a directed COVER is allowed with no other shifts and no submission; a same-day SWAP is allowed when both are qualified;
  - create: a directed request and its CREATED event are created atomically; a lost race on the unique index becomes a conflict;
  - accept: takes the schedule lock, the request lock, then both member locks, before reading shifts; with approval required it waits as PENDING_ADMIN without moving the shift;
  - alerts: a directed request notifies the person asked and the admins; claims conditionally before moving the shift; a SWAP switches both owners; a stale claim and an already-resolved request are both conflicts;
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
- **test-revisions-alerts:** a cover request for a past day expires and one for today doesn't (using a UTC+14 store time zone); a schedule published before revisions keeps showing what was published once edited (revision 1 is created first); new notifications are queued for email exactly once, and a queue failure leaves them PENDING.
- **test-api** (needs the running server) also covers store settings, revisions and the released view, the version check, batches, copying a week, archiving, my-shifts, reminders, cover approval and rejection, an admin edit closing a request, notifications and messages.
- **test-concurrency-gaps:** five rounds each of:
  - three simultaneous creates for one assignment, giving exactly one request and conflicts for the rest;
  - one employee accepting two OPEN covers for overlapping shifts at once, where exactly one succeeds;
  - two admins assigning one employee to overlapping draft slots at once, where both are saved and neither write is lost (overlaps are a validation issue, not a refusal).

  Running the second and third scenarios against the code from before the locking change made them double-book every time, so this script proves the locks matter.

Running these scripts prints a harmless pg deprecation warning about overlapping client queries; an earlier commit checked it and judged it negligible.

### HTTP API (`src/api/`)

Fastify 5 with Zod 4, through `fastify-type-provider-zod`. Zod checks only the request's shape and types; business rules stay in the handlers, so each rule lives in one place.

- **`app.ts`:** the app factory. It takes the database client, the function that identifies the caller, and an optional logger. It never listens, so the local server and the Lambda entry point can both wrap it. It holds no per-process state.
  - Every route except the health check requires a caller. If none is found, the response is 401.
  - Every route under a store's path requires the caller to be an active member of that store, and stores the membership on the request. Otherwise the response is 403, with the same message whether or not the store exists.
  - `/me` and the store routes for create and list are outside that check; get, rename and delete are inside it.
  - With an alert queue configured (the Lambda sets one from `ALERT_QUEUE_URL`), an `onSend` hook queues the emails for new notifications after every successful non-GET request.
  - **Permission rule (enforced by a unit test in `api.spec.ts`):** every state-changing route under a store is guarded with `adminOnly`, except an explicit list of member routes whose handlers check the caller themselves (store rename/delete and settings, availability submissions, cover-request actions, and the caller's own notifications). A new unguarded route fails the test until it is added to that list on purpose.
- **`auth.ts`:** defines the caller (always a row in the users table) and the pluggable function that identifies them.
  - The development implementation trusts a header naming a user ID and checks that the user exists. It must never be deployed.
  - It also provides the admin-only route guard, a self-or-admin check, and the request type additions.
- **`cognito.ts`:** the production identity function.
  - It reads the claims API Gateway's JWT authorizer already verified, from the Lambda event the adapter attaches to the request. It never reads client headers, so forged event headers and the dev header are ignored.
  - It accepts only ID tokens (`token_use` must be `id`), because access tokens carry no email or name. The frontend must send the ID token.
  - It maps the `sub` claim to a user. On first sign-in it needs a verified email: it links an existing row with that email and no Cognito ID (an invite or seed row), or creates a new user named from the name claims.
  - It never links on an unverified email; otherwise someone could sign up with a staff member's address and take over the invited row.
  - Anyone may sign in and create a store. Store data stays behind membership, which only a store admin grants.
  - An email already linked to a different Cognito account gives 409. Parallel first requests from one person resolve to a single row.
  - **Profile sync:** Cognito owns email and phone number. On every request, the phone number claim (unverified is fine: it is contact info, not identity) is copied when present and different, and the token's *verified* email is copied onto the row when it differs; nothing is written when they match. The name comes from Cognito (the name claim, or given plus family name) only when the row is first created or linked to an invited row, replacing the name the admin typed; after that the app owns it and the person changes it with `PATCH /me` (Settings → Your name), so a stale token never undoes it. An unverified email is never synced. If the new email already belongs to another row (for example an unclaimed invite), the old email is kept and a warning is logged; merging the two rows is not built. The table reflects Cognito as of each user's latest ID token, which refreshes about hourly.
- **`lambda.ts`:** the Lambda handler. On the first invocation in each instance it reads the database URL (from SSM when deployed), creates a Prisma client, wraps the app with `@fastify/aws-lambda` (this must happen before the app starts, because the adapter adds a request decorator), and reuses all of it afterwards. It uses Cognito identity and JSON logging, expects API Gateway HTTP API payload format 2.0, and exports a close function for local tests.
- **`errors.ts`:** maps errors to status codes. Every error response has an error code and a message, plus details for schema failures.
  - Zod failures give 400 with details. Handler validation errors give 400.
  - Login and access failures give 401 and 403. Not-found errors give 404.
  - Conflicts give 409, and so do database duplicate-key and foreign-key errors. A database record-not-found error gives 404.
  - Fastify's own client errors, such as malformed JSON, keep their status.
  - Anything else gives a generic 500 that hides the real message, and is logged.
  - Unknown routes get a JSON 404.
- **`responses.ts`:** the output contract. There is one strict Zod schema per view (me, store, member, work type, shift type, template, availability period and submission, assignment, schedule, builder view, eligibility, schedule validation, cover request, cover preflight, health), mirroring the domain models.
  - Every route declares a schema for each success status, with 204 routes declaring an empty body.
  - TypeScript checks that each route's return value matches its schema.
  - Fastify validates each response while serializing it. Because the objects are strict, an added, missing or renamed field fails as a logged 500 rather than silently reaching clients.
  - The app refuses to start if any route is registered without response schemas.
  - The cover preflight's same-day assignment times are full ISO timestamps, unlike the hour-minute text used elsewhere.
- **`schemas.ts`:** shared request schemas for IDs, dates, times, weekdays, optional text, query-string booleans and the store path parameters.
- **`server.ts`:** the local server. It uses the dev header, listens on 127.0.0.1 at the port from the environment (default 3000), and shuts down cleanly. Run it with `npm run dev`, which uses tsx in watch mode.
- **`routes/`:** one file per area. All paths below are under a store's path unless noted. Creates return 201 and deletes return 204.
  - **me** (outside the store path): the caller and the stores they can open. The first call a client makes after sign-in.
  - **stores:** create (the caller becomes owner) and list the caller's stores, outside the store path. Get, rename and delete inside it; the handlers allow rename and delete only for the owner.
  - **members:** members can list and get, with archived members on request. Admins add by email (with an optional name for people not yet signed up), change type, remove (archive) and replace qualifications.
  - **work types** and **shift types:** members can read, admins write. Delete archives.
  - **weekly templates:** admin only, including reads.
  - **availability periods:** members read, admins create, update, open, close and delete.
  - **availability submissions:** employees can only list their own (the list is filtered to them). Get, replace and delete are allowed for yourself, or for anyone if you're an admin.
  - **schedules:** admins list everything; employees never see drafts (left out of lists, and not found when fetched). Admins create, add and remove weeks, publish, delete, and use the builder and validation views.
  - **assignments:** admins create a slot on a schedule day, update, delete, and view eligibility. Members can fetch a single assignment.
  - **cover requests:** any member. List (my requests by default, or available, or admin), get, preflight check, create, and the actions accept, decline, open, cancel and redirect. The requester and actor always come from the caller, never from the request body.
- **Tests.** `src/api/api.spec.ts` has 22 tests that inject requests against a mocked database. They cover login, store access, admin guards, `/me` (including that the Cognito ID never leaks), the add-member body, the status-code mapping, the response contract (startup rejects a route without a schema; a response that breaks its schema becomes a 500), hidden drafts, the availability self-or-admin rule, and that the cover requester can't be spoofed.
  - The Jest config compiles the ESM-only `cookie` package, which Fastify's inject helper needs. Its patterns match both path separators so they work on Windows.
  - `src/dev/test-api.ts` covers every route over real HTTP against a running server (the API_URL setting defaults to port 3000). It sends 95 requests through a realistic scenario:
    - `/me`;
    - create, rename and delete a store;
    - member management, including inviting a new person by email;
    - create, update and archive for each kind of configuration;
    - the availability period lifecycle and submissions;
    - building a schedule from a template, adding and removing weeks, filling slots, validating, publishing and deleting a draft;
    - every cover-request transition, including a swap;
    - permission refusals, conflicts and validation failures along the way.

    It then builds the app's route table in-process and fails if any route was never called; all 62 currently are. Because the server validates every response against its schema, a passing run also confirms every response shape. It creates its own records far in the future and deletes them, so it can be re-run.
  - `src/api/cognito.spec.ts` (13 tests) covers every branch of the Cognito identity function: no claims, access tokens, known sub, profile sync (changed name and email, unverified email, missing name, email clash), unverified or missing email, linking an invite, creating a user, a parallel first sign-in, a taken email, unexpected errors, and that claims come only from the Lambda event.
  - `src/dev/test-lambda.ts` (also verified with a pool cap of 2) calls the real Lambda handler with fake API Gateway HTTP API events against Postgres, with no AWS account needed. It covers no claims, the dev header, forged event headers and access tokens (all 401), unverified email, profile sync (name, unverified and verified email changes, an email clash, and the synced profile showing in other views), first sign-in linking a seed row, an email takeover attempt (409), path, query and body passing through the adapter, a brand-new sign-up that creates a store, an admin invite followed by the invitee's first sign-in, and six parallel first requests that resolve to one row. It restores the seed rows' Cognito IDs, names and emails, and deletes what it creates.

### API contract and typed client (`client/`)

- **`client/generate.ts`** (`npm run openapi`) builds the app in-process with `@fastify/swagger` and the Zod type provider's `jsonSchemaTransform`.
  - It writes **`client/openapi.json`**, an OpenAPI 3.1 document covering all 62 operations on 37 paths with their request and response schemas.
  - It also writes **`client/schema.d.ts`**, the TypeScript types generated from that document by `openapi-typescript`.
  - Both files are generated: don't edit them; rerun the script.
  - `npm run openapi -- --check` exits 1 if either file is out of date, and CI runs it right after the typecheck.
- **Security in the document:** a global bearer-JWT scheme (`cognito`) applies to every route. `/health`, the only route marked `config.public`, gets `security: []`. The description says the token must be a Cognito ID token.
- **Swagger never reaches the Lambda.**
  - `buildApp` accepts a `registerFirst` hook, and only the generator uses it to register `@fastify/swagger`.
  - `/health` sits inside a plugin so it loads after that hook, like every other route.
  - `@fastify/swagger`, `openapi-typescript` and `openapi-fetch` are dev dependencies.
  - `openapi-typescript` 7.13 declares a peer dependency on TypeScript 5. A `package.json` `overrides` entry points it at this project's TypeScript 6, and its output compiles cleanly. `npm ci` stays strict for every other package.
- **`client/index.ts`** exports `createApiClient({ baseUrl, getIdToken, fetch? })`.
  - It's an `openapi-fetch` client typed against `schema.d.ts`, with middleware that adds `Authorization: Bearer <ID token>` whenever `getIdToken` returns one.
  - Paths, path and query parameters, bodies and responses are all checked at compile time.
  - The frontend will import it.
- **`client/client.spec.ts`** (5 tests) routes the client's requests into the real app with `inject`, using a fake identity where the bearer token is the user ID. It covers:
  - a public route with no token;
  - a 401 when signed out;
  - a token, path parameter and body reaching a real route (201);
  - `@ts-expect-error` assertions that an unknown path and a wrong body type fail to compile;
  - the generated document matching the committed `openapi.json`.

### Backups (`src/backup/`)

A logical backup in plain Node, because the Lambda Node runtime has no `pg_dump` binary and a container image would cost upkeep and need its version kept in step with Neon's.

- **`backup.ts`:**
  - A backup is a gzipped JSON file. It holds a format and version marker, the creation time, the names of the applied migrations, and every table's rows as Postgres's own JSON. The schema is not included; it comes from the migrations in git.
  - Taking a backup reads every table in one read-only, repeatable-read transaction, so all tables come from the same moment.
  - Restoring requires an empty target database with exactly the backup's migrations applied, and the same table list. Otherwise it refuses with a clear message. It inserts tables in foreign-key order, worked out from the database catalog, and lets Postgres convert each JSON field to its column type. It all happens in one transaction, so a restore either fully succeeds or changes nothing.
  - A shortcut, noted in the code: the whole database is held in memory, which is fine for a few-MB database. Switch to a `pg_dump` container image if it ever passes about 100 MB.
- **`lambda.ts`:** the daily backup handler. It reads the database URL the same way as the API Lambda. EventBridge Scheduler is meant to trigger it once a day. It writes to `daily/<date>/scheduler-<timestamp>.json.gz` in the bucket named by `BACKUP_BUCKET`, logs the size and row count, and fails before touching the database if the bucket isn't set. An S3 lifecycle rule should expire old backups. On Neon, each run wakes the database for a few minutes a day, which is negligible.
- **`cli.ts`:** `npm run db:backup -- <file>` writes a backup of `DATABASE_URL` to a file. `npm run db:restore -- <file>` loads one into `DATABASE_URL`. To recover: download the backup from S3, create a fresh database (for example a new Neon branch), run `prisma migrate deploy` on it, then restore into it.
- **Tests:**
  - `backup.spec.ts` has 8 tests: foreign-key ordering and cycle detection, the file format round trip and rejecting other files, the S3 key and upload with S3 mocked, the missing-bucket guard, and pool-size parsing.
  - `src/dev/test-backup.ts` is the real round trip. It adds a far-future fixture so all 19 tables have rows (nulls, enums, dates, times, and text with quotes, Unicode, an emoji, newlines and backslashes). It backs up with the CLI, creates and migrates a scratch database, restores with the CLI, and checks every row of every table is identical and reads back correctly through Prisma. It then checks that a second restore (non-empty target) and a migration mismatch are both refused. It drops the scratch database and removes the fixture.

### Deployment (`infra/`, `cdk.json`)

Deployed with the AWS profile `personal-iam-admin` (an IAM user with admin rights; the root user has MFA and no access keys; `AWS_PROFILE` and `ALERT_EMAIL` are set in the local `.env`) in **us-east-1**, as two CloudFormation stacks: **`SchedulingApp`** (the app, deployed by CI) and **`SchedulingAppCi`** (GitHub's deploy role, deployed only by hand). The backup-failure alarm emails a confirmed subscriber. The account is CDK-bootstrapped. `cdk-outputs.json` (gitignored) holds the outputs from the last deploy: API URL, user pool ID, app client ID, backup bucket and function names. The first three are what the frontend needs, and none of them are secrets.

- **`infra/scheduling-stack.ts`** defines everything:
  - **Cognito user pool** (Lite plan, free): self sign-up, sign-in with email, required verified email and name. An email change stays pending until verified, so the API never sees an unverified email for an existing user. Recovery is by email only, with Cognito's built-in email sender (roughly 50 emails a day). Passwords need at least 10 characters with a lowercase letter and a digit. Deletion protection is on and the pool is kept if the stack is deleted.
  - **App client:** no secret, because it's for a browser. It allows SRP sign-in for the frontend and admin password sign-in, which only works with IAM credentials and is used by the smoke test. Unknown users get the same error as a wrong password. It can read email, verified-email, name and phone number, and write email, name and phone number.
  - **HTTP API** with a Cognito **JWT authorizer**, whose audience is the app client. `/health` is open; `/{proxy+}` requires a token, so requests without one get a 401 from the gateway and never run Lambda. **CORS** is answered by the gateway (preflights skip the authorizer) for the origins in `ALLOWED_ORIGINS` at deploy time (comma-separated; default `http://localhost:5173`), allowing the authorization and content-type headers. The default stage is throttled to 10 requests a second with bursts of 20, as a cost guard.
  - **API Lambda:** Node 24 on ARM, 512 MB, 10-second timeout, pool of 2, source maps on, logs kept 2 weeks. Its role may only write logs and read the one database-URL parameter (decrypting only through SSM).
  - **No reserved concurrency.** The account-wide limit is 10 concurrent Lambdas (the new-account default). That already caps database connections at about 20, and AWS refuses reservations while the limit is that low. A limit increase is free to request if ever needed.
  - **Backup bucket:** private, S3-managed encryption, HTTPS only, backups deleted after 35 days, kept if the stack is deleted.
  - **Backup Lambda:** 512 MB, 2-minute timeout, pool of 1. Its role may write only under `daily/` in that bucket, plus read the database-URL parameter.
  - **Daily schedule:** an EventBridge rule at 08:00 UTC, with 2 retries.
  - **Alert emails:** an SQS queue (60-second visibility, SQS-managed encryption) that the API Lambda may only send to, with a dead-letter queue after 3 failed tries (kept 14 days) and an alarm on it to the same SNS topic. A sender Lambda (256 MB, 10 seconds, at most 2 at once, batches of 10, partial-batch retries) sends through SES from `ALERT_EMAIL` (or `emailFrom`); the stack creates that SES email identity, so the first deploy emails a verification link that must be clicked. The sender may only call `ses:SendEmail`. The SES account starts in the sandbox (mail only to verified addresses, 200 a day): request production access, and ideally verify a domain, before staff rely on it. Lambda's queue polling uses SQS requests continuously but stays inside SQS's always-free million requests a month. **Off switch:** deploying with `EMAIL_ALERTS=off` removes the queue, sender, SES identity and alarm, and the API stops queueing; in-app notifications are unchanged. Turning it back on recreates the SES identity, which has to be verified again.
  - **Alarm:** fires when the backup Lambda reports any error within an hour, and notifies an SNS topic. An email address is subscribed only when `ALERT_EMAIL` is set at deploy time; the subscription must then be confirmed from the email.
  - Both Lambdas bundle all their code, including the AWS SDK, so what's deployed is exactly what was tested. Prisma's query compiler is WebAssembly embedded as base64 JavaScript, so it needs no native binary. Bundles are about 6–7 MB.
- **`infra/ci-stack.ts`** (`SchedulingAppCi`; deploy with `AWS_PROFILE=personal-iam-admin npx cdk deploy SchedulingAppCi`):
  - Creates the account's GitHub **OIDC provider**, which lets GitHub get short-lived AWS credentials without stored keys.
  - Creates the role **`scheduling-app-github-deploy`**, with one-hour sessions. Only jobs in the `production` environment of `raghavsinha/scheduling_app` can assume it; the trust policy checks the OIDC token's audience and `sub` claim.
  - **This repo uses GitHub's immutable subject format**, so the `sub` is `repo:raghavsinha@55924032/scheduling_app@1383488339:environment:production` (owner and repo numeric IDs), not plain `repo:owner/name:...`. The first CI run failed until the trust policy matched it. Because of the IDs, a deleted-and-recreated repo with the same name can't assume the role. `gh api repos/OWNER/REPO/actions/oidc/customization/sub` shows the format, and `infra/app.ts` holds the IDs.
  - The role's permissions:
    - assume CDK's bootstrap roles (`cdk-hnb659fds-*`);
    - **read only** the three deploy-secret parameters, with KMS decryption limited to SSM. IAM's policy simulator confirms it can't write or delete them, or read any other parameter;
    - describe the `SchedulingApp` stack;
    - invoke the backup Lambda and read backups under `daily/`;
    - Cognito admin create, set-password, sign-in, update and delete, on this user pool only.
  - It has no direct admin rights. But CloudFormation deploys with admin rights through the bootstrap roles, so anyone who can run a production job can change the account. The real protection is the trust policy plus who can push to `main`.
  - It refers to the app stack's pool, bucket, backup function and stack ID through CloudFormation exports. `cdk.json` sets cross-stack references to `strong`, so those resources can't be replaced while the CI stack uses them.
- **`infra/secrets.ts`:** deploy secrets live in **SSM Parameter Store** as SecureStrings (free, KMS-encrypted, IAM-controlled), and **AWS is their source of truth**. Nothing is stored in GitHub, and deploys never read them from `.env`.
  - The three parameters are `/scheduling-app/database-url` (Neon pooled URL, also read by the Lambdas), `/scheduling-app/direct-database-url` (for migrations and smoke-test cleanup) and `/scheduling-app/alert-email`.
  - **`npm run secrets:push`** (admin profile) writes `NEON_DATABASE_URL`, `NEON_DIRECT_URL` and `ALERT_EMAIL` from the local `.env` to SSM, updating only values that changed. Run it whenever a Neon password or the alert email changes; nothing else writes these parameters.
  - **Optional settings** (`infra/secrets.ts` `OPTIONAL_PARAMETERS`, pushed the same way when set in `.env`; the CI role may read them):
    - `WEB_DOMAIN` + `WEB_CERTIFICATE_ARN`: the site's own address. The certificate is requested outside the stack (ACM, us-east-1, DNS validation) so a deploy never waits on DNS; the stack adds the name as a CloudFront alias, allows it in CORS, outputs it as `SiteUrl` and links to it from alert emails (`APP_URL`). The CloudFront address (`WebUrl`, used by the smoke test) keeps working. The DNS for the name, and for the certificate's validation record, is a CNAME at the DNS host (Cloudflare: DNS only, not proxied).
    - `EMAIL_FROM`: the alert emails' sender, on a domain verified in SES with Easy DKIM outside the stack. Without it, alerts come from `ALERT_EMAIL`, whose SES identity the stack creates (and keeps either way).
  - Reading checks that the pooled URL is the `-pooler` endpoint, the direct URL isn't, and the email looks like an email. Missing parameters give an error naming them and pointing at `secrets:push`.
  - In GitHub Actions it prints `::add-mask::` for every value and both Neon hostnames, so the public logs never show them.
  - `infra/secrets.spec.ts` has 5 tests. The file has no CDK imports, because the smoke test uses it too.
- **`infra/app.ts`:** the CDK entry point. It defines both stacks, loads `.env` for `ALERT_EMAIL`, and tags everything `project=scheduling-app`.
- **`infra/deploy.ts`** (`npm run deploy`, with extra arguments passed to `cdk deploy`). It deploys only `SchedulingApp`. Credentials come from `AWS_PROFILE` (the local `.env`) or, in CI, from the environment (OIDC). It runs these steps:
  1. Reads the deploy secrets from SSM, masking them in CI.
  2. Typechecks the app and infra, and runs the unit tests (`SKIP_TESTS=1` skips them).
  3. Runs `prisma migrate deploy` on Neon over the direct URL. Migrations always run before the code deploy.
  4. Runs `cdk deploy SchedulingApp` with the alert email from SSM, writing `cdk-outputs.json`.

  It never writes secrets. A deploy with the `.env` Neon values blanked out succeeded, which confirms it reads only from SSM.

  It never seeds Neon.
- **`src/dev/test-deployed.ts`** (`AWS_PROFILE=... npx tsx src/dev/test-deployed.ts`): a smoke test of the live stack. It checks:
  - the gateway rejects missing and invalid tokens;
  - a throwaway Cognito user (created without sending email) gets real tokens;
  - the app refuses access tokens;
  - the first sign-in creates the user in Neon, and store create, get, members and delete work;
  - a Cognito name change syncs on the next token;
  - invoking the backup Lambda writes a backup to S3 that decodes correctly.

  It deletes the Cognito user and its Neon rows afterwards, using the direct URL read from SSM.
- **Verified on the first deploy:**
  - the smoke test passed;
  - a backup downloaded from S3 restored cleanly into a fresh, migrated database with `db:restore`;
  - neither Lambda logged an error or warning;
  - after the smoke test, Neon held no data (4 migrations, 0 users).

  Measured times: a cold start takes about 0.8 s to load the code plus about 2.8 s for the first request (reading SSM, connecting to Neon over TLS, starting the app). Warm requests take 4–450 ms. Peak memory was about 360 MB of the 512 MB.

### CI/CD (`.github/workflows/ci.yml`)

GitHub Actions, on pull requests, pushes to `main` and manual runs. The repo is **public**, so run logs are public. **No secrets are stored in GitHub.** The deploy job reads them from SSM through its OIDC role, the scripts mask them (and the Neon hostnames), and `configure-aws-credentials` masks the AWS account ID. Actions minutes are unlimited for public repos.

- **test** (every run): install, generate the Prisma client, typecheck the app and infra, run the unit tests (with JSON results), build, and `cdk synth`, which compiles both stacks and bundles both Lambdas. It writes pass counts and any failures to the run summary and keeps the results as an artifact for 30 days.
- **integration** (every run): a Postgres 17 service container. It migrates, seeds, starts the local API server, and runs every `src/dev/test-*.ts` script except `test-deployed.ts`, each in its own collapsible log group. It lists each script's result in the summary, fails if the server logged an error, and keeps the server log as an artifact for 30 days.
- **deploy** (pushes or manual runs on `main`, after both jobs pass; one deploy at a time, never cancelled midway):
  - It runs in the GitHub environment `production`, which only allows the `main` branch and holds one secret, `AWS_DEPLOY_ROLE_ARN`. The ARN is not a credential; it is stored as a secret only so GitHub masks it, because GitHub prints action inputs in the public logs and the ARN contains the account ID. No credentials are stored in GitHub. Deploys are automatic, with no approval step.
  - It signs in to AWS through OIDC.
  - **Pre-deploy backup:** finds the backup function from the stack outputs, invokes it, and fails the deploy if the backup fails, so every deploy has a restore point.
  - Runs `npm run deploy` without re-running tests (`SKIP_TESTS=1`), with CloudFormation events in the log.
  - Runs the deployed-stack smoke test.
  - Writes the backup key and the API URL, user pool ID and app client ID to the run summary, and links the environment to the API URL.
- **Build logs:** every run keeps its full step-by-step log in GitHub (downloadable; kept for 90 days by default, adjustable in repo settings). The run summary page shows the highlights. The `production` environment page lists every deploy with its commit and logs. CloudFormation keeps each stack update's events, and CloudWatch keeps Lambda logs for 2 weeks.
- `actionlint` (run locally in Docker) reports no problems with the workflow. Its single-quoted JavaScript snippets carry shellcheck SC2016 suppressions.

### Web app (`web/`)

React 19 + Vite + TypeScript, its own package (`npm ci --prefix web`), with TanStack Query for server data and React Router for pages. It calls the API only through the typed client in `client/` (imported as `@client`).

- **Built to swap parts:**
  - **Modules** (`web/src/modules/<feature>/`): each feature exports an `AppModule` with its routes (global or inside `/stores/:storeId`), nav items (label, audience `everyone` or `admin`, order) and top-bar widgets. `web/src/app/modules.ts` is the only list; the shell builds the routes, the sidebar (wide screens), the bottom tabs (phones) and the top bar from it. Adding or removing a feature is one line there. A person's home in a store is the first nav item they can see, so admins land on their first admin page and employees on their first employee page.
  - **Services** (`web/src/services/`): `AuthService` is the sign-in interface (session check, the headers that identify the caller, sign out, and its own sign-in screen). Two implementations: Cognito (`cognito.tsx`, loaded only when used; sends the ID token) with the app's own sign-in screen (`CognitoSignIn.tsx`: sign in, create an account with name, the emailed code and resending it, forgotten password, and the new-password step for accounts an admin created), which calls Amplify's headless auth functions through a small `CognitoClient` interface so tests can pass a fake user pool and local dev (`dev.tsx`, signs in by email through the local server's dev header). The API client is built from whichever is active, and both are provided through `ServicesProvider`, so tests pass fakes.
  - **Store context** (`app/store.tsx`): every store route gets the store and the caller's role from `/me`; `<AdminOnly>` wraps admin pages. A store the caller isn't in goes back to the picker.
  - **Shared store data** (`app/data.ts`): the members, work types and shift types queries, with one query key each, so a change on one screen refreshes every screen that shows it.
  - **UI kit** (`ui/index.tsx`, `ui/styles.css`): buttons, cards, fields, badges, banners, a query loader, tables, tabs. The look (the wireframes' palette) is CSS variables in one file.
- **Config:** deployed builds read `/config.json` (API URL and Cognito IDs), which the stack writes at deploy time, so one build runs anywhere. `npm run dev --prefix web` uses `web/.env.local` (see `web/.env.example`): by default dev sign-in against the local API server, proxied at `/api`, so no CORS.
- **Built so far:** the shell (top bar with the store's name, or a switcher with several, and sign out, sidebar, phone tabs), screen 1 (sign in), screen 2 (store picker; skipped with one store; create a store with the browser's time zone) screen 14 (notifications, plus the top-bar bell with the unread count, refreshed on focus, after actions and every 5 minutes; opening one marks it read in place), screen 7 (Team: roster with roles and qualifications, invite by email with an optional name and a role, edit qualifications, make admin or employee, remove with a confirmation, show removed members; the owner can't be demoted or removed) and screen 8 (Setup: work types with reordering, rename and archive or restore; shift types with hours per weekday, "copy Monday to every day" and archive or restore; weekly templates as a day-by-shift grid of role tiles, one per person needed, with explicit Save, default switching and archiving). The full screen-by-screen plan is in `FRONTEND_PLAN.md`.
- **Tests** (`npm test --prefix web`, Vitest + Testing Library, 172 tests):
  - **User-flow tests** (`web/src/flows/`), organised by the stories in `USER_STORIES.md` (section 10 maps stories to tests). They drive the real app (real module list, real sign-in screens, real API wiring) and replace only the network, with an in-memory backend (`web/src/test/backend/`) that starts from the seed's data, enforces the API's sign-in, membership and admin rules, and keeps state. Its routes are declared with `route()`, typed against `client/schema.d.ts`, so a fake that returns the wrong shape or a route that no longer exists fails the typecheck. `scenarios.ts` adds situations on top of the seed. Each file goes from single steps to a full journey: `access` (sign in, picker, switching, foreign-store links, creating a store, signing out), `sign-in` (the Cognito screen against a fake user pool, `web/src/test/cognito.tsx`, with the deployed pool's password rules: wrong password, new account and its code, invited person, unconfirmed account, forgotten password, temporary password) `notifications` (bell, reading, mark all read, dismissing, per person and per store), `team` (roster, invites, qualifications, roles, removing, a new hire from invite to first sign-in) `setup` (work types, shift types, templates, and a new store set up from empty), `availability-periods` (create, edit, close and reopen periods, who has answered, reminders, filling in for someone), `availability` (shifts by weekday or times by date, weekly count, withdraw, closed periods) and `schedules` (new drafts from a template, a copied week or empty days; deleting drafts; archiving). `journeys/` follows one story across several screens and people: an availability request from the admin to two employees and back, and getting ready for a first schedule.
  - **Shell tests** (`web/src/app/app.test.tsx`): the module registry and role filtering, with made-up modules.
  - New screens add handlers to the fake backend and a flow file named after their stories.
- **Hosting:** a private S3 bucket behind CloudFront (HTTPS only, North America and Europe edges, unknown paths serve `index.html`). Hashed assets cache for a year; `index.html` and `config.json` are never cached and are invalidated on deploy. The CloudFront address is added to the API's CORS origins automatically (`WebUrl` output). CI typechecks, tests and builds the web app before synth; `npm run deploy` builds it too. If `web/dist` is missing at synth, the files are skipped with a warning.

### Logging (CloudWatch)

All three Lambdas log one JSON object per line, with IDs only (never emails, names or request bodies), so CloudWatch Logs Insights can filter on any field.
- **API:** one line per request instead of Fastify's two: method, route pattern, path, status, milliseconds, user ID, store ID, the caller's role in that store and the Lambda request ID; 4xx responses add the error code and the message the caller saw, and log as warn; 5xx log as error, with a separate stack-trace line. A line also records how many alert emails each change queued.
- **Backup:** Backup started → Database read (backup timestamp, table, migration and row counts, rows per table) → Backup verified (the gzipped bytes are decoded and compared with what was read: timestamp, migrations and every table's row count) → Uploading to S3 → Backup uploaded (bucket, key, backup timestamp, upload timestamp, bytes, rows, ETag, total milliseconds). On failure, one error line names the step that failed.
- **Sender:** a line per email (notification ID, SQS and SES message IDs, or the error and whether it will be retried) and a summary per batch.

### Concurrency model

- The default Postgres isolation level (READ COMMITTED) is used everywhere. Correctness comes from explicit row locks plus conditional updates, not from SERIALIZABLE transactions.
- Every cover state change uses a conditional update that only succeeds if the status (and, for accepts, the recipient) is still what was read; zero rows updated means a conflict.
- Accept and redirect lock the request row first. Accept and admin assignment edits lock the affected employees' membership rows in sorted order, so concurrent changes to one person's shifts happen one at a time. Assignment edits also take a share lock on the schedule, so publishing waits for them.
- Publishing and archiving take the schedule's update lock; every content change (assignment edits, batches, add-week, remove-week, cover handovers) takes a share lock first, so a revision snapshot never contains half a change. Lock order everywhere: schedules (by id), cover requests (by id), then members (by user id).
- Assignment updates and deletes are conditional on the `updatedAt` read under the lock, so of two concurrent edits to one slot the second gets a 409; clients can also send the version they last saw.
- Email queueing claims notification rows with SKIP LOCKED, so concurrent requests never queue the same email twice.
- Accepted limits:
  - configuration handlers do read-then-write without locks; duplicate-name races are caught by the database's unique constraints and returned as 409s. That is the intended guard, not a gap;
  - the first edit of a schedule published before revisions existed upgrades its share lock to create revision 1, so two such first edits at the same moment can deadlock once (Postgres aborts one with an error; retrying works).

### Local setup notes

- Start Docker Desktop. Its install path on this machine is under the user's local programs folder, not Program Files. Then bring up the compose Postgres service.
- Then install dependencies, generate the Prisma client, apply migrations (use migrate deploy on an existing database; migrate dev may want to reset), seed, typecheck and run the tests. All of these are npm scripts or Prisma CLI commands listed in `package.json`.
- The baseline migration is only safe on an empty database.

### Backend work completed on 2026-12-26

Everything on the open-backend-work list from the wireframe review is built (details in the sections above):

1. Store time zone (IANA, validated) and the per-store cover-approval setting, editable by admins.
2. Cover approval: accept waits as PENDING_ADMIN; admin approve re-checks and hands over; admin reject counts as declined.
3. Cover expiry at the end of the shift's day in the store's time zone, applied lazily before cover reads and actions; a request can't be made for a shift whose day is over.
4. Archiving: one schedule, unarchive, and bulk archive before a date; archived schedules are read-only and hidden by default and from employees.
5. Published schedules stay editable (assignments, batches, add and remove week); an admin edit closes a cover request only when it changes the requester's own shift, with a notification.
6. Revisions with full snapshots: each publish stores revision N with its note; employees (and my-shifts) see the latest snapshot; cover handovers update the snapshot too; admins see "unpublished changes", the revision list and any past revision; the draft note autosaves; schedules published before revisions get revision 1 on their first edit.
7. Copy a week, for new schedules and added weeks.
8. Schedule list sorted by date, archived ones hidden by default; each schedule carries its latest revision, so the client can mark the last published one.
9. Best-fit stars (0–3) on eligibility.
10. Batch assignment changes in one transaction.
11. Version checks on assignment edits and deletes.
12. In-app notifications with unread, read and dismissed.
13. Alerts as an email sidecar: creator and outbox in the API, SQS queue with dead-letter queue and alarm, SES sender Lambda, every strict type, admin-written messages (the blank type) with read counts, and availability requests and reminders.
14. My upcoming shifts.
15. CORS on the API Gateway.
16. Concurrency: add-week and remove-week now lock against publish; concurrent edits of one slot conflict instead of overwriting.
17. Smaller items: phone number synced from Cognito; the admin-route permission rule is enforced by a test; a test proves publishing never runs validation.

Deployed on 2026-12-26 (CI run 51943904159). The SES sender address is verified; the account is still in the SES sandbox, so only verified recipients get emails until production access (which in practice needs a domain).

### Suggested next steps

1. Optionally require the CI checks to pass before merging into `main` (branch protection).
2. The frontend screen plan exists: a wireframe canvas at https://claude.ai/artifact/Fnf4ude7hcPc5M8dQntZ3p (private to the owner).
   - It has 15 screens and an alert email. Employees use a phone: sign in, stores, my shifts, shift detail and cover request, covers, availability, notifications. Admins use a laptop: team, setup, availability periods, schedules, schedule builder (Build and Review tabs), store settings, messages.
   - It includes a screen map and a build order: shell, then admin setup, availability, schedules and the builder, then shifts, covers and settings.
   - Screens that depend on the product decisions are tagged "Needs API".
   The shell is built (see Web app). Next, in the wireframe's order: admin setup (team, setup, availability periods), employee availability, schedules with the builder and review, my shifts with shift detail and covers, store settings, messages: all built. Each is a new module in `web/src/modules/` plus one line in `web/src/app/modules.ts`.
3. SES production access (in practice it needs a domain) before real staff rely on alert emails; until then only verified addresses receive them. `EMAIL_ALERTS=off` turns emails off without touching in-app notifications.
