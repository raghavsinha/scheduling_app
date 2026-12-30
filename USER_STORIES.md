# Restaurant Scheduling App — User Stories

**Last updated:** December 26, 2026  
**Scope:** Administrator and employee experiences, from account access and store setup through schedule publication, availability, covers and swaps.  
**Source:** Project README (December 26, 2026, after the backend work list was completed and the web app shell was built) and the agreed product decisions.

## 1. Purpose and status

The app helps restaurant managers build and publish schedules quickly, collect staff availability, and let staff resolve shift coverage and swaps without requiring manager intervention for every transaction.

Stories describe user-facing capabilities rather than particular pages or API designs. Each has a stable ID, a role, a goal, a benefit, and acceptance criteria. They can be used to design the frontend, create development tickets, and write end-to-end tests.

| Status | Meaning |
|---|---|
| **UI built** | The backend is done and a web screen for it exists, covered by a frontend flow test (see section 10). |
| **Backend ready** | Corresponding behavior is implemented in the handlers/API and deployed. The web screen for it is not built yet. |
| **Planned** | Intended capability not yet implemented, or a frontend/auth-provider workflow still to be integrated. |
| **Decision needed** | Product rule or capability that must be resolved before implementation; not a commitment to ship. |

Current state: the backend is deployed on AWS (Lambda, API Gateway, Cognito, SQS, SES) with Neon Postgres and daily S3 backups, and is covered by 185 unit tests, 17 database-backed integration scripts (all 81 HTTP routes exercised) and a deployed-stack smoke test. The web app (`web/`) has its shell, sign-in, store picker and notifications; the other screens are being built module by module, following the wireframe's order. This document is a product specification, not a code audit.

## 2. Roles and permissions

There are two store membership types: **ADMIN** and **EMPLOYEE**. Ownership is a privilege within the admin role, not a third membership type.

- **Administrator:** Manages a particular store, staff, qualifications, scheduling configuration, availability periods, draft schedules, and cover-request oversight. An admin may also be a scheduled worker and submit availability or request coverage for their own shifts.
- **Employee (non-admin):** Participates in the store, submits their own availability, views published schedules, and requests or accepts coverage and swaps. Cannot configure the store, edit schedules directly, or administer other members.
- **Store owner:** An admin with exclusive store rename/delete permissions and protected membership. The owner cannot be demoted or removed.
- **Signed-in user without a membership:** Can view their own identity, create a store and become its owner/admin, but cannot access an existing store until granted membership. This is an account state, not a third user type.

Roles are per store: a person may be an admin in one store and an employee in another. All shared user stories apply to both roles, subject to the store's current membership and ownership rules.

### 2.1 Permission overview

| Capability | Admin | Employee |
|---|---|---|
| Sign in, view own profile, list and open own stores | Yes | Yes |
| Create a new store and become its owner | Yes | Yes |
| Rename/delete an existing store | Owner only | No |
| View members and qualifications, including archived members when requested | Yes | Yes |
| Add, change role, archive members, replace qualifications | Yes | No |
| Read work/shift types | Yes | Yes |
| Manage work/shift types and weekly templates | Yes | No |
| Read weekly templates | Yes | No |
| Read availability periods | Yes | Yes |
| Manage availability periods | Yes | No |
| View/submit/replace/delete availability | Own and other members' | Own only |
| View schedules | All statuses, the working copy and every revision | The latest released revision of published schedules (drafts and archived hidden) |
| Create schedules, edit drafts and published schedules, publish revisions, archive | Yes | No |
| Use builder, eligibility and validation | Yes | No |
| Retrieve an individual assignment | Yes | Yes; draft visibility must be consistent with schedule access (see decision D-03) |
| Create cover/swap requests on own published shifts | Yes | Yes |
| Accept eligible open requests or addressed requests; decline addressed requests | Yes | Yes |
| Redirect, reopen, cancel own requests | Yes | Yes |
| View own/incoming/open requests | Yes | Yes |
| View all store cover requests and events | Yes | No |
| Approve or reject accepted covers (when the store requires approval) | Yes | No |
| Force reassignment or cancellation of another person's cover | Not supported (an admin edit to the shift closes the request instead) | No |
| Change store time zone and cover-approval setting | Yes | No |
| Read and manage own notifications | Yes | Yes |
| Send messages to staff and see read counts | Yes | No |

The API currently exposes member contact information and qualifications to active members. A narrower privacy policy, if desired, is a future decision (D-06). Client-side role checks are for usability only; the API must independently enforce permissions.

---

## 3. Shared account and store access stories

These stories apply to both admins and employees.

### Account and identity

#### SH-01 — Sign in securely · UI built
As a user, I want to sign in with my email using the application's authentication provider, so that I can access my account without the scheduling app storing my password.

**Acceptance criteria**
- Cognito owns authentication; the production API accepts authenticated identity from API Gateway, not client-supplied user IDs or local development headers.
- A verified email is required to establish a new identity or claim a pre-created user record.
- An unauthenticated user cannot access protected resources.
- The web app has its own sign-in screen backed by the deployed user pool (sign in, sign up with name and email, emailed code, forgotten password, new password for admin-created accounts). Locally it signs in by email against the development server.

#### SH-02 — Activate an invited account · UI built
As an invited staff member, I want my first sign-in to connect me to the account my manager already set up, so that my memberships and qualifications are available immediately.

**Acceptance criteria**
- A verified email matching an unlinked invited record connects it to the Cognito identity.
- Email matching is case-insensitive; a name supplied by Cognito supersedes the temporary name.
- An unverified email cannot claim someone else's account, and an email already linked to a different identity cannot be taken over.
- Repeated or concurrent first requests must not create duplicate users.

#### SH-03 — Create an account without an invitation · UI built
As a new user, I want to sign in even before I belong to a store, so that I can create my own store or be added later.

**Acceptance criteria**
- First verified sign-in without an existing user creates an identity record.
- A newly registered user has no automatic access to other stores.
- The user can create a store or wait for an admin to add them by email.

#### SH-04 — View my profile and change my name · UI built
As a user, I want to see my name, email, optional phone number and current store memberships, so that I can confirm which account I am using.

**Acceptance criteria**
- The profile returns public identity fields and active memberships, including role and joined date.
- Cognito's internal identity identifier and authentication credentials are not exposed.
- Verified email changes synchronize from Cognito when updated identity claims reach the API; a colliding email is not silently merged.
- **Settings → Your name** (every member, admin or not) changes the person's own name (PATCH /me). Only they can change it, and it's one account, so it changes in every store; the note under the field says so. Cognito's name is used only when the account is first linked or created.
- Phone number is synchronized from Cognito when present (unverified is accepted, as a contact detail only).

#### SH-05 — Sign out and recover account access · UI built
As a user, I want to sign out, recover forgotten credentials and complete required email verification, so that I can manage access to my account securely.

**Acceptance criteria**
- The web app's own sign-in screen handles Cognito sign-in, recovery (emailed code, new password) and email verification (with resending the code); signing out is in the top bar.
- Signing out clears locally held session credentials and protected views.
- Expired sessions can be renewed or require sign-in again; prior account data must not be displayed to a different user.
- Recovery must not create a second scheduling account for an already-linked identity.

#### SH-06 — Maintain my contact information · Partly built (name)
As a user, I want to keep my name, verified email and phone number current, so that my manager can identify me and future notifications reach the right address.

**Acceptance criteria**
- Email changes follow the identity-provider flow and its email verification rules; the name is changed in the app (SH-04).
- Phone number is maintained in Cognito and synchronized to the app; an in-app profile editor is not built.
- A duplicate email is handled without accidentally merging two people's records.
- The backend synchronizes verified email and phone number; there's no in-app editor for those.

### Store access and shared information

#### SH-07 — View and switch stores · UI built
As a user, I want to see the stores I own or actively belong to and select one, so that I can work in the correct location.

**Acceptance criteria**
- The store list contains only owned stores and active memberships, in name order.
- Each membership identifies the user's role; controls reflect the selected store rather than a global admin flag.
- A user without any stores sees a clear empty state.
- Signing in always shows **Your stores** (even with one), each tile marked Admin or Employee; opening one lands admins on Schedules and employees on My shifts. Links into a store (such as an invite) open it directly.
- The top bar's store menu switches to any other store and offers **Create a store**, for any account.
- Changing store context changes the scope of all subsequent data.

#### SH-08 — View store details · UI built
As a store member, I want to see the store's name and ownership information, so that I can identify the store I am working in.

**Acceptance criteria**
- Only active members may access store details through the authenticated API.
- A store ID from another store does not grant access.
- An archived member loses normal store access.
- The store's name is always shown in the top bar.

#### SH-09 — Create my own store · UI built
As a signed-in person, I want to create a store, so that I can organize staff and schedules for my own location.

**Acceptance criteria**
- The name is required and trimmed.
- Store creation and the owner's ADMIN membership succeed together or not at all.
- The new store appears among the creator's available stores.
- A person who is an employee elsewhere may still create and administer their own store.
- Offered on Your stores and from the top bar's store menu.
- The store's time zone starts as the creator's browser time zone and can be changed in store settings.

#### SH-10 — View the staff directory · UI built
As a store member, I want to see the people working in my store, so that I can identify coworkers, administrators and potential shift-trade partners.

**Acceptance criteria**
- Employees open Staff (on phones, its own tab; Settings is the gear in the top bar); admins use Team instead.
- Active members are listed as tiles: the owner first, then admins, then everyone else by name. The owner is labelled Owner and other admins Admin.
- Each tile shows the person's work types as tags. Contact details aren't shown.
- Only records belonging to the selected store are accessible.
- Contact visibility is subject to the future privacy decision D-06.

#### SH-11 — View work types · Backend ready
As a store member, I want to see the jobs defined by the store, so that I understand the responsibilities associated with each shift.

**Acceptance criteria**
- I can list and view role names, descriptions, display order and archived status.
- Archived work types are excluded from the normal list but can be included for reference.
- Roles are ordered by display order and then name.
- Employees cannot change work types.

#### SH-12 — View shift types · Backend ready
As a store member, I want to see standard shift names and their hours on each weekday, so that I understand what a morning, afternoon or closing shift means.

**Acceptance criteria**
- I can list and view shift definitions, including their weekday-specific start and end times.
- Archived shift types are excluded by default but remain retrievable when requested.
- A shift type may have different hours on different days or no configured hours on a particular day.
- These definitions are not necessarily the concrete hours of an individual assigned shift.

