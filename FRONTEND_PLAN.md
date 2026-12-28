# Frontend plan

Every screen in the wireframe ("Scheduling app — frontend screen plan", 15 screens and an email), how it maps onto the web app's modules, and the order they're built in. The backend for all of it is built and deployed; "Needs API" marks in the wireframe are all resolved now unless noted below.

Status: **Built** (with flow tests) · **Next** (being built) · **Planned**.

## Navigation

- **Admins, laptop:** left sidebar. *Manage:* Schedules, Availability, Team, Setup, Messages, Settings. *Me:* My shifts, Covers, Availability (my own), Notifications.
- **Admins, phone:** the four Me tabs plus **Manage**, which opens a panel of the admin pages (closes on picking one, Escape or tapping outside). The panel rises in with its links staggered and sinks away on close (160 ms, `SHEET_CLOSE_MS`); the icon's three bars fold into an X while it's open. Reduced motion turns both off.
- **Phone tab icons** (`app/TabIcon.tsx`) animate once per tap: the bell rings (~1 s), the clock spins while growing and shrinking, the covers arrows race their way inside the icon with copies following and land back in place, the calendar hops as its days pop in, the gear turns. Reduced motion turns them off.
- **Employees, phone:** bottom tabs: Shifts, Covers, Availability, Notifications, Settings (their own name; nav audience `employee`). Top bar: the store menu (switch store, or Create a store), the bell, the dark mode toggle, sign out.
- Signing in always lands on Your stores, even with one store. Dark mode: `app/theme.tsx` sets `data-theme` on `<html>` (saved choice, else the device's); styles.css swaps the colour tokens. The switch animates (circle reveal via View Transitions, else a colour fade; the icon morphs sun to moon) and ignores presses for the animation plus 300 ms. Reduced motion turns the animations off.
- A person's home in a store is the first nav item they can see (`order` in each module's nav). Admins land on Schedules once it exists; until then, the first admin page that's built.

## Screens