### Notifications

#### SH-13 — See my notifications · UI built
As a store member, I want every alert about my shifts, covers, availability and schedules in one place, so that I don't miss anything that needs my attention.

**Acceptance criteria**
- Notifications are per store and per person; a bell in the top bar shows the unread count.
- I can view unread or all notifications; opening one shows its full text and marks it read.
- I can mark all as read, and dismiss one for good.
- Each notification is also emailed (see SH-14); the in-app copy is the record.
- Notifications are created in the same transaction as the change that caused them, and never for the person who made the change.

#### SH-14 — Receive alert emails · Backend ready
As a store member, I want each notification emailed to me, so that I find out without opening the app.

**Acceptance criteria**
- One plain-text email per notification, with the store's name in the subject and a pointer back to the app.
- Emails go out right after the change through a queue; a failure never undoes the change, and failed sends retry.
- Only notifications from the last day are emailed, so turning email back on never sends a burst of stale alerts.
- While the AWS account is in the SES sandbox, only verified addresses receive emails; others are logged and dropped.
- There is no per-person opt-out yet.

---

## 4. Administrator stories

### 4.1 Store administration

#### AD-01 — Rename my store · UI built
As a store owner, I want to rename my store, so that its name stays accurate.

**Acceptance criteria**
- Only the owner can rename the store, even when other members are admins.
- The new name is trimmed and cannot be empty.
- Renaming does not change memberships or schedules.

#### AD-01a — Store settings · UI built
As a store admin, I want to set the store's time zone and whether covers need my approval, so that expiry and cover rules match how my store works.

**Acceptance criteria**
- Any admin can change the time zone (a valid IANA zone) and the cover-approval setting; only the owner can rename the store.
- The time zone decides "today" for the store: when cover requests expire and which shifts are upcoming.
- Turning approval on affects covers accepted from then on.

#### AD-02 — Delete an unused store · UI built
As a store owner, I want to remove a store I created by mistake or never used, so that it no longer appears in my store list.

**Acceptance criteria**
- Only the owner may delete it.
- Deletion is refused if it has non-owner memberships or work types, shift types, templates, schedules, availability periods or cover requests.
- For an empty store, the owner membership and store are removed atomically.
- A nonempty store is not silently destroyed; the user receives a conflict explanation.

### 4.2 Staff and qualifications

#### AD-03 — Add an existing user to my store · UI built
As an admin, I want to add staff by email and select their role, so that I do not need their internal user IDs.

**Acceptance criteria**
- The email is normalized; an existing account with the same email is reused.
- The membership is created as ADMIN or EMPLOYEE as selected.
- An existing membership cannot be duplicated. Adding the email of someone removed brings back their old membership (same person, history and qualifications) with the role chosen, and tells them "Welcome back".
- The account retains its memberships and roles in any other stores.
- They are told by an invite email with a button into the store (see AD-04).

#### AD-04 — Add a person who has not registered · UI built
As an admin, I want to add a future employee using their email and an optional name, so that I can prepare the staff roster before they sign in.

**Acceptance criteria**
- A user record is created if no account matches the email.
- The supplied name, or a fallback based on the email, identifies the invited person until first sign-in.
- The member can be configured and qualified before claiming the account.
- Adding someone sends them an invite: a MEMBER_ADDED notification and an email naming who added them. Its button, for someone without an account, is **Accept invite**, opening Create an account with their email filled in; for someone with an account it's **Open {store}**. Signing up with that email lands them in the store.
- Until they sign up, Team marks them **Invited** with a **Resend invite** button (lost email, spam). It's refused within 5 minutes of the last invite, and once they've joined.

#### AD-05 — Change a member's role · UI built
As an admin, I want to promote an employee to admin or change an admin back to employee, so that store management responsibilities can change.

**Acceptance criteria**
- Only admins can modify membership roles.
- Roles may be ADMIN or EMPLOYEE; the store owner must remain ADMIN.
- The change affects permissions in this store only.
- Access is determined from current membership, not stale frontend role state.

#### AD-06 — Archive a former staff member · UI built
As an admin, I want to remove staff who no longer work at my store without deleting their history, so that they cannot continue using the store.

**Acceptance criteria**
- The membership is archived and retains its identity and history.
- Archived people are excluded from default membership lists and from active scheduling candidates.
- Archived people cannot perform store operations as active members.
- The store owner cannot be archived.
- Their account stays: removal only ends the membership, and they can still sign in (to other stores, or none).
- **Restore** on a removed member brings them back with their old role and qualifications, emailed like an invite (Accept invite if they never signed up, otherwise Open {store}).

#### AD-07 — View historical memberships · UI built
As an admin, I want to include archived staff when reviewing the roster, so that I can understand past schedules and transactions.

**Acceptance criteria**
- I can request archived memberships or retrieve an archived membership directly.
- Its archived date, qualifications and historical identity remain available.
- Historical visibility does not grant the archived member new access.

#### AD-08 — Manage member qualifications · UI built
As an admin, I want to select the work types each member is qualified for, so that employees are only assigned duties they can perform.

**Acceptance criteria**
- I can replace the full qualification set, including clearing it completely.
- Duplicate selections are deduplicated and foreign-store work types rejected.
- A replacement succeeds atomically; prior qualifications are not partially lost on failure.
- The backend permits archived work types in a qualification set; frontend selection can favor active roles while retaining historical information.
- Qualifications apply to admins who work shifts as well as employees.

#### AD-08a — Set each person's colour · UI built
As an admin, I want to pick the colour each person shows in on the spreadsheet-style week (EM-10a), so that it matches the colours the store is used to.

**Acceptance criteria**
- Every member has a colour in each store, stored as a hex code. New members get the palette colour the store uses least; existing members were given palette colours when this shipped.
- On Team, each active member's row has a swatch in their colour. Clicking it opens a colour picker showing, at once: a square (hue across, brightness down) with a saturation slider, RGB and HSL number boxes, and a hex box. Changing any one updates all the others, and a long bar shows the colour.
- Save stores it (in lower case); Cancel leaves it as it was. Anything but a 6-digit hex code is refused.
- Only admins can set colours (the owner's too); for now the colours are used only by the spreadsheet-style week.

#### AD-09 — Restore a returning employee · UI built
As an admin, I want to reactivate a former employee's membership, so that they can return without losing their historical records.

**Acceptance criteria**
- Restore on a removed person (Team → Show removed) reactivates the same membership, keeping their history and qualifications.
- Inviting a removed person's email again does the same, and sends a "Welcome back" invite.
- They sign in with their original account; nothing new is created.

### 4.3 Work-type configuration

#### AD-10 — Create a work type · UI built
As an admin, I want to define jobs such as Teamaker, Cashier or Supervisor, so that staffing requirements distinguish different responsibilities.

**Acceptance criteria**
- Each work type has a nonempty name, optional description and whole-number display order.
- Names must be unique within the store, and names may be reused in different stores.
- A new work type is available for qualification and template configuration.

#### AD-11 — Edit and organize work types · UI built
As an admin, I want to edit work-type names, descriptions and display order, so that the store's configuration remains understandable.

**Acceptance criteria**
- Partial updates preserve fields not changed.
- Duplicate names and noninteger display orders are rejected.
- Updated ordering is reflected when work types are listed.

#### AD-12 — Archive or restore a work type · UI built
As an admin, I want to retire unused work types without deleting historical references, so that I do not lose past schedule information.

**Acceptance criteria**
- Archiving a work type excludes it from standard lists and new assignment/template selection.
- Existing historical references are preserved; repeated archive actions are harmless.
- The update operation supports setting the archived flag back to false.

### 4.4 Shift-type configuration

#### AD-13 — Create a shift type · UI built
As an admin, I want to define recurring shift names and their hours by weekday, so that I can reuse common working hours.

**Acceptance criteria**
- A shift name is required and unique within the store; a description is optional.
- Each configured weekday occurs at most once.
- Start and end times are valid 24-hour times; end must be later than start.
- Different weekdays may have different hours, and unsupported weekdays may be omitted.
- Overnight shifts are not supported.

#### AD-14 — Edit a shift type · UI built
As an admin, I want to update a shift type's name, description or weekday hours, so that recurring patterns can adapt to operational changes.

**Acceptance criteria**
- Fields can be partially updated; a supplied weekday-hour list replaces the whole prior list atomically.
- Duplicate names, repeated weekdays and invalid hours are rejected.
- Concrete hours on already-generated assignments remain authoritative; edits do not regenerate them.

#### AD-13a — Choose who can work a shift type · UI built
As an admin, I want to say which work types may staff each shift type (for example, only Teamakers open), so that nobody picks or is put on a shift they can't do.

**Acceptance criteria**
- Every shift type lists at least one allowed work type from this store that isn't archived. Existing shift types started with all of their store's work types.
- Employees can only pick a shift in their availability if they're qualified for one of its allowed work types; other shifts aren't shown to them.
- Template slots and schedule slots must use a work type the shift type allows.
- Removing an allowed work type is refused while an unarchived template still has slots for it on that shift.
- Shift types are always listed earliest start first (by that day's start where a day is shown).

#### AD-15 — Archive or restore a shift type · UI built
As an admin, I want to retire recurring shifts without losing references from older schedules, so that only relevant shift types are offered.

**Acceptance criteria**
- Archiving hides the definition from normal lists and prevents new uses where active shift types are required.
- Historical assignment references and concrete hours remain.
- Repeated archive actions are harmless; the archived flag can be restored via update.

### 4.5 Weekly templates

#### AD-16 — Create a weekly staffing template · UI built
As an admin, I want to define a reusable staffing pattern for a typical week, so that I do not have to manually recreate every shift slot.

**Acceptance criteria**
- A template has a nonempty name unique within the store.
- Each requirement identifies a weekday, a shift type, a work type and a nonnegative whole-number required count.
- Each weekday/shift/work-type combination is unique within that template.
- Referenced shift and work types belong to the store and are not archived.
- A zero count generates no slots; template generation rejects positive requirements lacking valid weekday hours.

#### AD-17 — View and select templates · UI built
As an admin, I want to browse available weekly templates and inspect their requirements, so that I can choose a suitable starting pattern.

**Acceptance criteria**
- The default template, if present, is listed first; remaining templates are sorted by name.
- Archived templates are hidden by default but can be viewed for reference.
- Employees cannot access template administration or template reads.

#### AD-18 — Edit a weekly template · UI built
As an admin, I want to revise the staffing requirements of a template, so that it reflects changes in the store's typical workload.

**Acceptance criteria**
- I can rename it and replace its full list of requirements.
- The same uniqueness, count and reference validation applies as on creation.
- Archived templates cannot be edited.
- Changes affect future generation only; existing schedule weeks are not synchronized or regenerated.

#### AD-19 — Set a default weekly template · UI built
As an admin, I want to designate one template as the store's default, so that the most commonly used pattern is easy to select.

**Acceptance criteria**
- Setting a new default clears the previous default in the same transaction.
- The store may have no default, but should not have multiple defaults.
- A default is a convenient selection, not a requirement that every new week use it.

#### AD-20 — Archive an obsolete template · UI built
As an admin, I want to retire old templates, so that they cannot mistakenly be used for new weeks.

**Acceptance criteria**
- A non-default template can be archived without deleting its history.
- A default template cannot be archived until it is no longer default.
- Archived templates cannot generate new weeks or be edited.

### 4.6 Availability management

#### AD-21 — Create an availability collection period · UI built
As an admin, I want to set a date range during which staff can submit availability for particular working dates, so that I can collect information before scheduling.

**Acceptance criteria**
- The start and end must be genuine calendar dates; start may not be later than end.
- Periods in the same store cannot overlap.
- I select TIME mode (specific dates and time ranges) or SHIFT mode (weekday/shift preferences).
- A new period is open by default unless explicitly created closed.
- There is no requirement that a period be exactly one week.

#### AD-22 — View availability periods · UI built
As an admin, I want to browse existing availability periods and see their date ranges, submission mode and open status, so that I can manage collection.

**Acceptance criteria**
- Periods are listed newest start date first and can be filtered to open periods.
- Clicking a period's row shows its answers and brings them into view.
- Periods from other stores cannot be retrieved.

#### AD-23 — Modify an unused availability period · UI built
As an admin, I want to correct the dates, mode or open status of an availability period before people submit, so that I can fix setup mistakes.

**Acceptance criteria**
- Changed dates are checked for validity and overlaps.
- Once a submission exists, dates and entry mode are locked; only open/closed state can change.
- Existing submissions are never silently converted to a different mode or invalidated by moving the dates.

#### AD-24 — Close and reopen submissions · UI built
As an admin, I want to close a period when I am ready to schedule and reopen it when needed, so that I control when staff can change availability.

**Acceptance criteria**
- Closing stops new submissions, replacements and deletions while retaining existing submissions.
- Reopening permits submissions and corrections again.
- Closing does not delete availability or prevent it from informing schedule-building decisions.

#### AD-25 — Delete an unused availability period · UI built
As an admin, I want to remove a mistakenly created period, so that employees do not see unnecessary collection requests.

**Acceptance criteria**
- Deletion is allowed only when no submissions exist.
- A period containing any submissions cannot be deleted by this operation.
- The user is informed why deletion was refused.

#### AD-26 — Review staff availability · UI built
As an admin, I want to view all submissions for a period or focus on a particular member, so that I can plan schedules with staff preferences in mind.

**Acceptance criteria**
- I can see submitted date/time ranges or shift preferences, depending on mode, and the optional range of shifts a week they'd like.
- Submissions can be listed by period and filtered to one user.
- A missing submission is distinct from a submitted record and is not automatically treated as unavailable.

#### AD-27 — Submit or correct availability on behalf of staff · UI built
As an admin, I want to record, replace or remove a member's availability when they need assistance, so that scheduling data stays accurate.

**Acceptance criteria**
- An admin may act for another active member in the same store, as well as for themselves.
- The period must be open for submissions, replacements or deletions.
- All normal entry-mode, date, time, preference and count rules apply.
- A replacement is complete and atomic; it is not an incremental merge of old and new entries.

### 4.7 Schedule creation and management

#### AD-28 — Create a blank draft schedule · UI built
As an admin, I want to create a draft containing one or more weeks, so that I can prepare schedules for a single week or publish several weeks together.

**Acceptance criteria**
- At least one week is required; each start date is a Monday and unique within the schedule.
- Each week contains exactly seven days from Monday through Sunday.
- A week without a selected template starts with no assignment slots.
- A schedule begins as DRAFT and is not visible in employees' schedule lists or schedule detail views.

#### AD-29 — Generate a draft from a template · UI built
As an admin, I want to generate individual weeks from weekly templates, so that the initial staffing slots are created automatically.

**Acceptance criteria**
- Each week can use an active template from the selected store, or no template.
- One unassigned slot is created per required person with the work type, optional shift-type link and concrete start/end times.
- Requirements with count zero produce no slots; missing or invalid required hours reject generation.
- Creation is transactional; an invalid week/template does not leave a partial schedule behind.
- The template is a creation-time recipe only. After generation, the slots can be independently changed or removed and additional slots added.

#### AD-30 — Browse and open schedules · UI built
As an admin, I want to view schedules and filter by status, so that I can find drafts I am working on and previous published schedules.

**Acceptance criteria**
- All schedules belonging to the store are accessible to admins, including drafts.
- Schedule detail includes weeks, days, assignments, status and creation/publication metadata.
- Weeks are ordered by start date, days by date and slots by start time.
- Schedules are listed by their first week, newest first; archived schedules are hidden unless asked for (see AD-30a).

#### AD-30a — Archive old schedules · UI built
As an admin, I want to archive schedules I no longer need to see, one at a time or everything before a date, so that the schedule list stays short.

**Acceptance criteria**
- Archiving only happens when an admin asks; nothing is archived automatically.
- I can archive or unarchive one schedule, or archive every published schedule whose last day is before a date (drafts are never included).
- Archived schedules are read-only, hidden from the default list and from employees; unarchiving restores PUBLISHED if it was ever published, otherwise DRAFT.

#### AD-30b — Start a week from a copy · UI built
As an admin, I want to start a new week by copying an existing week, so that a schedule that barely changes takes seconds.

**Acceptance criteria**
- A week comes from a template, a copied week, or neither, never both.
- Shifts are copied weekday by weekday with their people, hours, roles and shift types.
- Anyone no longer active or qualified becomes an empty slot; shifts in archived roles are skipped; archived shift types are dropped but the hours stay. Day notes are not copied.

#### AD-31 — Add a week to a schedule · UI built
As an admin, I want to append another week to an existing draft, so that I can prepare additional weeks for the same publication.

**Acceptance criteria**
- The schedule is a draft or published (not archived), and the new week starts on a previously unused Monday within it.
- I can use a template, copy a week, or start blank.
- Seven days and any generated slots are created together.
- On a published schedule, the new week reaches employees with the next revision.
- In the builder, "+" after the week buttons adds the next Monday from the default template.

#### AD-32 — Remove a week from a schedule · UI built
As an admin, I want to remove a week I no longer intend to publish, so that the draft contains only the intended weeks.

**Acceptance criteria**
- Drafts and published schedules can be changed (not archived), and at least one week must remain.
- Any unresolved cover request on the week's shifts is closed, and its requester is notified.
- The week's slots, days and week are removed together.
- In the builder, each week button has a × while there's more than one week; a popup confirms, saying how many slots go with it.

#### AD-33 — Delete a draft schedule · UI built
As an admin, I want to discard a draft I no longer need, so that unfinished work does not clutter my schedule list.

**Acceptance criteria**
- Only drafts can be deleted.
- The operation is refused if a cover request references any contained assignment.
- Child records and the draft are removed transactionally; published schedules are archived instead (AD-30a).

### 4.8 Schedule builder and assignments

#### AD-34 — Open the schedule builder · UI built
As an admin, I want a consolidated view of a schedule and active store members, so that I can fill shifts without repeatedly fetching configuration and employee lists.

**Acceptance criteria**
- The builder provides all schedule weeks, dates, assignments, work types and concrete shift hours.
- Active members, including qualified admins who also work shifts, are available in the builder.
- Filled and unfilled slots are distinguishable, and each slot has a stable identity.
- The frontend will compose this view with assignment eligibility and editing actions.

#### AD-35 — Add an unfilled shift slot · UI built
As an admin, I want to add a staffing slot without selecting a worker yet, so that I can define coverage needs before deciding who will work.

**Acceptance criteria**
- The schedule day belongs to a schedule in my store that is not archived (published schedules stay editable; see AD-43).
- A valid active work type and concrete start/end times are required; a shift type is optional.
- The slot has no assigned employee until filled.
- Invalid or overnight hours and foreign-store or archived type references are rejected.

#### AD-36 — Create a filled custom shift · UI built
As an admin, I want to add an extra shift directly for a member, so that I can handle staffing needs outside the template.

**Acceptance criteria**
- I can create a slot with a member, work type, optional shift type and actual hours.
- The member must be an active member of the store.
- Scheduling rules don't block saving: an unqualified member, an overlapping shift, a role the shift type doesn't allow and availability or preference mismatches are all saved and reported by validation (AD-42).

#### AD-37 — Inspect who is eligible for a slot · UI built
As an admin, I want to see which staff can work a specific shift and why someone might be unsuitable, so that I can make informed staffing decisions.

**Acceptance criteria**
- Each active candidate has qualification, availability, preference, overlap and overall eligibility indicators with reasons.
- Eligibility requires qualification and no overlap; availability and preference mismatches do not automatically disqualify.
- A missing availability submission is treated as unknown, not unavailable; it must not block a candidate.
- The best fits get 0–3 stars: one each for preferring this shift, having worked this weekday and shift at least twice in the last 8 weeks, and being under the most shifts they asked for that week (or the fewest, if they set only that).
- The relevant availability period is the one covering the assignment's date.
- TIME mode evaluates containment of the complete shift in a submitted range; preferences use weekday and linked shift type when applicable.

#### AD-38 — Fill, reassign or clear a slot · UI built
As an admin, I want to assign a member to an empty slot, select a different member or clear a slot, so that I can iteratively build the schedule.

**Acceptance criteria**
- Only an active admin can edit slots, on drafts and published schedules alike (not archived).
- If someone else changed the slot since I loaded it, my change is refused with a conflict instead of overwriting theirs.
- If the change alters the shift of someone with an unresolved cover request, that request is closed and they are notified (AD-43a).
- A selected member must be an active member. Anyone else may be chosen even if they break a rule (not qualified, overlapping, unavailable); the slot is flagged and the issue shows before Review and publishing.
- Clearing a member leaves an unfilled slot with its other staffing information intact.
- Two admins editing the same slot at once: the second gets a conflict instead of overwriting the first.
- Edits show at once and save in the background, a moment after editing pauses, as one all-or-nothing batch. If the server refuses a batch (a conflict), the unsaved edits are dropped and the schedule reloads; if it can't be reached, saving retries.
- Every edit in the builder or the Review tab can be undone and redone (buttons, Ctrl+Z, Ctrl+Shift+Z) while the page is open. Removing a week clears that history.
- Ctrl+click or Shift+↑/↓ picks several slots (Shift+arrows grow and shrink the range in one day; Ctrl+click adds or drops one). With several picked, the panel shows how many and on which days; Backspace empties them and keeps the slots.
- Ctrl+C on one slot and Ctrl+V on another copies the person, not the role. Copy and paste need a single slot.

#### AD-39 — Change a slot's work type or concrete hours · UI built
As an admin, I want to change individual assignments after generating the schedule, so that I can accommodate actual staffing needs rather than being restricted to a typical template.

**Acceptance criteria**
- I can change any supported assignment field independently and preserve unspecified fields.
- Changing the work type or hours is saved even if it breaks a rule; validation reports the result.
- Concrete hours remain authoritative regardless of shift-type association.
- I can remove the shift-type link and retain a custom shift; the original template is not modified.

#### AD-40 — Remove an unnecessary assignment · UI built
As an admin, I want to delete a slot that is no longer needed, so that the schedule does not contain unnecessary staffing.

**Acceptance criteria**
- The schedule must not be archived.
- Deletion removes that slot, not its schedule day or work-type definition.
- An unresolved cover request on the slot is closed first and its requester notified; past requests keep their history.

#### AD-41 — Inspect an assignment · UI built
As an admin, I want to open a specific slot and see its work type, shift type (if any), assigned person and actual hours, so that I can understand or edit it precisely.

**Acceptance criteria**
- The assignment belongs to the selected store and its current data is returned.
- Empty slots and custom shifts are represented correctly.
- The user can identify filled versus unfilled assignments and access the builder's editing controls for drafts.

#### AD-42 — Validate a schedule before publishing · UI built
As an admin, I want to run a validation check over the entire draft, so that I can identify staffing problems before employees see it.

**Acceptance criteria**
- Validation identifies unfilled slots, roles the shift type doesn't allow, inactive or unqualified assignees and overlapping shifts as errors.
- When a relevant submission exists, outside-availability and nonpreferred-shift findings are warnings.
- Each issue identifies the relevant week, day, slot and employee as applicable.
- Validation reports valid when no errors remain, and warnings alone do not make it invalid.
- Validation never blocks saving or publishing: real schedules are rarely perfect, so it only warns the scheduler. The builder shows the issues when the admin moves to the Review tab and when they publish, with "Go to Review anyway" / "Publish anyway"; each issue links to its slot.

#### AD-43 — Publish a revision · UI built
As an admin, I want publishing to release the current schedule to employees as a numbered revision with a note, so that I can keep correcting a published schedule and tell staff what changed.

**Acceptance criteria**
- Only an active admin may publish; archived schedules cannot be published. Publishing is never blocked by validation findings.
- Each publish stores the next revision number, its note (the draft note autosaves until then), the publisher, the time and a full snapshot of the schedule.
- Employees see only the latest released revision; later edits stay invisible to them until the next publish.
- Published schedules stay editable; the admin view shows whether there are unpublished changes.
- Admins can list revisions and open any past revision.
- Valid cover/swap transactions update both the working copy and the released revision.
- Publishing notifies everyone: admins get the revision number, every revision note and the schedule as text; employees get the revision number and their own shifts.

#### AD-43a — Close cover requests affected by an edit · Backend ready
As an admin, I want a cover request to close when I change the shift it's for, so that nobody accepts a shift that no longer exists as offered.

**Acceptance criteria**
- An edit closes a request only if it changes the requester's own shift (hours, person, role, shift type, or deleting it). Edits elsewhere leave it alone.
- The request becomes CANCELLED with a CLOSED_BY_ADMIN_EDIT event.
- The requester, and the person asked if any, are told: "Your cover request for … was closed as a store admin has updated the affected schedule."

#### AD-43b — Edit the week as text · UI built
As an admin, I want to review the week as text and apply several edits at once, so that changes outside the template are quick.

**Acceptance criteria**
- The Review tab shows each day as its own block: shifts (earliest first) and one line per person ("Tom Reyes - 7:00 AM to 1:00 PM", role beside it); slots with no shift or non-standard hours are marked "Outside template". Days can be hidden to a one-line summary.
- A whole day can be edited as text, or a single line. One person per line, `Name - start to end (Role)`; "Empty" is an empty slot; an "Extra:" heading is for shifts outside the shift types. First names work when unique.
- Before applying, "Apply will:" lists every change in plain words, plus warnings (not qualified, two shifts at once, a long day). Anything unclear (unknown name, shift or role, bad times) is flagged and Apply waits until it's fixed. Rule breaks only warn.
- Deleting a person's line leaves their slot as an empty slot; deleting an "Empty" line removes the slot.
- A batch of deletes, updates and creates applies all or nothing, in one transaction; every change must belong to the schedule.

#### AD-44 — Review workload and desired shift counts · UI built
As an admin, I want to compare assigned shifts and working hours with the range of shifts the employee asked for, so that I can distribute work more fairly.

**Acceptance criteria**
- In the builder's slot panel, every candidate (can and can't take it) shows the range of shifts a week they asked for ("Prefers 2–4 shifts a week", "at least 2", "at most 4"), or "No preferred number of shifts", next to how many they already have that week.
- On Availability periods, the selected period shows everyone's answers in one sideways-scrolling table under "who has answered": the shift picker in small (every shift type, picked ones coloured, the rest greyed) or their hours for time-range periods, the shifts a week they want, and the dates they can't work.
- Missing preferences are not treated as zero.
- Counts and hours are informative, not new hard staffing constraints.
- The preferred range feeds one of the eligibility stars (AD-37); no other fairness or workload-balancing feature exists.

#### AD-45 — Automatically suggest or fill a schedule · Decision needed
As an admin, I want optional staffing suggestions for empty slots, so that I can spend less time manually filling a repetitive roster.

**Acceptance criteria (proposed)**
- Suggestions respect active membership, qualification and overlap constraints.
- Availability, shift preferences and desired workload are advisory inputs.
- The admin can review, change or reject suggestions; no automatic publication.
- No auto-filling implementation exists and it is not required for the initial manual scheduling workflow. Deferred (decided 2026-12-27).

### 4.9 Cover-request oversight

#### AD-46 — View all cover requests · UI built
As an admin, I want to see all cover and swap requests in my store, so that I know which published shifts staff are trying to trade.

**Acceptance criteria**
- The admin list includes requests regardless of requester or recipient.
- Requests may be filtered by status and type; newest requests are listed first.
- Open, directed, declined, accepted and canceled requests can be distinguished.
- Requests belonging to another store cannot be accessed.

#### AD-47 — Inspect a request's history · UI built
As an admin, I want to see who initiated, responded to or changed a cover request, so that I can understand how staffing responsibilities changed.

**Acceptance criteria**
- The detail view contains the source assignment, relevant target assignment, requester, covering user, status and timestamps.
- Events are shown oldest first, identifying actor, action and time.
- Viewing history does not confer an ability to impersonate a requester, accept a directed request intended for someone else, or bypass cover eligibility.
- Approval is per store (AD-46a); when on, the history shows the acceptance waiting for approval and the admin's decision.

#### AD-46a — Approve or reject accepted covers · UI built
As an admin of a store that requires approval, I want to approve or reject covers staff have accepted, so that I keep control over who works.

**Acceptance criteria**
- With approval on, an accepted cover waits as PENDING_ADMIN and the shift doesn't move yet; admins are notified.
- Approving re-checks every handover rule, then moves the shift(s) and notifies the requester, the person covering and the admins.
- Rejecting makes the request DECLINED; the requester can then redirect, reopen or cancel it.

#### AD-48 — Receive cover transaction notifications · Backend ready
As an admin, I want to receive email updates whenever staff create, decline, redirect, reopen, accept or cancel cover/swap requests, so that I remain informed without needing to continuously watch the dashboard.

**Acceptance criteria**
- Active admins of the affected store receive notifications for all relevant cover events.
- Successful acceptance is reported only after the assignment transfer/swap and audit event commit.
- Messages identify the store, relevant shift(s), status and the people involved; links lead to authorized details.
- Notification failures must not undo an otherwise successful cover transaction.
- Delivery retry and deduplication prevent avoidable duplicate messages.
- Email is the initial notification channel; a phone number does not imply SMS delivery.
- Built as in-app notifications (SH-13) with an email for each (SH-14): admins hear about requests sent, accepted (or waiting for approval), declined, approved and rejected.

#### AD-49 — Notify staff when schedules and availability periods are ready · Backend ready
As an admin, I want the app to email appropriate employees when I publish schedules or open availability collection, so that I do not have to manually contact everyone.

**Acceptance criteria**
- Publishing notifies every active member (see AD-43 for what each role receives).
- Creating a period open, or opening it, notifies every active member with its dates and mode.
- Archived members do not receive new notifications.
- Notifications are written with the change; email delivery is separate and retried.

#### AD-49a — Remind people who haven't sent availability · UI built
As an admin, I want to remind the people who haven't submitted availability, so that I don't have to chase them one by one.

**Acceptance criteria**
- Only for an open period; reminds every active member without a submission, or only the people I choose.
- Each reminder is a notification and an email.

#### AD-49b — Message my staff · UI built
As an admin, I want to write a message to everyone, the admins, the employees, whoever holds chosen work types, or chosen people, so that I can share news through the same channel as alerts.

**Acceptance criteria**
- The message is a notification and an email for each recipient; replies go to me.
- **Send me a copy** sends the admin their own copy too; it isn't counted in the recipients or read numbers. With a copy, an admin can send to just themselves (for example, to try the email).
- A work-type message reaches every active member qualified for any of the chosen work types (the store's own, not archived), once each; the sender gets no copy.
- The sent list shows each message with who it went to (the audience, the work types or the people), how many got it, and how many have read it.

---

## 5. Employee stories

Employee stories also apply to admins acting as scheduled workers, unless the operation is explicitly restricted by an admin or ownership rule.

### 5.1 My availability

#### EM-01 — View availability periods · UI built
As an employee, I want to see the store's availability periods and whether they are open or closed, so that I know when and for which dates I can submit.

**Acceptance criteria**
- I can view periods belonging to my store and filter to open ones.
- Each period shows inclusive dates, TIME or SHIFT submission mode, and open status.
- Closed periods remain readable but cannot be changed by staff.

#### EM-02 — Submit precise date/time availability · UI built
As an employee, I want to enter the times I am available to work on specific dates, so that my manager can plan around my commitments.

**Acceptance criteria**
- The period must be open and use TIME mode.
- Every date must belong to the period and use a valid calendar date.
- I can submit multiple nonoverlapping time ranges for a date.
- Each range has valid hours with end later than start; overnight ranges and overlapping ranges are rejected.
- SHIFT-mode preference data cannot be submitted in a TIME period.

#### EM-02a — Mark days I can't work · UI built
As an employee, I want to mark whole days in the period when I can't work, so that I'm never scheduled on them.

**Acceptance criteria**
- Every month the period touches is shown in full; days outside the period are greyed out and can't be chosen. Long periods page through three months at a time.
- Tapping a day marks it; tapping again clears it. Works in both modes; in TIME mode a day off has no times.
- Days off must be inside the period, can't repeat, and can't also have available times.
- The builder treats a day off as unavailable; admins see how many days off each person marked.

#### EM-03 — Submit recurring shift preferences · UI built
As an employee, I want to select preferred shifts for particular weekdays, so that I can indicate which standard shifts best fit my routine.

**Acceptance criteria**
- The period must be open and use SHIFT mode.
- Each selection identifies a weekday and an active shift type in my store.
- A shift type must have hours configured for the chosen weekday; duplicate weekday/shift pairs are rejected.
- I can only pick shifts I'm qualified for (AD-13a).
- Specific date/time ranges cannot be submitted in SHIFT mode.
- These preferences apply to the relevant dates in the period; preferences remain advisory.

#### EM-04 — State my desired shift count · UI built
As an employee, I want to say how many shifts a week I'd like during an availability period, as a range, so that my manager understands my desired workload.

**Acceptance criteria**
- "At least" and "At most" each take a whole number from 0 to 31 and are optional; either end can be left open ("Any").
- Moving one end past the other moves the other with it, so the range never runs backwards; the API refuses a backwards range.
- Zero is a valid explicit preference; leaving it unset is distinct. Answers given before ranges existed became an exact range (2 became 2–2).
- The count can accompany either submission mode.
- It is not a guaranteed minimum or maximum number of assignments.

#### EM-05 — Review my submitted availability · UI built
As an employee, I want to see what I previously submitted, so that I can verify the information my manager is using.

**Acceptance criteria**
- I can list my own submissions and fetch my own submission for a particular period.
- Time ranges are grouped by date; preferred shifts and the range of shifts a week are displayed when applicable.
- I cannot retrieve another employee's private availability through the employee API.
- A submission remains readable after its period closes.

#### EM-06 — Replace my submitted availability · UI built
As an employee, I want to correct availability when my plans change, so that the manager works with the most accurate information.

**Acceptance criteria**
- The period must still be open and I must be an active store member.
- The new complete submission replaces prior ranges, preferences and count rather than appending.
- All normal mode and validation rules apply, and replacement is atomic.
- A closed period cannot be edited.

#### EM-07 — Withdraw my availability submission · UI built
As an employee, I want to delete a submission I made in error, so that my manager does not rely on it.

**Acceptance criteria**
- I can delete only my own submission in an open period.
- The submission and its child ranges/preferences are removed together.
- The absence of a submission is treated as unknown availability, not an explicit statement that I cannot work.

### 5.2 Published schedules and shifts

#### EM-08 — Browse published schedules · UI built
As an employee, I want to see my store's published schedules, so that I know when I am expected to work.

**Acceptance criteria**
- Drafts and archived schedules are omitted from the employee schedule list and cannot be retrieved through schedule-detail routes.
- I see the latest released revision, not edits the admin hasn't published yet; admin-only day notes are removed.
- Schedules can contain one or multiple weeks, with dates in chronological order.
- Published data includes concrete assignments and staff IDs; the frontend associates these with readable staff names.
- I cannot create, publish or directly modify schedules.
- Admins see the released version too on this screen (`?released=true`), not their unpublished edits.

#### EM-09 — See my upcoming shifts · UI built
As an employee, I want a personal view of my assigned shifts, so that I can see my own working hours without searching the entire roster.

**Acceptance criteria**
- A my-shifts endpoint returns my released shifts from today (in the store's time zone) across published schedules.
- Each shift carries its unresolved cover request, if any.
- Each item shows date, work type, actual start and end times, and the shift-type label if present.
- Multiple weeks can be navigated together; custom shifts work without a shift-type label.
- Only released shifts appear; unpublished admin edits do not.

#### EM-10 — View the published store roster · UI built
As an employee, I want to see the published schedule for the rest of the store, so that I can coordinate with coworkers and identify possible shift-swap partners.

**Acceptance criteria**
- The published weeks show days and assignments within the selected store.
- I can distinguish my own shifts, other workers' shifts and unfilled slots.
- Draft information is not intentionally presented to employees.
- Any notes shown must follow the note-visibility policy in D-03/D-04.

#### EM-10a — View the week in the old spreadsheet layout · UI built
As a store member used to the store's old Excel schedule, I want to see a published week laid out the same way, so that I can read it at a glance.

**Acceptance criteria**
- My shifts → Whole store has a "View this week" button; it opens a popup with this week in the spreadsheet layout (Close or Escape shuts it).
- ← and → (buttons, or the arrow keys) step a week at a time: back as far as the oldest published, unarchived schedule and on to the latest. A week in between with nothing published says so. Every published schedule for a week shows on the one sheet.
- Each day is a block with a narrow column per person who works that week (same people, same order every day), named at the top in that person's colour, plus an "Open" column when a day has empty slots.
- Rows are half-hours from the week's earliest start to its latest finish; the half-hours each person works are filled with their colour. Each person's column header says their hours that day, for screen readers and on hover.
- Colours are each person's colour in this store (see AD-08a), so they stay the same from week to week. The day's note for employees shows in a row at the bottom.
- The sheet stays white in dark mode, like the spreadsheet; it scrolls sideways, with the times pinned on the left.

#### EM-11 — Inspect my shift details · UI built
As an employee, I want to open an assignment and see the actual working hours and responsibility, so that I arrive on time and know what I will be doing.

**Acceptance criteria**
- The actual start/end times, date (from its schedule day), work type and assigned employee are authoritative.
- A linked standard shift name is descriptive and need not match the concrete hours.
- Published assignments are read-only except through allowed cover/swap workflows.
- The single-assignment route must follow the draft-visibility rule; see D-03.

#### EM-12 — See updated responsibilities after a cover or swap · UI built
As an employee, I want my schedule to reflect accepted coverage and swaps, so that I know which shifts I am now responsible for.

**Acceptance criteria**
- An accepted cover moves the existing assignment from its requester to the covering employee.
- An accepted swap exchanges the assigned users of two existing assignments together.
- The shifts retain their work types and concrete hours; the schedule remains published.
- The change is applied to the released revision at once, so reloading the roster or personal view reflects it without a new publish.

### 5.3 Requesting covers and swaps

#### EM-13 — Start a cover request for my shift · UI built
As an employee, I want to ask someone else to work a shift I cannot make, so that the store continues to have coverage.

**Acceptance criteria**
- I must be an active member and the current owner of a filled assignment on a published schedule, as released (not changed since the last publish).
- I cannot request coverage for another person's shift, an unfilled slot, a draft assignment or a shift whose day is over in the store's time zone.
- The assignment can have at most one unresolved request (OPEN, PENDING_USER, PENDING_ADMIN or DECLINED).
- The person asked (or, for an open request, everyone qualified) and the admins are notified.
- Starting a request does not immediately remove me from the shift.

#### EM-14 — Check whether a proposed request is valid · UI built
As an employee, I want to validate a cover or swap before sending it, so that I understand whether my intended coworker can take the shift.

**Acceptance criteria**
- Preflight reports whether a request is allowed, reasons for refusal, advisory warnings and whether a swap is required.
- It returns the recipient's relevant same-day assignments when applicable.
- A recipient must be an appropriate active, qualified member; rule failures are explained.
- Preflight does not reserve a shift or guarantee acceptance; creation and acceptance recheck conditions.

#### EM-15 — Open a cover request to the team · UI built
As an employee, I want to offer my shift to eligible coworkers without naming a recipient, so that whoever can work it first may claim it.

**Acceptance criteria**
- An open request is a one-way COVER with no selected recipient or swap target and status OPEN.
- It goes only to active members qualified for the shift's role who don't already have a published shift that day: only they get the notification and see it in the available-request list. Availability isn't considered here. (Admins are still told about every request.) The same applies when a directed request is opened to everyone (EM-27).
- I remain responsible until another member successfully accepts.
- The first valid claim wins; if the store requires approval, it then waits for an admin (AD-46a).

#### EM-15a — Only see who can take my shift, and who's suggested · UI built
As an employee giving a shift away, I want to pick only from coworkers who can actually take it, with the best ones suggested, so that I ask someone likely to say yes.

**Acceptance criteria**
- For "Give it away", the Ask list holds only coworkers qualified for the shift's role who can take it, judged from that week only (plus the open request, which goes to everyone qualified and free that day, see EM-15):
  - not working another published shift that day;
  - available then by that week's availability: not a day off; when answering by time, a range covering the shift; when answering by shifts, that weekday's shift picked (no picks at all, or no answer, counts as free);
  - not already at the most shifts they asked for that week.
- Nobody else is shown or sent to the browser, not even as "can't". If nobody can take it, the screen says so; the open request and a swap are still there.
- A separate ★ Suggested panel lists those who can take it and are at least two shifts short of what they asked for that week (their "at least" number, or their "at most" if that's all they gave). Tapping one picks them. In the Ask list suggested people come first, starred, then the rest by how far short they are.
- Swaps list every qualified coworker as before and show no suggestions. Only the shift's owner can get the list.

#### EM-16 — Send a directed cover request · UI built
As an employee, I want to ask a particular coworker to cover my shift, so that they can directly accept or decline it.

**Acceptance criteria**
- The selected recipient belongs to the store, is active and is eligible under the cover rules.
- A valid directed request has status PENDING_USER.
- Only the intended recipient may accept or decline it.
- A one-way cover is not allowed if the recipient already has any other published shift on the source date, even when hours do not overlap.

#### EM-17 — Swap with someone who works that day · UI built
As an employee, I want the app to identify when my intended covering coworker already works that day and offer a swap, so that we can switch shifts without violating the same-day cover rule.

**Acceptance criteria**
- A directed COVER fails preflight when the target has another published assignment on the source date, including adjacent or nonoverlapping shifts.
- The response says a SWAP is required and exposes relevant same-day assignments for selection.
- I can choose an eligible target shift owned by the recipient and revalidate the proposal as a SWAP.
- Both parties must be qualified for their incoming shifts and must not retain conflicting assignments after the exchange.
- If no valid swap is possible, the one-way request remains blocked; the user can choose a different recipient or abandon it.
- Someone who works that day isn't offered for a cover at all (EM-15a, EM-26a), so I choose "Swap it" on the shift page, or "Swap instead" on Covers, for them directly.

#### EM-18 — Propose a swap across different dates · UI built
As an employee, I want to trade one of my published shifts for a coworker's shift on another day, so that we can agree to a two-way exchange in one transaction.

**Acceptance criteria**
- I select my source shift and a target shift belonging to an intended recipient.
- Both shifts belong to published schedules in the same store.
- Both people must be active and qualified for the shift they would receive.
- Overlap checks consider remaining assignments after excluding the two traded shifts.
- The request is directed and PENDING_USER; swaps cannot be posted as open requests.
- No second independent cover request is required.

#### EM-19 — Review my sent and received requests · UI built
As an employee, I want a list of requests I initiated or received, so that I can track outstanding and resolved shift trades.

**Acceptance criteria**
- My-request mode includes requests made by me or addressed/assigned to me.
- I can filter by status and request type, with newer requests shown first.
- A declined request still appears as unresolved until I redirect, reopen or cancel it.
- Private directed requests involving other employees are not exposed to me as ordinary request details.

#### EM-20 — Review available open requests · UI built
As an employee, I want to browse openly offered shifts, so that I can volunteer to cover extra work.

**Acceptance criteria**
- The available list shows OPEN covers made by other members of the same store, not my own, and only for roles I'm qualified for on days I don't already work (availability isn't considered).
- The list is discovery: I may still be unable to take one (for example, I already work that day), and taking it explains why.
- I can inspect an open request; accepting rechecks qualifications, same-day and overlap rules.

#### EM-21 — View details and event history of a request · UI built
As an employee, I want to see the shifts, parties, current status and history of a request I can access, so that I understand whether and how responsibilities have changed.

**Acceptance criteria**
- I can view requests I made, received or that are currently open.
- The request shows whether it is a cover or swap and the selected swap assignment where applicable.
- Events appear in chronological order with actor and timestamp.
- After resolution, access is limited to authorized participants and admins rather than all former open-list viewers.

### 5.4 Responding and resolving requests

#### EM-22 — Accept an open cover · UI built
As an employee, I want to claim a shift offered to the team, so that I can take responsibility for it.

**Acceptance criteria**
- I cannot accept my own request and must be an active, qualified member.
- I cannot take a one-way cover if I already have any other published shift that day, regardless of overlap.
- The source must still be published and owned by the requester.
- If I successfully claim it, the request becomes ACCEPTED, the assignment transfers to me and one acceptance event is recorded atomically (or PENDING_ADMIN if the store requires approval).
- If another worker claims it first, I receive a conflict and the accepted assignment is not overwritten.

#### EM-23 — Accept a directed cover · UI built
As an employee, I want to accept a cover request addressed specifically to me, so that I can help the requester.

**Acceptance criteria**
- Only the named recipient may accept while the request is PENDING_USER.
- All active membership, qualification, source ownership, same-day and overlap rules are rechecked.
- Availability and preference issues remain warnings, not blockers.
- A successful acceptance transfers responsibility immediately, unless the store requires approval (then PENDING_ADMIN until an admin approves).

#### EM-24 — Accept a directed swap · UI built
As an employee, I want to accept a proposed shift exchange, so that both of us receive the agreed shifts without separate approval or a second request.

**Acceptance criteria**
- Only the specified recipient can accept the pending SWAP.
- The source still belongs to the requester and the target still belongs to me; both are published in the store.
- Both qualifications and post-swap overlap checks are repeated, including other remaining shifts.
- The two assignments exchange users in one transaction; if either transfer fails, neither occurs.
- One acceptance event records the resolution. If the store requires approval, the swap waits for an admin first.

#### EM-25 — Decline a directed cover or swap · UI built
As an employee, I want to decline a request sent to me, so that I am not forced to take a shift I cannot work.

**Acceptance criteria**
- Only the current directed recipient may decline a PENDING_USER request.
- The request becomes DECLINED and the decline is recorded.
- No assignment changes ownership.
- The requester may subsequently redirect, reopen or cancel the declined request.

#### EM-26 — Redirect a directed request · UI built
As an employee, I want to send a pending or declined request to a different coworker or propose a different valid exchange, so that I can find another solution without starting from scratch.

**Acceptance criteria**
- Only the original requester may redirect, from PENDING_USER or DECLINED.
- The new recipient and requested type/target undergo preflight validation again.
- The resulting request is PENDING_USER for the new recipient; the previous recipient can no longer respond as the intended recipient.
- The REDIRECTED event is recorded and no shift moves yet.

#### EM-26a — Send it on, or swap instead, from Covers · UI built
As an employee whose request is pending or was declined, I want to pass it on only to people who can actually take it, or offer a swap instead, so that I don't send it somewhere it can't land.

**Acceptance criteria**
- My pending or declined request offers "Send to someone else" and "Swap instead" as separate choices (plus "Open to everyone" and "Cancel request").
- "Send to someone else" is a one-way cover: it lists only the people EM-15a lists (qualified, not working that day, available by that week's answers, not at their max), minus the person already asked, with suggested people starred first. If nobody else can, it says so.
- "Swap instead" lists every qualified coworker (including the person already asked) and then one of their upcoming shifts, as on the shift page. Availability shows as a heads-up that doesn't block.

#### EM-27 — Convert a directed request to an open cover · UI built
As an employee, I want to offer my shift publicly after an individual request is declined or no longer suitable, so that more coworkers can volunteer.

**Acceptance criteria**
- Only the requester may reopen a PENDING_USER or DECLINED request.
- It becomes an OPEN, one-way COVER; the former recipient and any swap target are cleared.
- A MADE_OPEN event records the change.
- Future acceptance is first come, first served and subject to one-way cover rules.

#### EM-28 — Cancel an unresolved request · UI built
As an employee, I want to cancel a cover or swap I no longer need, so that coworkers do not accept it after my situation changes.

**Acceptance criteria**
- Only the requester may cancel while status is OPEN, PENDING_USER, PENDING_ADMIN or DECLINED.
- Status changes to CANCELLED, the resolved time is recorded and a cancellation event is written.
- The original assignment remains with its existing worker.
- An accepted request cannot be undone using cancellation.

#### EM-29 — Move from an open request to a private arrangement · UI built (two-step workflow)
As an employee, I want to switch from an open request to a directed request after finding someone privately, so that the intended coworker can respond directly.

**Acceptance criteria**
- I cancel the existing unresolved OPEN request and create a new directed COVER or SWAP.
- Only the requester may perform the cancellation; if someone already claimed it, cancellation fails.
- The newly directed request is validated against current shift ownership and eligibility.
- Direct OPEN-to-directed conversion is not currently supported by redirect; the frontend must not pretend the two-step workflow is atomic.

#### EM-30 — Understand conflicts when accepting or changing requests · UI built
As an employee, I want clear feedback when a request changes while I am viewing it, so that I do not mistakenly believe I have acquired or traded a shift.

**Acceptance criteria**
- A stale claim, duplicate unresolved request or incompatible state transition is rejected.
- Two simultaneous claims on one OPEN request can produce only one successful transfer and one ACCEPTED event.
- Simultaneous overlapping claims by the same employee cannot both succeed.
- The frontend should refresh the request and schedule after a conflict instead of showing an optimistic success.

### 5.5 Employee notifications

#### EM-30a — See when a request expires or closes · Backend ready
As an employee, I want unresolved requests to end on their own when the shift's day is over, and to be told if an admin's edit closed mine, so that old requests don't linger.

**Acceptance criteria**
- Unresolved requests become EXPIRED at the end of the shift's day in the store's time zone.
- A request closed by an admin edit tells me why (AD-43a).

#### EM-31 — Receive a schedule publication email · Backend ready
As an employee, I want an email when a schedule covering my store is published, so that I can check my upcoming shifts promptly.

**Acceptance criteria**
- The notification and email give the store, the revision number and my own shifts in it.
- Only active members receive it; drafts are never announced.
- It lists only shifts assigned to me, never unfilled slots.

#### EM-32 — Receive availability collection reminders · Backend ready
As an employee, I want an email when availability is being collected, so that I do not miss the opportunity to submit my preferred working times.

**Acceptance criteria**
- I'm notified when a period opens, with its dates and mode.
- Admins can send reminders by hand to people who haven't submitted (AD-49a); there is no automatic cadence or deadline.

#### EM-33 — Receive request and resolution emails · Backend ready
As an employee, I want to be notified when someone sends me a directed request or responds to one of mine, so that I can act or plan accordingly.

**Acceptance criteria**
- A directed recipient is notified when a relevant request is created or redirected to them; an open request notifies everyone qualified for the role.
- The requester is told when their request is declined or accepted.
- Affected parties receive appropriate updates when a request is canceled, reopened or redirected away.
- An accepted swap or cover notification reflects the committed shift ownership, not merely a pending request.
- Every notification is also emailed (SH-14).

#### EM-34 — Receive onboarding instructions · UI built
As an invited employee, I want an email telling me how to access the store after I am added, so that I know where to register or sign in.

**Acceptance criteria**
- The message identifies the store and provides instructions or an authorized application link.
- Claiming an account still requires verified identity matching the invited email.
- Existing backend invitation records work without email sending; duplicate invites must not create duplicate memberships.

---

## 6. Cross-role acceptance rules

These are system-wide requirements supporting the stories above; they are not additional user types.

| Rule | Required behavior |
|---|---|
| Store isolation | Every store-scoped operation checks current active membership and the relevant records' store ownership. |
| Role enforcement | Admin-only and owner-only permissions are checked server-side, including direct API calls. |
| Historical integrity | Archive memberships and reusable types rather than deleting referenced history. Hard deletion follows the documented restrictions. |
| Calendar consistency | Dates are calendar dates; shifts use local time-of-day values, Monday-start weeks, and no overnight intervals. |
| Template independence | Templates generate the starting slots only. No subsequent template modification changes existing schedules or concrete assignment hours. |
| Availability | Missing submissions are unknown, not unavailable. Availability and preferences produce advisory findings; qualification and overlap rules are enforced. |
| Status protection | Drafts remain private to admins. Published schedules stay editable by admins, but employees only see released revisions. Archived schedules are read-only. An accepted (and, where required, approved) cover/swap is an authorized change of assignee. |
| Concurrent writes | A cover cannot have multiple unresolved requests on the same source; simultaneous accepted covers and overlapping assignments cannot double-book a worker; two admins editing one slot get a conflict instead of a silent overwrite; a publish never snapshots half an edit. |
| Atomic changes | Schedule generation, qualification and availability replacement, cover acceptance/swap and corresponding event writes must not partially succeed. |
| Auditability | Cover events log actor, action and time. Schedule publication records publisher and time. |
| Reliable feedback | Validation, authentication, permission, not-found and conflict failures are distinguishable; unexpected errors do not expose internal credentials or database details. |
| Accessible UI | Both roles should be able to use the core workflows on a mobile-sized browser, with keyboard access, clear labels, visible focus, and status not conveyed by color alone. |
| Notifications | In-app notifications are written in the same transaction as the change; email is a sidecar with retries. A rolled-back change notifies nobody. |

### 6.1 Cover request lifecycle

| Current state | Action | Authorized actor | Result |
|---|---|---|---|
| None | Create open cover | Shift owner | OPEN |
| None | Create directed cover/swap | Shift owner | PENDING_USER |
| OPEN | Accept | First eligible active member other than requester | ACCEPTED |
| OPEN | Cancel | Requester | CANCELLED |
| PENDING_USER | Accept | Intended recipient, if still eligible | ACCEPTED |
| PENDING_USER | Decline | Intended recipient | DECLINED |
| PENDING_USER or DECLINED | Redirect | Requester | PENDING_USER with updated recipient/proposal |
| PENDING_USER or DECLINED | Make open | Requester | OPEN, one-way cover |
| PENDING_USER or DECLINED | Cancel | Requester | CANCELLED |
| OPEN or PENDING_USER | Accept, store requires approval | As above | PENDING_ADMIN (shift not moved yet) |
| PENDING_ADMIN | Approve | Admin | ACCEPTED (shift moves) |
| PENDING_ADMIN | Reject | Admin | DECLINED |
| PENDING_ADMIN | Cancel | Requester | CANCELLED |
| Any unresolved | Admin changes or deletes the requester's shift | Admin (indirectly) | CANCELLED, CLOSED_BY_ADMIN_EDIT |
| Any unresolved | The shift's day ends (store time zone) | System | EXPIRED |

- OPEN, PENDING_USER, PENDING_ADMIN and DECLINED count as unresolved, so a second request cannot be created for the same source while one is in any of these states.
- ACCEPTED, CANCELLED and EXPIRED are terminal. DECLINED is not terminal.
- Only acceptance transfers assignment ownership; every successful transition writes an event.
- One-way acceptance requires the recipient to have no other published shift on that date. A directed same-day SWAP is the appropriate alternative; same-day swaps are not automatically valid if either party retains an overlapping shift.
- There is no forced reassignment or reversal of an accepted cover. Expiry writes no event, because no person acted.

---

## 7. Open product decisions and additional stories

The following are explicitly not represented as working, committed MVP features. Resolve them before adding associated screens or enforcing additional restrictions.

| ID | Decision / potential user story | Current state and question |
|---|---|---|
| D-01 | As an admin, I want publication to enforce the store's safety rules. | **Resolved:** publishing is never blocked by validation; findings only warn the scheduler. |
| D-02 | As an admin, I want schedule and assignment editing to handle concurrent operations safely. | **Mostly resolved:** same-slot edits conflict instead of overwriting, and adding/removing weeks is locked against publish. Still open: assignment overlap is checked within one schedule, so different schedules covering the same dates could double-book someone. |
| D-03 | As an employee, I want to see only published information I am authorized to access. | Schedule endpoints hide drafts, but a single assignment fetch is documented as store-scoped and available to members. Confirm and close any draft-assignment access path; audit response fields as well as routes. |
| D-04 | As an admin, I want to leave instructions for staff or private day notes. | Schedule days contain adminNotes and employeeNotes, but no note-editing route or role-specific note access is documented. Define who can write, read and edit each field and whether employees may add their own notes. Do not expose private admin notes by default. |
| D-05 | As a worker or manager, I want old requests and schedules organized appropriately. | **Resolved:** unresolved requests expire at the end of the shift's day (store time zone); schedules are archived only when an admin asks, singly or in bulk before a date. |
| D-06 | As a staff member, I want my contact information shared only as necessary. | Current member and cover views expose contact details to authorized viewers, and builder returns contacts to admins. Decide which fields coworkers need versus which should remain admin/participant-only. |
| D-07 | As an admin, I want to respond to unusual cover transactions when necessary. | **Resolved:** admin approval of covers is a per-store setting (off by default); an admin rejection makes the request DECLINED. Correcting an accepted swap is done by editing the schedule. |
| D-08 | As an admin, I want to correct a published schedule when operational needs change. | **Resolved:** published schedules stay editable; each publish releases a numbered revision with a note and a snapshot, and everyone is notified. |
| D-09 | As an admin, I want to collect availability consistently. | Missing submissions are unknown; the precise UI meaning of explicitly submitting empty TIME ranges, empty SHIFT preferences, or selecting dates without ranges needs clear presentation. Decide any automated reminders and submission deadlines separately from period dates. |
| D-10 | As an admin, I want to manage staff changes after someone leaves. | Archive is supported, but returning member reactivation, ownership transfer and handling already-assigned future published shifts of archived workers are not explicitly defined. |
| D-11 | As an employee, I want to see when a shift can no longer be traded. | **Partly resolved:** each store has a time zone; requests can't be made for a day that's over, and unresolved ones expire at the end of the shift's day. Still open: whether accepting should stop at the shift's start time. |
| D-12 | As an admin, I want to know when invitations and notifications are delivered. | **Partly resolved:** every notification is emailed with retries; open covers notify everyone qualified; reminders are manual. Still open: delivery status in the app, per-person opt-out, invitation emails and action links. |

## 8. End-to-end scenarios for acceptance testing

| Scenario | Stories exercised | Expected outcome |
|---|---|---|
| A new owner sets up a store | SH-01–04, SH-07–09, AD-03–04 | Store created with admin owner; invited staff sign in and link to pre-existing memberships. |
| Admin configures recurring staffing | AD-08, AD-10–20 | Work types, qualifications, weekday shift hours and a default template support reusable staffing. |
| Staff submit availability | AD-21–27, EM-01–07 | TIME and SHIFT submissions are validated, can be replaced while open, and remain readable when closed. |
| Admin builds and publishes two weeks | AD-28–43, EM-08–11 | Each week starts with seven days; template slots can be customized, filled and validated; publication exposes all included weeks. |
| An employee finds an open cover | EM-13–15, EM-20, EM-22 | One eligible worker claims it; roster changes and both participants see the result. |
| Directed request is declined then reopened | EM-16, EM-19, EM-25–27, EM-22 | Decline does not transfer a shift; reopening clears recipient and permits first valid claim. |
| Same-day shift exchange | EM-14, EM-17, EM-24 | A one-way same-day cover is refused; a valid swap exchanges both owners atomically. |
| Cross-day swap | EM-18, EM-24 | Two published shifts on different dates are exchanged after qualification and overlap validation. |
| Admin corrects a published schedule | AD-43, AD-43a, EM-08, EM-30a | Edits stay invisible to staff until the next revision; a changed shift closes its cover request and tells the requester. |
| Staff catch up on notifications | SH-13, EM-31–33 | The bell shows unread alerts; reading, marking all read and dismissing work per person and per store. |
| Requester changes plans | EM-28–30 | Cancel leaves ownership unchanged; stale actions report a conflict; a new directed request can follow cancellation. |
| Admin monitors transactions | AD-46–48, AD-46a | Admin sees every request and its events, approves or rejects where the store requires it, and is notified of each change. |
| Invalid access attempt | SH-07–08, AD-05–06, EM-05, EM-08, D-03 | Inactive or foreign-store users cannot access protected records; non-admin writes and draft visibility violations are rejected. |
| Competing claims/assignments | AD-38, EM-22, EM-30 | A single valid claim wins; conflicting assignment attempts fail without double-booking within the enforced scope. |

## 9. Delivery checklist

- [x] Domain and Prisma models, handler logic and associated unit tests.
- [x] HTTP API routes with validation, role guards and response schemas.
- [x] Cognito identity integration at the API level and local/simulated Lambda verification.
- [x] Resolve critical product decisions and remaining permission/concurrency gaps before production.
- [x] Provision Neon, cloud authentication, Lambda/API Gateway and backups.
- [x] Generate or maintain frontend API contracts and a typed client.
- [x] Notifications and email delivery (SQS + SES), store settings, revisions, approval, expiry and archiving.
- [x] Implement shared authentication/store-selection UI, and notifications.
- [ ] Implement administrator management, configuration, availability, schedule builder and cover oversight UI.
- [ ] Implement employee availability, published schedules, personal shifts and cover/swap UI.
- [ ] Invitation (onboarding) emails; SES production access so every staff address receives email.
- [ ] Run user-facing end-to-end and role/permission acceptance tests against deployed environments.

The checklist reflects the state of the repository on the date at the top. Infrastructure tasks are included here only as dependencies of delivering the user stories; they are not additional end-user capabilities.

## 10. Frontend flow tests

Flow tests (`web/src/flows/*.flow.test.tsx`, run with `npm test --prefix web`) drive the real web app the way a person does: they sign in through the dev sign-in screen (or the Cognito screen against a fake user pool), click and type, and check what's on screen. Only the network is replaced, by an in-memory backend (`web/src/test/backend/`) that starts from the same data as `prisma/seed.ts` (Sample Tea Shop: Alice the owner and admin; Bob, Carol and David employees; Teamaker, which Carol isn't qualified for; Morning, 10:00–14:00 daily). It enforces the API's sign-in, store-membership and admin rules, keeps state so a flow sees its own results, and is typed against the generated API contract so it can't drift from the real routes. Scenario helpers add what a flow needs on top of the seed (another person, a second store, notifications).

Each file starts with single-step checks and builds to a full journey. Test names carry story IDs. A story is **UI built** once a flow test covers it.

| Story | Flow tests |
|---|---|
| SH-01 Sign in | `access`: visitor sees sign-in only; one-store employee goes straight in; new owner's first visit. `sign-in`: password sign-in, wrong password refused, email case ignored |
| SH-02 Invited account | `sign-in`: an invited person signs up and lands in the store they were added to, with no duplicate person |
| SH-03 Account without a store | `access`: empty state and create-a-store; new owner's first visit. `sign-in`: create account, mistyped confirmation, weak password and wrong code refused, the chosen password works after signing out, resend code, existing email refused, unconfirmed account sent to the code step |
| SH-05 Sign out and recover | `access`: back to sign-in, next person sees none of the last person's stores; new owner signs out and back in. `sign-in`: forgotten password reset by code; temporary password must be changed; someone with no store signs out from the picker |
| SH-07 View and switch stores | `access`: one store skips the picker; several stores show roles; top-bar switcher |
| SH-08 Store details and access | `access`: the store name is always in the top bar; a link to someone else's store goes back to your own |
| SH-09 Create my own store | `access`: name required and trimmed, creator owns it; an employee elsewhere creates and administers their own |
| SH-10 Staff directory | `directory`: owner, admins, then everyone, with work-type tags and no contact details; in the menu for employees and a tab of its own on phones |
| AD-03–AD-08a Team | `team`: roster shows roles and qualifications; each person's colour swatch and picker (square, RGB, HSL and hex follow each other; save, cancel; employees can't); employees can't open it; invite a new person (email normalised, optional name) or an admin; already-a-member refused; set and clear qualifications; make admin and back; the owner can't be demoted or removed; remove after confirming, shown under "Show removed"; a new hire from invite to first sign-in |
| AD-10–AD-12 Work types | `setup`: add in order, duplicate name refused, reorder, rename, archive and restore |
| AD-13–AD-15 Shift types | `setup`: hours by weekday; weekday-only shift with "copy Monday", past-midnight refused; at least one work type required; change one day; archive |
| AD-13a Who can work a shift | `setup`: shifts listed earliest first with who can work each; widen a shift's list; narrowing refused while a template uses the role; a template only offers allowed roles. `availability`: each day's shifts by start time; shifts needing a role I'm not qualified for are hidden; nothing to pick when unqualified |
| AD-16–AD-20 Weekly templates | `setup`: tiles per day and shift saved as requirement counts; days a shift doesn't run; the first template is the default; switch default; archive; employees can't open Setup; a new store set up from empty |
| AD-28–AD-30b, AD-33 Schedules | `schedules`: the admin's home; a draft from the default template (lands on it); only Mondays, defaulting to the Monday after the newest schedule; copy a week with its people, anyone no longer qualified left empty; empty days; newest first with weeks, unfilled slots and live revision; availability answers and unfilled-in-drafts counts; delete a draft after confirming; archive a schedule that has ended and unarchive it; a schedule with no weeks; employees can't open it |
| AD-21–AD-25, AD-44 Availability periods | `availability-periods`: create opens the period and asks everyone but the admin; overlapping dates refused; edit (Save and Cancel close it) and delete while nobody has answered; a row click shows a period; everyone's answers side by side, as shift tiles or hours; dates locked after the first answer; close keeps answers, reopen asks again |
| EM-11, EM-13–EM-18, EM-15a Shift detail and cover requests | `shift-detail`: a shift opened from My shifts with its hours, length and who else is on; a shift that isn't mine; opening a cover to everyone qualified (then "Cover asked" on My shifts); sending it to one qualified coworker (Carol, unqualified, isn't offered); a coworker who can't work then isn't offered for a cover, and a swap with them shows a heads-up that doesn't block; a shift with unreleased changes can't be sent; swapping with a coworker who works that day (not offered for a cover); trading for a coworker's shift on another day; who can take it (EM-15a): only those who can, the suggested panel and starred first, tapping a suggestion asks them, nobody free, not shown for swaps |
| AD-01, AD-01a, AD-02, AD-30a Store settings | `settings`: the owner renames the store and changes its time zone (the top bar follows); another admin can change the time zone but not the name, and is told who can; employees can't open it; cover approval turns on and off; archiving shows how many published schedules end before the date, asks first, and leaves drafts alone; a store in use can't be deleted and says why; an empty one is deleted and the owner goes back to their stores; only the owner is offered Delete |
| AD-49b Messages | `messages`: how many each audience reaches, leaving out the sender; a message to everyone qualified as a Teamaker reaches Bob and David, not Carol, and the sent list reads "Teamaker (2)", "0 of 2"; chosen people can be added and taken off; a subject and message are needed; employees can't open it |
| EM-19–EM-30, EM-26a, AD-46, AD-46a, AD-47 Covers | `covers`: a request sent to me shows on My shifts and accepting moves the shift at once (working copy and released); declining leaves it; the requester sends a declined one to someone else (only people who can take it, not the person already asked); nobody else free says so; "Swap instead" as its own choice with any qualified coworker for one of their shifts; opening a directed request to everyone, then cancelling it, with the history kept; a qualified coworker takes an open one; open requests aren't shown to someone unqualified or already working that day, but are shown to someone who said they can't work then; a swap exchanges both shifts; with approval on, an accepted cover waits for the admin's Approve; a rejection counts as declined; employees get no All tab |
| EM-08–EM-10a My shifts | `my-shifts`: the week in the old spreadsheet layout, in a popup (opens on this week; a column per person and day in their stored colour, filled half-hours, empty slots, the day's note; steps back to the oldest published week by button or arrow key; gaps say nothing is published; schedules for the same week merged); an employee's home, with each shift's day, hours, shift and role, week by week; only what was published (no drafts, no later edits); nothing coming up; the whole store's week telling my shifts from coworkers' and empty slots, and switching weeks; admins see the published version; the availability nudge while an open period is unanswered, gone once answered. Journey `first-schedule` now ends with Bob finding his new shift on My shifts and the open slot on the store's week |
| AD-43b Editing the week as text | `builder`: each day its own block by shift and person; adding a person outside the shifts by editing a day as text (with the "Apply will" summary and the Outside template mark); a deleted person's slot stays empty; unknown names flagged and Apply held, rule breaks only warned; editing a single line; adding from a day, hiding a day, switching weeks. `dayText` unit tests: time formats, writing a day, unchanged text, fills, moves, new and removed slots, long-day and role warnings, unclear lines |
| AD-34–AD-43 Editing fast | `builder`: issues in a popup over the Build tab (Escape keeps editing, "Go to Review anyway" goes on); undo and redo with the buttons and the keyboard; copying a person onto another slot keeping its role; picking several slots with Shift+arrows and Ctrl+click, emptying them with Backspace; removing a week, never the last. `editor` unit tests: applying edits, undo, saving only the difference (with client ids), keeping unsaved edits over a fresh copy |
| AD-34–AD-43 Schedule builder | `builder`: who can take a slot and assigning one; stars from availability; assigning an unqualified person anyway (saved, flagged); adding a slot, changing its hours, deleting it; adding a week from the default template; issues shown before Review with links to each slot, never blocking; straight to Review with no issues; publishing anyway with the autosaved revision note; which revision is live while edits wait; read-only when archived |
| AD-26, AD-27, AD-49a Answers, filling in, reminders | `availability-periods`: View brings another period's answers into sight; submitted and not-yet lists with each person's summary; reminder only to people who haven't answered, never the sender; fill in for someone and see them move to Submitted; employees can't open it |
| EM-02a Days I can't work | `availability`: month calendars with days outside the period greyed out; mark and clear days off, saved; long periods page through months; a day off clears that date's times. `availability-periods`: days off in each person's summary |
| EM-01–EM-07 My availability | `availability`: the employee's home; nothing open; closed period read-only with what was sent; shifts by weekday and a weekly count, replaced on change; shifts offered only on days they run; time ranges per date, overlaps refused, withdraw; `?for=` ignored for employees |
| SH-13 Notifications | `notifications`: bell count; newest first; open marks read and counts down; mark all read; dismiss for good; only my own; per store, following the switcher; catching-up journey |
| EM-31–EM-33 Alert content | `notifications`: schedule, cover and availability notifications read in the catching-up journey (the backend's alert text is covered by its own tests) |

### Journeys across screens

`web/src/flows/journeys/` follows one story through several screens and people.

| Journey | Screens | Stories |
|---|---|---|
| `shift-roles-and-days-off`: Alice adds a Cashier-only Opening shift and makes Carol a Cashier; Carol sees only Opening, picks it and marks a day off; Bob (a Teamaker) never sees Opening; Alice reads Carol's answer | Setup, Team, Availability periods, My availability | AD-10, AD-13, AD-13a, AD-08, AD-21, EM-03, EM-02a, AD-26 |
| `first-schedule`: Alice asks for availability; Bob answers; Alice sees "1 of 4", lays out a normal week in Setup and starts a one-week draft from it; in the builder Bob is the starred best fit and gets the slot; Alice publishes with one slot still empty (shown, not enforced); Bob gets the publish notification | Schedules, Availability periods, My availability, Setup, builder, Notifications | AD-21, EM-03, AD-16, AD-17, AD-28, AD-29, AD-31, AD-34, AD-35, AD-41, AD-42 |
| `availability-request`: Alice opens a period; Bob reads the request on the bell and answers; Alice sees "1 of 4" and reminds the two who haven't answered; David gets the reminder and answers; Alice closes the period; Bob's answer is read-only | Availability periods, Notifications, My availability | AD-21, AD-49, SH-13, EM-01, EM-03, EM-04, AD-26, AD-49a, AD-24, EM-05 |
| `cover-handover`: Bob asks David to cover his Monday from the shift's page and sees "Waiting for David" on Covers; David follows the banner on My shifts to Covers and accepts; the Monday is on David's week and off Bob's, and Bob's request reads "David took it" | My shifts (3), Shift detail (4), Covers (5) | EM-11, EM-12, EM-14, EM-16, EM-19, EM-21, EM-23 |
| `message-to-a-role`: Alice writes to the Teamakers; Bob opens it from the bell; Carol, who isn't one, has nothing; Alice's sent list shows 1 of 2 read | Messages (15), Notifications (14) | AD-49b, SH-13 |

Next, as each screen is built (see `FRONTEND_PLAN.md`): SH-11–SH-12 (employees' read-only setup views, where a screen needs them), EM-30a (a request that expired or was closed by an admin's edit has its text on Covers, but no flow test yet).