| # | Screen | Module (`web/src/modules/`) | Route in the store | Nav | API | Stories | Status |
|---|---|---|---|---|---|---|---|
| 1 | Sign in | `services/auth` (not a module) | before any store | — | Cognito | SH-01–SH-05 | Built (own screen, not Amplify's) |
| 2 | Stores | `stores` | `/`, `/stores` | top-bar brand | `/me`, `POST /stores` | SH-07–SH-09 | Built |
| 14 | Notifications | `notifications` | `notifications` | Me · everyone (+ bell) | `/notifications…` | SH-13, EM-31–33 | Built |
| 7 | Team | `team` | `team` | Manage · admin | `/members…`, `/work-types` | AD-03–AD-08 | Built |
| 8 | Setup | `setup` | `setup` (tabs: work types, shift types, templates) | Manage · admin | `/work-types`, `/shift-types`, `/weekly-templates` | AD-10–AD-20 | Built |
| 9 | Availability periods | `availability-admin` | `availability-periods` | Manage · admin | `/availability-periods…`, `/submissions`, `/reminders` | AD-21–AD-27, AD-49a | Built |
| 6 | Availability (mine) | `availability` | `availability` | Me · everyone | `/availability-periods`, `/submissions/{userId}` | EM-01–EM-07 | Built |
| 10 | Schedules | `schedules` | `schedules` | Manage · admin (admin home) | `/schedules`, `/archive`, `/unarchive`, `POST /schedules` (template, copy or empty) | AD-28–AD-33, AD-30a/b | Built |
| 11 | Schedule builder | `schedules` | `schedules/:scheduleId` (Build tab) | — | `/builder`, `/assignments…`, `/eligibility`, `/validation`, `/publish`, `/revisions`, `/weeks` | AD-34–AD-43a | Built |
| 12 | Schedule review | `schedules` | `schedules/:scheduleId/review` | — | `/assignments/batch`, `/publish` | AD-43b | Built |
| 3 | My shifts | `shifts` | `shifts` | Me · everyone (employee home) | `/my-shifts`, `/schedules?released=true` (whole store) | EM-08–EM-12 | Built (EM-11 and EM-12 with screens 4 and 5) |
| 4 | Shift detail and cover request | `shifts` | `shifts/:assignmentId` | — | `/my-shifts`, `/schedules?released=true`, `/cover-requests/validate`, `POST /cover-requests` | EM-11, EM-13–EM-18 | Built |
| 5 | Covers | `covers` | `covers` | Me · everyone | `/cover-requests…` (accept, decline, redirect, open, cancel; admins approve, reject) | EM-19–EM-30a, AD-46–AD-47, AD-46a | Built |
| 13 | Store settings | `settings` | `settings` | Manage · admin | `PATCH /stores/{id}`, `/schedules/archive`, `DELETE /stores/{id}` | AD-01, AD-01a, AD-02, AD-30a | Built |
| 15 | Messages | `messages` | `messages` | Manage · admin | `/messages` | AD-49b | Built |
| 16 | Alert email | backend | — | — | — | SH-14 | Built (backend) |

## Build order

1. **Shell** (1, 2, 14): sign-in, stores, navigation, notifications, hosting. Built.
2. **Admin setup** (7, 8, then 9): a store can be configured from the web app. Team, Setup and availability periods built.
3. **Employee availability** (6): real data for the builder. Built, with the first cross-screen journey (`web/src/flows/journeys/`).
4. **Schedules** (10, 11, 12): the biggest piece. The list (10), the builder (11) and the Review tab (12, with editing as text) are built.
5. **My shifts, shift detail, covers** (3, 4, 5). Built, with the `cover-handover` journey.
6. **Settings and messages** (13, 15). Built, with the `message-to-a-role` journey.

Each module ships with its fake-backend routes (`web/src/test/backend/handlers/`), mirroring the real handlers' rules, and a flow test file named after its stories. A phase is pushed when its flow tests pass.

## Differences from the wireframe

Decided since the wireframe, or simplified for now; each can be revisited.

- **Sign in** is the app's own screen backed by Cognito, not Amplify's.
- **Team: "Invited · hasn't signed in yet"** needs the API to say whether a person has signed in; it doesn't yet. Planned as a small backend addition (a `signedIn` flag on members).
- **Setup: template tiles** are added with a role picker per day and shift, and removed with ×; dragging tiles between days comes later. Saving is explicit (Save), not autosave.
- **Builder: click to assign** (a slot, then a person in the panel); drag and drop comes later. Slot tiles show only the person and role; hours are in the panel. The panel's warnings list every issue in the schedule (validation), each a link to its slot. Scheduling rules never block: anyone on the team can be put on any slot, and the issues show before Review and before publishing, where the admin can carry on anyway.
- **Builder: not yet built** from the wireframe: the "Tom is on 5 shifts but asked for 4" warning (validation has no per-person issues yet) and the past-schedules star in the web tests' fake backend (the real API has it).
- **My shifts:** a banner shows while someone has asked you to cover or swap and leads to Covers; shift cards open the shift detail (4). The store's week is a list of days (phone first), not a grid. Availability has no deadline in the API, so the banner shows the period's dates instead of "open until Fri 9 Jan". The home screen is My shifts for employees; admins keep Schedules.
- **Shift detail:** built from the released data already loaded (My shifts and the store's week) rather than `GET /assignments/{id}`, which returns the working copy. Only coworkers qualified for the shift are offered. Once a request exists the page shows its status and links to Covers (opened on Mine) to change or cancel it. The "only 2 people are qualified" heads-up isn't built; the preflight's availability warnings are shown instead.
- **Covers:** tabs For you (asked of me), Mine (sent; send to someone else, open to everyone, cancel), Open (others' open requests to take) and, for admins, All (a status filter, waiting-for-approval first, Approve and Reject). Each card describes the shift from the released schedules and has a History list. After any action, including a refused one, the requests and schedules are fetched again rather than shown optimistically. Not built: a type filter on All (status only), a request's own page (`GET /cover-requests/{id}`; the list already carries events), and turning an open request into a directed one in one step (the card says to cancel, then ask from the shift's page, as EM-29 describes).
- **Store settings:** the name (owner only; other admins see who can rename it) and time zone (every zone the browser knows) save together; cover approval saves on the tick. Archiving shows how many published schedules end before the date and confirms first; drafts are never included (the API was changed to match). Delete is offered to the owner only and shows the API's reason when the store is in use.
- **Messages:** To is Everyone, Admins, Employees, Work types (tick any; each shows how many hold it) or Choose people (added from a list, removable chips; the wireframe's type-ahead is a plain select). The button counts who it reaches, leaving out the sender; **Send me a copy** adds the admin ("Send to 3 people and me", or "Send to just me"). The sent list shows the audience, work types or people with the count, "read of recipients" and the date; the subject opens the body. Not built: a per-person read list.
- **Builder editing session** (`modules/schedules/editor.ts`, frontend only): edits change a local copy at once; changed slots save together through the batch endpoint about 0.7 s after editing pauses (at most 3 s while editing continues), one save at a time. New slots get their id in the browser (the batch accepts it), so later edits and undo can refer to them before the save returns. Undo/redo history lives in memory for the page's lifetime. Week changes, publishing and the issue check save everything first.
- **Issues popup:** the check before Review and publishing is a modal over the page, not a strip at the top.
